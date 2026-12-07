<template>
  <div
    class="twitchComposer"
    :class="{ disabled }"
  >
    <FtIcon
      class="twitchComposerIcon"
      :icon="icon"
      aria-hidden="true"
    />
    <div
      ref="scroller"
      v-overlay-scrollbars
      class="twitchComposerScroller"
    >
      <span
        v-if="!hasText"
        class="twitchComposerPlaceholder"
        aria-hidden="true"
      >{{ placeholder }}</span>
      <!-- Like Twitch's own, the message box shows emotes as images. It holds
           text and emotes only, which keep their names as hidden text. -->
      <!-- It is focusable while enabled, through contenteditable and tabindex. -->
      <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
      <div
        v-bind="inputAttributes"
        ref="editor"
        class="twitchComposerEditor"
        role="textbox"
        :contenteditable="disabled ? 'false' : 'true'"
        :tabindex="disabled ? -1 : 0"
        :aria-label="label"
        :aria-placeholder="placeholder"
        :aria-disabled="disabled ? 'true' : null"
        aria-multiline="false"
        enterkeyhint="send"
        spellcheck="false"
        @beforeinput="handleBeforeInput"
        @input="handleInput"
        @compositionstart="composing = true"
        @compositionend="handleCompositionEnd"
        @keydown="handleKeydown"
        @paste="handlePaste"
        @copy="handleCopy($event, false)"
        @cut="handleCopy($event, true)"
        @drop="handleDrop"
        @blur="handleBlur"
      />
    </div>
    <button
      type="button"
      class="twitchComposerSend"
      :class="{ enabled: !disabled && hasText }"
      :disabled="disabled"
      :aria-label="sendLabel"
      :title="sendLabel"
      @click="send"
    >
      <FtIcon
        :icon="['fas', 'paper-plane']"
        aria-hidden="true"
      />
    </button>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { FtIcon } from '@opentubex/icons'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'

const props = defineProps({
  label: { type: String, required: true },
  placeholder: { type: String, default: '' },
  sendLabel: { type: String, required: true },
  icon: { type: Array, required: true },
  maxlength: { type: Number, required: true },
  disabled: { type: Boolean, default: false },
  /** The images of the emotes that the message box shows, by name */
  emotes: { type: Map, default: () => new Map() },
  inputAttributes: { type: Object, default: () => ({}) }
})

const emit = defineEmits(['input', 'send', 'keydown'])

/**
 * @typedef {{ start: number, end: number }} TextRange offsets in the text
 * @typedef {{ text: string } | { name: string, src: string, srcset?: string }} Token
 */

const editor = useTemplateRef('editor')
const scroller = useTemplateRef('scroller')
/** Whether an input method is composing text, which rebuilding the content would end */
let composing = false
const hasText = ref(false)
let emittedText = ''
/** Where the selection was when the message box last had it, for emotes picked meanwhile */
/** @type {TextRange} */
let lastSelection = { start: 0, end: 0 }
/** The end of the word being typed, which stays text until it is complete, as it may name an emote on the way */
let typingEnd = -1

/** The states to undo to. Rebuilding the content breaks the browser's own undo. */
const MAX_HISTORY = 100
/** @type {{ text: string, selection: TextRange }[]} */
let history = [{ text: '', selection: { start: 0, end: 0 } }]
let historyIndex = 0
/** @type {string | null} */
let lastEditType = null
/** Where the caret was after the last edit, as a run of edits continues from there */
let lastEditCaret = -1

const EMOTE_CLASS = 'twitchComposerEmote'

function readText() {
  return editor.value?.textContent.replaceAll(/[\u00A0\r\n]/g, ' ') ?? ''
}

/**
 * @param {string} text
 * @returns {Token[]}
 */
function tokenize(text) {
  /** @type {Token[]} */
  const tokens = []
  let position = 0
  for (const part of text.split(/(\s+)/)) {
    position += part.length
    const emote = part === '' || /^\s/.test(part) || position === typingEnd ? undefined : props.emotes.get(part)
    if (emote) {
      tokens.push({ name: part, src: emote.src, srcset: emote.srcset })
    } else if (part !== '') {
      const last = tokens.at(-1)
      if (last && 'text' in last) last.text += part
      else tokens.push({ text: part })
    }
  }
  return tokens
}

/**
 * @param {Token[]} tokens
 */
function matchesContent(tokens) {
  const nodes = editor.value.childNodes
  return nodes.length === tokens.length && tokens.every((token, index) => {
    const node = nodes[index]
    if ('text' in token) return node.nodeType === Node.TEXT_NODE && /** @type {Text} */ (node).data === token.text
    return node instanceof HTMLElement && node.classList.contains(EMOTE_CLASS) && node.dataset.name === token.name &&
      node.firstElementChild?.getAttribute('src') === token.src
  })
}

/**
 * @param {Token[]} tokens
 * @param {TextRange | null} selection
 */
function render(tokens, selection) {
  editor.value.replaceChildren(...tokens.map(token => {
    if ('text' in token) return document.createTextNode(token.text)
    const element = document.createElement('span')
    element.className = EMOTE_CLASS
    element.contentEditable = 'false'
    element.dataset.name = token.name
    const image = document.createElement('img')
    image.className = 'twitchComposerEmoteImage'
    image.alt = ''
    image.src = token.src
    if (token.srcset) image.srcset = token.srcset
    image.draggable = false
    image.referrerPolicy = 'no-referrer'
    image.decoding = 'async'
    // The name stays in the text, for copying, screen readers, and the message itself.
    const name = document.createElement('span')
    name.className = 'twitchComposerEmoteName'
    name.textContent = token.name
    element.append(image, name)
    return element
  }))
  if (selection) {
    lastSelection = selection
    if (document.activeElement === editor.value) setTextRange(selection)
  }
}

/**
 * @param {Node} node
 * @param {number} offset
 * @param {boolean} after where a position inside an emote goes
 */
function getOffset(node, offset, after) {
  const element = node instanceof Element ? node : node.parentElement
  const emote = element?.closest(`.${EMOTE_CLASS}`)
  const range = document.createRange()
  range.setStart(editor.value, 0)
  if (emote && editor.value.contains(emote)) {
    if (after) range.setEndAfter(emote)
    else range.setEndBefore(emote)
  } else {
    range.setEnd(node, offset)
  }
  return range.toString().length
}

/** @returns {TextRange | null} */
function getTextRange() {
  const selection = document.getSelection()
  if (!editor.value || !selection || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!editor.value.contains(range.startContainer) || !editor.value.contains(range.endContainer)) return null
  return { start: getOffset(range.startContainer, range.startOffset, false), end: getOffset(range.endContainer, range.endOffset, true) }
}

/**
 * @param {number} offset
 * @returns {[Node, number]}
 */
function getPosition(offset) {
  let remaining = offset
  const nodes = editor.value.childNodes
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    const length = node.textContent.length
    if (remaining <= length) {
      if (node.nodeType === Node.TEXT_NODE) return [node, remaining]
      return [editor.value, remaining === 0 ? index : index + 1]
    }
    remaining -= length
  }
  return [editor.value, nodes.length]
}

/**
 * @param {TextRange} selection
 */
function setTextRange({ start, end }) {
  const range = document.createRange()
  range.setStart(...getPosition(start))
  range.setEnd(...getPosition(end))
  const selection = document.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/**
 * @param {string} text
 */
function emitInput(text) {
  hasText.value = text !== ''
  if (text === emittedText) return
  emittedText = text
  emit('input', text)
}

/**
 * @param {string} text
 * @param {TextRange} selection
 * @param {string | null} type the kind of edit, which joins a run of the same kind into one step
 * @param {string | null} [data]
 */
function record(text, selection, type, data = null) {
  const current = history[historyIndex]
  if (current.text === text) {
    current.selection = selection
    return
  }
  history.length = historyIndex + 1
  // A run continues where the last edit left the caret, so moving it starts a new step.
  const removed = current.text.length - text.length
  const continues = type === 'insertText'
    ? selection.end - (data?.length ?? 0) === lastEditCaret
    : selection.end === lastEditCaret || selection.end === lastEditCaret - removed
  const joins = type !== null && type === lastEditType && historyIndex > 0 && continues &&
    (type.startsWith('delete') || (type === 'insertText' && !/\s/.test(data ?? '')))
  lastEditCaret = selection.end
  if (joins) {
    history[historyIndex] = { text, selection }
  } else {
    history.push({ text, selection })
    if (history.length > MAX_HISTORY) history.shift()
    historyIndex = history.length - 1
  }
  lastEditType = type
}

/**
 * @param {number} step -1 to undo, 1 to redo
 */
function stepHistory(step) {
  const state = history[historyIndex + step]
  if (!state) return
  historyIndex += step
  lastEditType = null
  typingEnd = -1
  render(tokenize(state.text), state.selection)
  emitInput(state.text)
}

/**
 * Shows the text the browser edited, with its emotes.
 * @param {boolean} typing whether the edit typed the text before the caret
 * @param {string | null} type
 * @param {string | null} [data]
 */
function sync(typing, type, data = null) {
  let text = readText()
  let selection = getTextRange() ?? { start: text.length, end: text.length }
  if (text.length > props.maxlength) {
    text = text.slice(0, props.maxlength)
    selection = { start: Math.min(selection.start, text.length), end: Math.min(selection.end, text.length) }
  }
  typingEnd = typing && selection.start === selection.end ? selection.end : -1
  const tokens = tokenize(text)
  if (matchesContent(tokens)) lastSelection = selection
  else render(tokens, selection)
  record(text, selection, type, data)
  emitInput(text)
}

/**
 * Replaces part of the text, as one step to undo.
 * @param {number} start
 * @param {number} end
 * @param {string} insertion
 */
function replace(start, end, insertion) {
  const text = readText()
  const next = text.slice(0, start) + insertion + text.slice(end)
  const caret = start + insertion.length
  typingEnd = -1
  lastEditType = null
  render(tokenize(next), { start: caret, end: caret })
  record(next, { start: caret, end: caret }, null)
  emitInput(next)
}

/**
 * @param {string} text
 */
function toSingleLine(text) {
  return text.replaceAll(/[\r\n]+/g, ' ')
}

/**
 * Inserts text in place of the selection, as much as fits.
 * @param {string} text
 * @param {TextRange} selection
 */
function insertFitting(text, selection) {
  const room = props.maxlength - (readText().length - (selection.end - selection.start))
  let fitting = ''
  // Whole characters only, as half of a surrogate pair is no character.
  for (const character of toSingleLine(text)) {
    if (fitting.length + character.length > room) break
    fitting += character
  }
  if (fitting !== '' || selection.start !== selection.end) replace(selection.start, selection.end, fitting)
}

/**
 * @param {InputEvent} event
 */
function handleBeforeInput(event) {
  const type = event.inputType
  // An input method undoes its own composed text.
  if ((type === 'historyUndo' || type === 'historyRedo') && !event.isComposing) {
    event.preventDefault()
    stepHistory(type === 'historyUndo' ? -1 : 1)
  } else if (type.startsWith('format') || type === 'insertParagraph' || type === 'insertLineBreak') {
    // Chat messages have neither styles nor line breaks.
    event.preventDefault()
  } else if ((type === 'insertText' || type === 'insertReplacementText') && !event.isComposing) {
    const data = event.data ?? event.dataTransfer?.getData('text/plain') ?? ''
    const selection = getTextRange()
    if (!selection) return
    // Like a text field's maxlength, as much text as fits goes in.
    if (/[\r\n]/.test(data) || readText().length - (selection.end - selection.start) + data.length > props.maxlength) {
      event.preventDefault()
      insertFitting(data, selection)
    }
  }
}

/**
 * @param {InputEvent} event
 */
function handleInput(event) {
  // Rebuilding the content would end the text an input method composes.
  if (event.isComposing) {
    emitInput(readText())
    return
  }
  sync(event.inputType === 'insertText', event.inputType, event.data)
}

/**
 * @param {CompositionEvent} event
 */
function handleCompositionEnd(event) {
  composing = false
  sync(true, 'insertText', event.data)
}

/**
 * @param {KeyboardEvent} event
 */
function handleKeydown(event) {
  const shortcut = (event.ctrlKey || event.metaKey) && !event.altKey ? event.key.toLowerCase() : ''
  if ((shortcut === 'z' || shortcut === 'y') && !event.isComposing) {
    event.preventDefault()
    stepHistory(shortcut === 'y' || event.shiftKey ? 1 : -1)
    return
  }
  emit('keydown', event)
}

/**
 * @param {ClipboardEvent} event
 */
function handlePaste(event) {
  event.preventDefault()
  const selection = getTextRange()
  if (selection) insertFitting(event.clipboardData?.getData('text/plain') ?? '', selection)
}

/**
 * Copies the emotes' names, which the browser would leave out.
 * @param {ClipboardEvent} event
 * @param {boolean} cut
 */
function handleCopy(event, cut) {
  const selection = getTextRange()
  if (!selection || selection.start === selection.end || !event.clipboardData) return
  event.preventDefault()
  event.clipboardData.setData('text/plain', readText().slice(selection.start, selection.end))
  if (cut) replace(selection.start, selection.end, '')
}

/**
 * Inserts dropped text as text.
 * @param {DragEvent} event
 */
function handleDrop(event) {
  event.preventDefault()
  const text = event.dataTransfer?.getData('text/plain') ?? ''
  const position = document.caretRangeFromPoint?.(event.clientX, event.clientY)
  if (text === '' || !position || !editor.value.contains(position.startContainer)) return
  editor.value.focus()
  const offset = getOffset(position.startContainer, position.startOffset, true)
  insertFitting(text, { start: offset, end: offset })
}

function handleBlur() {
  lastSelection = getTextRange() ?? lastSelection
  // The word typed last is complete once the user leaves it.
  if (typingEnd === -1) return
  typingEnd = -1
  const tokens = tokenize(readText())
  if (!matchesContent(tokens)) render(tokens, null)
}

// Emotes that load or turn off change how the text shows.
watch(() => props.emotes, () => {
  // The composed text shows its emotes once it is complete.
  if (!editor.value || composing) return
  const tokens = tokenize(readText())
  if (!matchesContent(tokens)) render(tokens, getEditRange())
})

// Content that gets shorter, such as after deleting or sending, leaves no offset past its end.
/** @type {ResizeObserver | null} */
let resizeObserver = null
onMounted(() => {
  resizeObserver = new ResizeObserver(() => {
    if (scroller.value && editor.value) clampOverlayScrollTop(scroller.value, editor.value)
  })
  resizeObserver.observe(editor.value)
  resizeObserver.observe(scroller.value)
})
onBeforeUnmount(() => resizeObserver?.disconnect())

function send() {
  const text = readText()
  if (!props.disabled && text !== '') emit('send', text)
}

function focus() {
  if (document.activeElement === editor.value) return
  editor.value?.focus()
  setTextRange(lastSelection)
}

/** Empties the message box, as after sending, which starts its undo history over. */
function clear() {
  history = [{ text: '', selection: { start: 0, end: 0 } }]
  historyIndex = 0
  lastEditType = null
  typingEnd = -1
  render([], { start: 0, end: 0 })
  emitInput('')
}

/**
 * Inserts text at the caret, or in place of the selection, as typing it would.
 * @param {string} text
 * @param {boolean} [asWord] adds the spaces that separate it from the text around it
 * @returns {boolean} false when it would not fit within `maxlength`
 */
function insertText(text, asWord = false) {
  const current = readText()
  const { start, end } = getEditRange()
  let insertion = text
  if (asWord) {
    if (start > 0 && !/\s/.test(current[start - 1])) insertion = ` ${insertion}`
    if (!/\s/.test(current[end] ?? '')) insertion = `${insertion} `
  }
  if (current.length - (end - start) + insertion.length > props.maxlength) return false
  replace(start, end, insertion)
  return true
}

/**
 * Replaces part of the text and puts the caret after it, such as a mention in place of what was typed of it.
 * @param {number} start
 * @param {number} end
 * @param {string} insertion
 * @returns {boolean} false when it would not fit within `maxlength`
 */
function replaceText(start, end, insertion) {
  // Like an emote, a mention that would not fit is left out, as sending would cut it.
  if (readText().length - (end - start) + insertion.length > props.maxlength) return false
  editor.value?.focus()
  replace(start, end, insertion)
  return true
}

/**
 * The selection, or where it was when the message box last had the focus,
 * as rebuilding the content moves the browser's selection out of place meanwhile.
 * @returns {TextRange}
 */
function getEditRange() {
  return (document.activeElement === editor.value ? getTextRange() : null) ?? lastSelection
}

/** @returns {number} where the caret is, or was when the message box last had it */
function getCaret() {
  return getEditRange().end
}

defineExpose({ focus, clear, insertText, replaceText, getCaret, editor })
</script>

<style scoped src="./TwitchChatComposer.css" />
