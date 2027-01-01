<!-- eslint-disable vuejs-accessibility/mouse-events-have-key-events -->
<template>
  <div
    class="ft-input-component"
    :class="{
      search: isSearch,
      showActionButton,
      showPasswordToggle: inputType === 'password',
      numberInput: inputType === 'number',
      floatingLabel: labelVisible,
      hasHighlights: highlightSegments !== null,
      hasSupportingText: supportingText !== '',
      invalid,
      outlined: variant === 'outlined' && !isSearch,
      rounded: variant === 'rounded' && !isSearch,
      hasLeadingIcon: showLeadingIcon,
      hasClearButton: showClearButton
    }"
    @focusout="handleFocusOut"
  >
    <span class="inputWrapper">
      <component
        :is="multiline ? 'textarea' : 'input'"
        v-bind="{ ...comboboxAttributes(), ...inputAttributes }"
        :id="id"
        ref="inputRef"
        :data-setting-key="settingKey || undefined"
        :value="inputDataDisplayed"
        class="ft-input"
        :class="{ disabled, multiline }"
        :style="inputTextStyle"
        :maxlength="maxlength"
        :min="min"
        :step="step"
        :type="inputType === 'password' && passwordVisible ? 'text' : inputType"
        :dir="inputType === 'url' ? 'ltr' : null"
        :placeholder="placeholder"
        :disabled="disabled"
        :readonly="readonly"
        :spellcheck="false"
        :aria-describedby="descriptionIds"
        :aria-invalid="invalid"
        :aria-label="labelVisible ? null : (label || placeholder)"
        @change="handleChange"
        @mousedown="selectOnClick && $event.button === 0 && $event.preventDefault()"
        @click="handleNativeClick"
        @input="handleInput"
        @focus="handleFocus(); updateInputSelection()"
        @blur="handleInputBlur(); updateInputSelection()"
        @keydown="handleKeyDown"
        @scroll="highlightsRef && (highlightsRef.scrollTop = $event.target.scrollTop)"
      />
      <!-- Rounded fields without a visible label show their icon where the
           label's icon would be. -->
      <FtIcon
        v-if="showLeadingIcon"
        :icon="icon"
        class="leadingIcon"
      />
      <!-- Draws the text with its highlights, as the textarea cannot color
           parts of it. Its text is transparent instead. Only for multiline. -->
      <span
        v-if="highlightSegments !== null"
        ref="highlightsRef"
        class="ft-input multiline inputHighlights"
        :class="{ disabled }"
        aria-hidden="true"
      ><template
        v-for="(segment, index) in highlightSegments"
        :key="index"
      ><mark
        v-if="segment.highlighted"
        class="inputHighlight"
        :class="{ inputSelected: segment.selected }"
      >{{ segment.text }}</mark><span
        v-else-if="segment.selected"
        class="inputSelected"
      >{{ segment.text }}</span><template v-else>{{ segment.text }}</template></template></span>
      <fieldset
        v-if="labelVisible"
        class="inputOutline"
        role="presentation"
      >
        <legend class="inputLegend">
          <label
            :for="id"
            class="selectLabel"
            :class="{ disabled }"
          >
            <FtIcon
              v-if="icon !== null"
              :icon="icon"
              class="selectLabelIcon"
            />
            <span
              class="selectLabelText"
              :title="label || placeholder"
            >{{ label || placeholder }}</span>
            <FtNewSettingBadge :setting-key="settingKey" />
          </label>
        </legend>
      </fieldset>
      <!-- A TV remote cannot reach the field's own clear button, so TVs show
           this one in its place. -->
      <button
        v-if="showClearButton"
        type="button"
        class="clearButton"
        :style="{ insetInlineEnd: `${clearButtonInset}px` }"
        :aria-label="t('Search Bar.Clear Input')"
        :title="t('Search Bar.Clear Input')"
        :aria-controls="id"
        @pointerdown.prevent
        @click="handleClearButtonClick"
      >
        <FtIcon
          :icon="['fas', 'xmark']"
        />
      </button>
      <slot name="extraAction" />
      <!-- The input is a spinbutton for the keyboard and assistive technology. -->
      <span
        v-if="inputType === 'number'"
        class="numberStepper"
        aria-hidden="true"
      >
        <button
          v-for="direction in [-1, 1]"
          :key="direction"
          type="button"
          tabindex="-1"
          class="numberStep"
          :disabled="disabled || readonly || (direction < 0 && !canStepDown)"
          @pointerdown="startStepping(direction, $event)"
          @mousedown.prevent
          @click="handleStepTap(direction)"
        >
          <FtIcon
            class="buttonIcon"
            :icon="['fas', direction < 0 ? 'minus' : 'plus']"
          />
        </button>
      </span>
      <button
        v-if="inputType === 'password'"
        type="button"
        class="inputAction passwordVisibilityToggle"
        :class="{ enabled: !disabled }"
        :disabled="disabled"
        :aria-label="passwordVisibilityLabel"
        :title="passwordVisibilityLabel"
        :aria-controls="id"
        @pointerdown.prevent
        @click="togglePasswordVisibility"
      >
        <FtIcon
          class="buttonIcon"
          :icon="['fas', passwordVisible ? 'eye-slash' : 'eye']"
        />
      </button>
      <button
        v-if="showActionButton"
        class="inputAction"
        :class="{
          enabled: !disabled && (inputDataPresent || allowActionButtonWhenEmpty)
        }"
        :disabled="disabled"
        :aria-label="actionButtonLabel"
        :title="actionButtonLabel"
        @click="handleClick"
        @mousedown.middle.prevent
        @mouseup.middle.prevent
        @auxclick.middle="handleActionAuxClick"
      >
        <FtIcon
          class="buttonIcon"
          :icon="actionButtonIconName"
        />
      </button>
      <span
        v-if="tooltip !== '' || settingKey !== ''"
        class="inputIndicators"
      >
        <FtTooltip
          v-if="tooltip !== ''"
          ref="tooltipRef"
          class="selectTooltip"
          position="bottom"
          :tooltip="tooltip"
        />
        <FtSyncedSettingIndicator :setting-key="settingKey" />
      </span>
    </span>
    <div class="options">
      <ul
        v-if="optionsListShown()"
        :id="optionsListId"
        ref="optionsList"
        v-overlay-scrollbars
        :role="hasComboboxSemantics() ? 'listbox' : undefined"
        :aria-label="hasComboboxSemantics() ? (label || placeholder) : undefined"
        data-scrollbar-always-visible
        class="list"
        data-settings-escape-scope
        @mouseenter="searchState.isPointerInList = true"
        @mouseleave="searchState.isPointerInList = false"
        @keydown.esc.stop="dismissOptions"
      >
        <!-- eslint-disable vuejs-accessibility/click-events-have-key-events -->
        <!-- Enter in the field already opens what the preview shows. A TV
             remote moves the focus to it instead, see handleKeyDown(). A
             preview with actions of its own opens nothing itself, and closes
             once one of them runs. -->
        <li
          v-if="$slots.preview && previewHasActions"
          class="previewOption previewActions"
          @pointerdown.prevent
          @click="closeOptions"
        >
          <slot name="preview" />
        </li>
        <li
          v-else-if="$slots.preview"
          class="previewOption"
          :tabindex="television ? 0 : undefined"
          :role="television ? 'button' : undefined"
          @keydown.enter.prevent="handlePreviewClick"
          @keydown.space.prevent="handlePreviewClick"
          @pointerdown.prevent
          @click.prevent="handlePreviewClick"
          @auxclick.middle="handlePreviewAuxClick"
        >
          <slot name="preview" />
        </li>
        <li
          v-for="(entry, index) in renderedDataList"
          :id="`${optionsListId}-${index}`"
          :key="index"
          v-first-visible="index === renderedDataList.length - 1 && index < visibleDataList.length - 1 ? renderMoreRows : false"
          :class="{ hover: searchState.selectedOption === index }"
          :role="hasComboboxSemantics() ? 'option' : undefined"
          :aria-selected="hasComboboxSemantics() ? searchState.selectedOption === index : undefined"
          :aria-setsize="hasComboboxSemantics() ? visibleDataList.length : undefined"
          :aria-posinset="hasComboboxSemantics() ? index + 1 : undefined"
          @mouseenter="searchState.selectedOption = index"
          @mouseleave="resetSelectedOption"
        >
          <component
            :is="getDataListProperty(index)?.isLink ? 'a' : 'div'"
            class="optionWrapper"
            :href="getDataListProperty(index)?.href"
            :tabindex="television && !getDataListProperty(index)?.isLink ? 0 : undefined"
            :role="television && !getDataListProperty(index)?.isLink ? 'button' : undefined"
            :aria-label="getDataListProperty(index)?.ariaLabel"
            :title="getDataListProperty(index)?.ariaLabel"
            @click.prevent="handleOptionClick(index, $event)"
            @keydown.enter="handleOptionKey(index, $event)"
            @keydown.space="handleOptionKey(index, $event)"
            @auxclick.middle="handleOptionAuxClick(index, $event)"
          >
            <FtIcon
              v-if="getDataListProperty(index)?.iconName"
              :icon="['fas', getDataListProperty(index).iconName]"
              class="searchResultIcon"
            />
            <bdi>{{ getDataListProperty(index)?.displayText ?? entry }}</bdi>
          </component>
          <button
            v-if="showSuggestionFillButton"
            type="button"
            class="acceptSuggestionButton"
            :aria-label="`${t('Search Bar.Use Suggestion')}: ${getDataListProperty(index)?.displayText ?? entry}`"
            :title="t('Search Bar.Use Suggestion')"
            @pointerdown.prevent
            @click.stop="handleAcceptSuggestion(index)"
          >
            <FtIcon
              :icon="['fas', 'arrow-up-left']"
            />
          </button>
          <a
            v-if="getDataListProperty(index)?.isRemoveable"
            class="removeButton"
            :class="{ removeButtonSelected: removeButtonSelectedIndex === index }"
            role="button"
            :aria-label="t('Search Bar.Remove')"
            :title="t('Search Bar.Remove')"
            href="javascript:void(0)"
            @click.prevent.stop="handleRemoveClick(index)"
          >
            <FtIcon :icon="['fas', 'xmark']" />
          </a>
        </li>
        <!-- skipped -->
      </ul>
    </div>
    <p
      v-if="supportingText"
      :id="`${id}-supporting`"
      class="supportingText"
    >
      {{ supportingText }}
    </p>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, getCurrentInstance, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, useId, useSlots, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtNewSettingBadge from '../FtNewSettingBadge/FtNewSettingBadge.vue'
import FtTooltip from '../FtTooltip/FtTooltip.vue'
import FtSyncedSettingIndicator from '../FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'

import store from '../../store/index'

import { vFirstVisible } from '../../helpers/firstVisible'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { isKeyboardEventKeyPrintableChar, isNullOrEmpty } from '../../helpers/strings'
import { getInputTextAscentOffset } from './inputTextMetrics'
import { shouldOpenExternalMediaUrl } from '../../helpers/externalMediaUrlChecks'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { isComposingKey } from '../../helpers/imeComposition'
import { focusWithRemote } from '../../helpers/focusWithRemote'

const { t } = useI18n()

const props = defineProps({
  invalid: { type: Boolean, default: false },
  multiline: { type: Boolean, default: false },
  selectOnClick: { type: Boolean, default: false },
  changeFilter: { type: Function, default: null },
  min: { type: [String, Number], default: null },
  step: { type: [String, Number], default: null },
  variant: {
    type: String,
    default: 'outlined',
    validator: value => ['outlined', 'rounded'].includes(value)
  },
  inputType: {
    type: String,
    default: 'text'
  },
  inputFilter: {
    type: Function,
    default: null
  },
  placeholder: {
    type: String,
    required: true
  },
  label: {
    type: String,
    default: null
  },
  supportingText: {
    type: String,
    default: ''
  },
  icon: {
    type: Array,
    default: null
  },
  maxlength: {
    type: Number,
    default: null
  },
  value: {
    type: String,
    default: ''
  },
  showActionButton: {
    type: Boolean,
    default: true
  },
  actionButtonLabel: {
    type: String,
    default: '',
  },
  forceActionButtonIconName: {
    type: Array,
    default: null
  },
  showLabel: {
    type: Boolean,
    default: true
  },
  isSearch: {
    type: Boolean,
    default: false
  },
  showSuggestionFillButton: {
    type: Boolean,
    default: false
  },
  externalMediaNavigation: {
    type: Boolean,
    default: false
  },
  disabled: {
    type: Boolean,
    default: false
  },
  readonly: {
    type: Boolean,
    default: false
  },
  dataList: {
    type: Array,
    default: () => []
  },
  dataListProperties: {
    type: Array,
    default: () => []
  },
  showDataWhenEmpty: {
    type: Boolean,
    default: false
  },
  /** The preview slot has buttons of its own instead of opening the text. */
  previewHasActions: {
    type: Boolean,
    default: false
  },
  tooltip: {
    type: String,
    default: ''
  },
  allowActionButtonWhenEmpty: {
    type: Boolean,
    default: false
  },
  settingKey: {
    type: String,
    default: ''
  },
  /** Extra attributes for the native input, such as combobox ARIA state. */
  inputAttributes: {
    type: Object,
    default: null
  },
  // Ranges of a multiline value to highlight, in order and not overlapping.
  /** @type {import('vue').PropType<{ start: number, end: number }[]>} */
  highlights: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['blur', 'change', 'clear', 'click', 'focus', 'input', 'input-click', 'keydown', 'remove'])

const id = useId()
const slots = useSlots()
// A TV remote focuses the options themselves, see handleKeyDown().
const television = computed(() => store.getters.getTelevision)
// Rounded fields are compact search and filter fields, so they show their
// label only as a placeholder, never as a floating label.
const labelVisible = computed(() => props.showLabel && props.variant !== 'rounded')
const showLeadingIcon = computed(() => props.icon !== null && !labelVisible.value && props.variant === 'rounded' && !props.isSearch)

const inputRef = useTemplateRef('inputRef')
const passwordVisible = ref(false)
const passwordVisibilityLabel = computed(() => passwordVisible.value
  ? t('Form Inputs.Hide Password')
  : t('Form Inputs.Show Password'))

watch([() => props.inputType, () => props.disabled], () => {
  passwordVisible.value = false
})

async function togglePasswordVisibility() {
  const input = inputRef.value
  if (!input || props.disabled) return

  const { selectionStart, selectionEnd, selectionDirection } = input
  passwordVisible.value = !passwordVisible.value
  await nextTick()
  if (selectionStart !== null && selectionEnd !== null) {
    // Chromium resets the selection of the retyped input at its next layout.
    // Lay it out first, so that reset cannot discard the restored selection.
    input.getBoundingClientRect()
    input.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
  }
}

const canStepDown = computed(() => props.min === null ||
  (inputData.value !== '' && Number(inputData.value) > Number(props.min)))

const STEP_REPEAT_DELAY = 400
const STEP_REPEAT_INTERVAL = 60
let stepTimer = 0
let stepChanged = false
let stepPointerType = ''

/**
 * Steps like a native spin button, which Firefox and Chromium draw differently.
 * Holding the button repeats the step.
 * @param {-1 | 1} direction
 * @param {PointerEvent} event
 */
function startStepping(direction, event) {
  stepPointerType = event.pointerType
  // A touch can start a scroll, so touch steps once it becomes a tap.
  if (event.button !== 0 || event.pointerType === 'touch') return
  stopStepping()
  stepValue(direction)
  const repeat = (delay) => {
    stepTimer = window.setTimeout(() => {
      stepValue(direction)
      repeat(STEP_REPEAT_INTERVAL)
    }, delay)
  }
  repeat(STEP_REPEAT_DELAY)
  // A button disabled at the minimum no longer receives its own pointerup,
  // and a release in another window reaches neither.
  window.addEventListener('pointerup', stopStepping)
  window.addEventListener('pointercancel', stopStepping)
  window.addEventListener('blur', stopStepping)
}

function stopStepping() {
  window.clearTimeout(stepTimer)
  window.removeEventListener('pointerup', stopStepping)
  window.removeEventListener('pointercancel', stopStepping)
  window.removeEventListener('blur', stopStepping)
  if (!stepChanged) return
  stepChanged = false
  inputRef.value?.dispatchEvent(new Event('change', { bubbles: true }))
}

/**
 * @param {-1 | 1} direction
 */
function stepValue(direction) {
  const input = inputRef.value
  const previousValue = input.value
  if (direction < 0) {
    input.stepDown()
  } else {
    input.stepUp()
  }
  if (input.value === previousValue) return
  stepChanged = true
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/**
 * @param {-1 | 1} direction
 */
function handleStepTap(direction) {
  if (stepPointerType !== 'touch') return
  stepValue(direction)
  stopStepping()
}

// stepUp() and stepDown() ignore disabled and readonly, so a hold must end when either turns on.
watch(() => props.disabled || props.readonly, (locked) => { if (locked) stopStepping() })
onBeforeUnmount(stopStepping)

const tooltipRef = useTemplateRef('tooltipRef')
const descriptionIds = computed(() => [
  tooltipRef.value?.id,
  props.supportingText ? `${id}-supporting` : null
].filter(Boolean).join(' ') || undefined)
const optionsList = useTemplateRef('optionsList')

watch(optionsList, (list, previousList, onCleanup) => {
  if (list === null) return
  // The viewport can keep its height while responsive rows become shorter.
  const observer = new ResizeObserver(() => {
    clampOverlayScrollTop(list, list.querySelector(':scope > li:last-of-type'))
  })
  observer.observe(list)
  const firstRow = list.querySelector('li')
  if (firstRow) observer.observe(firstRow)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

const inputData = ref(props.value)
const searchState = reactive({
  showOptions: false,
  selectedOption: -1,
  isPointerInList: false,
  keyboardSelectedOptionIndex: -1
})
const visibleDataList = ref(props.dataList)
const visibleDataListIndexes = ref(props.dataList.map((_, index) => index))

// Search history can hold thousands of entries. Render them in batches as the
// list is scrolled to its last rendered row.
const ROW_BATCH_SIZE = 40
const renderedRowCount = ref(ROW_BATCH_SIZE)
const renderedDataList = computed(() => visibleDataList.value.length > renderedRowCount.value
  ? visibleDataList.value.slice(0, renderedRowCount.value)
  : visibleDataList.value)

function renderMoreRows() {
  renderedRowCount.value += ROW_BATCH_SIZE
}
const removeButtonSelectedIndex = ref(-1)
const removalMade = ref(false)
const actionButtonIconName = shallowRef(props.forceActionButtonIconName ?? ['fas', 'magnifying-glass'])

// The template also requires rows or a preview, as slots are not reactive here.
const showOptions = computed(() => {
  return (inputData.value !== '' || props.showDataWhenEmpty) && searchState.showOptions
})

// Slots are not reactive, so these run during render instead of in computed
// values, which would keep the result from before a preview slot appeared.
const optionsListShown = () => showOptions.value && (visibleDataList.value.length > 0 || slots.preview !== undefined)
const optionsListId = `${id}-options`
// Fields that get a list, also an empty one, offer suggestions
const offersSuggestions = Object.keys(getCurrentInstance()?.vnode.props ?? {}).some(name => name === 'dataList' || name === 'data-list')
// The field keeps the focus and the arrow keys pick an option, so assistive
// technology reads the list as the field's suggestions. A TV remote moves the
// focus into the list instead, see handleKeyDown(). Options cannot hold
// controls, so rows with links, fill or remove buttons, and previews, keep
// their own semantics instead.
const hasComboboxSemantics = () => !props.multiline && !television.value && offersSuggestions &&
  !props.showSuggestionFillButton && slots.preview === undefined &&
  !props.dataListProperties.some(entry => entry?.isLink || entry?.isRemoveable)
const comboboxAttributes = () => {
  if (!hasComboboxSemantics()) return null
  const shown = optionsListShown()
  return {
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': shown,
    'aria-controls': shown ? optionsListId : undefined,
    'aria-activedescendant': shown && searchState.selectedOption !== -1
      ? `${optionsListId}-${searchState.selectedOption}`
      : undefined
  }
}

const searchStateKeyboardSelectedOptionValue = computed(() => {
  return searchState.keyboardSelectedOptionIndex === -1
    ? null
    : visibleDataList.value[searchState.keyboardSelectedOptionIndex]
})

const inputDataDisplayed = computed(() => {
  if (!props.isSearch) { return inputData.value }

  /** @type {string | null | undefined} */
  const selectedOptionValue = searchStateKeyboardSelectedOptionValue.value
  if (selectedOptionValue != null && selectedOptionValue !== '') {
    return selectedOptionValue
  }

  return inputData.value
})

const inputDataPresent = computed(() => inputDataDisplayed.value.length > 0)

const showClearButton = computed(() => television.value && props.inputType === 'search' &&
  inputDataPresent.value && !props.disabled && !props.readonly)
// The field's own clear button keeps its place hidden, just inside the end padding.
const clearButtonInset = ref(0)
// The content box also changes with the padding, such as in another layout.
// A field can mount with text, before its input exists.
watch([showClearButton, inputRef], ([shown, input], _, onCleanup) => {
  if (!shown || !input) return
  const observer = new ResizeObserver(() => {
    const style = getComputedStyle(input)
    clearButtonInset.value = parseFloat(style.paddingInlineEnd) + parseFloat(style.borderInlineEndWidth)
  })
  observer.observe(input)
  onCleanup(() => observer.disconnect())
}, { flush: 'post', immediate: true })

const highlightsRef = useTemplateRef('highlightsRef')
// The highlights draw over the textarea, so they draw its selected text too.
const inputSelection = ref({ start: 0, end: 0 })
function updateInputSelection() {
  if (props.highlights.length === 0) return
  const input = inputRef.value
  const focused = input != null && input === document.activeElement
  const start = focused ? input.selectionStart : 0
  const end = focused ? input.selectionEnd : 0
  if (start !== inputSelection.value.start || end !== inputSelection.value.end) {
    inputSelection.value = { start, end }
  }
}
// Selection changes are skipped without highlights, so the selection may be stale when they appear.
watch(() => props.highlights.length > 0, (active) => { if (active) updateInputSelection() })
// Text controls fire selectionchange at themselves in Chromium, and at the document in older engines.
onMounted(() => document.addEventListener('selectionchange', updateInputSelection, true))
onBeforeUnmount(() => document.removeEventListener('selectionchange', updateInputSelection, true))

// A line break at the end needs a character after it to take up its line.
const highlightSegments = computed(() => {
  if (props.highlights.length === 0) return null
  const text = inputDataDisplayed.value
  const { start: selectionStart, end: selectionEnd } = inputSelection.value
  const boundaries = [...new Set([
    0,
    text.length,
    selectionStart,
    selectionEnd,
    ...props.highlights.flatMap(({ start, end }) => [start, end])
  ])].filter(index => index <= text.length).sort((a, b) => a - b)
  const segments = []
  let rangeIndex = 0
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i]
    while (rangeIndex < props.highlights.length && props.highlights[rangeIndex].end <= start) rangeIndex++
    segments.push({
      text: text.slice(start, boundaries[i + 1]),
      highlighted: rangeIndex < props.highlights.length && start >= props.highlights[rangeIndex].start,
      selected: start >= selectionStart && start < selectionEnd
    })
  }
  segments.push({ text: ' ', highlighted: false, selected: false })
  return segments
})
const inputTextStyle = computed(() => {
  if (!props.isSearch) return null

  const offset = getInputTextAscentOffset(inputDataDisplayed.value)
  const padding = (45 - 20) / 2

  return {
    '--search-input-padding-block-start': `${padding - offset}px`,
    '--search-input-padding-block-end': `${padding + offset}px`
  }
})

watch(() => props.dataList, () => updateVisibleDataList(removalMade.value), { deep: true })
watch(inputData, () => updateVisibleDataList())
watch(() => props.value, (value) => {
  if (value === inputData.value) { return }
  setInputText(value)
})

/**
 * Replaces the text without user input, e.g. when a parent restores it.
 * @param {string} text
 */
function setInputText(text) {
  inputData.value = text
  handleActionIconChange()
}

updateVisibleDataList()

/**
 * @param {KeyboardEvent | MouseEvent} [event]
 * @param {number} [dataListIndex]
 */
function handleClick(event, dataListIndex = getDataListIndex(searchState.keyboardSelectedOptionIndex) ?? -1) {
  // Emitting the value can make the parent filter its list again, which moves the row.
  const dataListProperty = props.dataListProperties[dataListIndex]
  const selectedValue = searchStateKeyboardSelectedOptionValue.value
  const query = (selectedValue != null && selectedValue !== '') ? selectedValue : inputData.value
  inputData.value = query

  // No action if no input text
  if (!inputDataPresent.value && !props.allowActionButtonWhenEmpty) {
    return
  }

  searchState.showOptions = false
  searchState.selectedOption = -1
  searchState.keyboardSelectedOptionIndex = -1
  removeButtonSelectedIndex.value = -1

  emit('input', query)
  emit('click', query, { event, dataListIndex, dataListProperty })
}

/**
 * Like Ctrl/Cmd+click, a middle-click on the search button searches in a new
 * tab. The button prevents `mousedown`, which starts autoscroll on Windows,
 * and `mouseup`, which pastes the selected text into the focused field on Linux.
 * @param {MouseEvent} event
 */
function handleActionAuxClick(event) {
  if (props.isSearch) handleClick(event)
}

function handleNativeClick(event) {
  if (focusedWithoutOptions) openOptions()
  if (props.selectOnClick) {
    inputRef.value?.focus()
    inputRef.value?.select()
  }
  emit('input-click', event)
}

/**
 * @param {Event} event
 */
function handleChange(event) {
  const value = props.changeFilter ? String(props.changeFilter(event.target.value)) : event.target.value
  inputData.value = value
  event.target.value = value
  emit('change', value)
}

/**
 * @param {string | InputEvent} data
 */
function handleInput(data) {
  const rawText = typeof data === 'string' ? data : inputRef.value.value
  const text = props.inputFilter ? props.inputFilter(rawText) : rawText
  if (text !== rawText && inputRef.value) {
    const input = inputRef.value
    const { selectionStart, selectionEnd } = input
    input.value = text
    if (selectionStart !== null && selectionEnd !== null) {
      input.setSelectionRange(
        props.inputFilter(rawText.slice(0, selectionStart)).length,
        props.inputFilter(rawText.slice(0, selectionEnd)).length
      )
    }
  }
  inputData.value = text
  openOptions()

  // Native cancel can clear a keyboard preview while inputData is already empty.
  if (text === '') updateVisibleDataList()

  if (
    props.isSearch &&
    searchState.selectedOption !== -1 &&
    inputData.value === visibleDataList.value[searchState.selectedOption]
  ) {
    return
  }

  handleActionIconChange()
  emit('input', text)
}

/**
 * Inserts text at the caret, or in place of the selection, as typing it would.
 * @param {string} text
 * @param {boolean} [asWord] adds the spaces that separate it from the text around it
 * @returns {boolean} false when it would not fit within `maxlength`
 */
function insertText(text, asWord = false) {
  const input = inputRef.value
  if (!input) return false
  const start = input.selectionStart ?? input.value.length
  const end = input.selectionEnd ?? start
  let insertion = text
  if (asWord) {
    if (start > 0 && !/\s/.test(input.value[start - 1])) insertion = ` ${insertion}`
    if (!/\s/.test(input.value[end] ?? '')) insertion = `${insertion} `
  }
  if (input.maxLength >= 0 && input.value.length - (end - start) + insertion.length > input.maxLength) return false
  input.setRangeText(insertion, start, end, 'end')
  // A selected suggestion with the same text would keep the change from being emitted
  searchState.selectedOption = -1
  searchState.keyboardSelectedOptionIndex = -1
  handleInput()
  return true
}

/** Like the field's own clear button, which the TV one replaces. */
function handleClearButtonClick() {
  const input = inputRef.value
  if (!input) return
  input.value = ''
  input.focus()
  handleInput()
}

function clearText() {
  // No action if no input text
  if (!inputDataPresent.value) { return }

  inputData.value = ''
  handleActionIconChange()
  updateVisibleDataList()
  searchState.isPointerInList = false

  inputRef.value.value = ''

  // Focus on input element after text is clear for better UX
  inputRef.value.focus()

  emit('clear')
}

// URL lookups are async, so only the latest one may update the icon.
let actionIconRequestId = 0

async function handleActionIconChange() {
  // Only need to update icon if visible
  if (!props.showActionButton) { return }

  const requestId = ++actionIconRequestId

  const inputText = props.isSearch ? inputData.value.trim() : inputData.value

  if (!inputDataPresent.value && props.forceActionButtonIconName === null) {
    // Change back to default icon if text is blank
    actionButtonIconName.value = ['fas', 'magnifying-glass']
    return
  }

  if (props.externalMediaNavigation && supportsYtDlp && shouldOpenExternalMediaUrl(inputText, store.getters.getCurrentInvidiousInstanceUrl)) {
    if (props.forceActionButtonIconName === null) actionButtonIconName.value = ['fas', 'arrow-right']
    return
  }

  // Update action button icon according to input
  try {
    const result = await store.dispatch('getYoutubeUrlInfo', inputText)
    if (requestId !== actionIconRequestId) { return }

    let isYoutubeLink = false

    switch (result.urlType) {
      case 'video':
      case 'playlist':
      case 'search':
      case 'channel':
      case 'hashtag':
      case 'post':
      case 'trending':
      case 'subscriptions':
      case 'history':
      case 'userplaylists':
      case 'clip':
        isYoutubeLink = true
        break

      case 'invalid_url':
      default: {
        // isYoutubeLink is already `false`
      }
    }

    if (props.forceActionButtonIconName === null) {
      if (isYoutubeLink) {
        // Go to URL (i.e. Video/Playlist/Channel
        actionButtonIconName.value = ['fas', 'arrow-right']
      } else {
        // Search with text
        actionButtonIconName.value = ['fas', 'magnifying-glass']
      }
    }
  } catch (ex) {
    // On exception, consider text as invalid URL
    if (requestId === actionIconRequestId && props.forceActionButtonIconName === null) {
      actionButtonIconName.value = ['fas', 'magnifying-glass']
    }

    // Rethrow exception
    throw ex
  }
}

/**
 * @param {number} index
 * @param {MouseEvent | KeyboardEvent} [event]
 */
function handleOptionClick(index, event) {
  if (removeButtonSelectedIndex.value !== -1) {
    handleRemoveClick(index)
    return
  }

  const selectedValue = visibleDataList.value[index]
  if (selectedValue == null) {
    resetSelectedOption()
    return
  }

  searchState.showOptions = false
  searchState.isPointerInList = false
  inputData.value = selectedValue
  searchState.keyboardSelectedOptionIndex = -1
  emit('input', inputData.value)
  handleClick(event, getDataListIndex(index))
}

/**
 * Enter and Space on the options that a TV remote focuses, see handleKeyDown().
 * Links activate on Enter by themselves.
 * @param {number} index
 * @param {KeyboardEvent} event
 */
function handleOptionKey(index, event) {
  if (getDataListProperty(index)?.isLink || isComposingKey(event)) return
  event.preventDefault()
  handleOptionClick(index, event)
}

/**
 * Let web browsers follow the real link themselves. Electron needs to route
 * middle-clicks through its logical tab service instead.
 * @param {number} index
 * @param {MouseEvent} event
 */
function handleOptionAuxClick(index, event) {
  if (!process.env.IS_ELECTRON || !getDataListProperty(index)?.isLink) {
    return
  }

  event.preventDefault()
  inputRef.value.focus()
  emit('click', visibleDataList.value[index], {
    event,
    dataListIndex: getDataListIndex(index),
    dataListProperty: getDataListProperty(index)
  })
}

/**
 * The preview shows what the input text opens, so it submits the text itself.
 * @param {MouseEvent | KeyboardEvent} event
 */
function handlePreviewClick(event) {
  searchState.isPointerInList = false
  searchState.keyboardSelectedOptionIndex = -1
  handleClick(event, -1)
}

/**
 * @param {MouseEvent} event
 */
function handlePreviewAuxClick(event) {
  if (!process.env.IS_ELECTRON) return

  event.preventDefault()
  inputRef.value.focus()
  emit('click', inputData.value, { event, dataListIndex: -1 })
}

function resetSelectedOption() {
  searchState.selectedOption = -1
  removeButtonSelectedIndex.value = -1
}

/**
 * @param {number} index
 */
function handleAcceptSuggestion(index) {
  const selectedValue = visibleDataList.value[index]
  if (selectedValue == null) return

  resetSelectedOption()
  searchState.keyboardSelectedOptionIndex = -1
  handleInput(selectedValue)
  searchState.isPointerInList = false
  inputRef.value.focus()
  inputRef.value.setSelectionRange(selectedValue.length, selectedValue.length)
  searchState.showOptions = false
}

/**
 * @param {number} index
 */
function handleRemoveClick(index) {
  if (!getDataListProperty(index)?.isRemoveable) { return }

  if (television.value && optionsList.value?.contains(document.activeElement)) {
    // A TV remote stays in the list, as focusing the field would open the keyboard.
    keepRemoteFocusOnRemoval(index)
  } else {
    // keep input in focus even when the to-be-removed "Remove" button was clicked
    inputRef.value.focus()
  }
  removalMade.value = true
  emit('remove', visibleDataList.value[index], { dataListIndex: getDataListIndex(index) })
}

/**
 * @param {number} visibleIndex
 * @returns {number}
 */
function getDataListIndex(visibleIndex) {
  return visibleDataListIndexes.value[visibleIndex]
}

/**
 * @param {number} visibleIndex
 * @returns {object | undefined}
 */
function getDataListProperty(visibleIndex) {
  return props.dataListProperties[getDataListIndex(visibleIndex)]
}

/**
 * @param {KeyboardEvent} event
 */
function handleKeyDown(event) {
  emit('keydown', event)
  if (event.defaultPrevented) {
    return
  }

  // Update Input box value if enter key was pressed and option selected
  if (!props.multiline && event.key === 'Enter' && !isComposingKey(event)) {
    if (removeButtonSelectedIndex.value !== -1) {
      handleRemoveClick(removeButtonSelectedIndex.value)
    } else if (searchState.selectedOption !== -1) {
      searchState.showOptions = false
      event.preventDefault()
      handleOptionClick(searchState.selectedOption)
    } else {
      handleClick(event)
    }

    return
  }

  if (visibleDataList.value.length === 0) { return }

  if (!focusedWithoutOptions || event.key === 'ArrowUp' || event.key === 'ArrowDown') openOptions()

  // A TV remote moves the focus into the list instead of highlighting an
  // option: its center button opens the keyboard on a text field, so it could
  // never pick the highlighted one.
  if (television.value && event.key.startsWith('Arrow')) return

  // "select" the Remove button through right arrow navigation, and unselect it with the left arrow
  if (event.key === 'ArrowRight') {
    removeButtonSelectedIndex.value = searchState.selectedOption
  } else if (event.key === 'ArrowLeft') {
    removeButtonSelectedIndex.value = -1
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    const newIndex = searchState.selectedOption + (event.key === 'ArrowDown' ? 1 : -1)
    updateSelectedOptionIndex(newIndex)
  } else {
    const selectedOptionValue = searchStateKeyboardSelectedOptionValue.value

    // Keyboard selected & is char
    if (!isNullOrEmpty(selectedOptionValue) && isKeyboardEventKeyPrintableChar(event.key)) {
      // Update input based on KB selected suggestion value instead of current input value
      event.preventDefault()
      handleInput(`${selectedOptionValue}${event.key}`)
    }
  }
}

/**
 * Updates the selected dropdown option index and handles the under/over-flow behavior
 * @param {number} index
 */
function updateSelectedOptionIndex(index) {
  searchState.selectedOption = index

  // unset selection of "Remove" button
  removeButtonSelectedIndex.value = -1

  // Allow deselecting suggestion
  if (searchState.selectedOption < -1) {
    searchState.selectedOption = visibleDataList.value.length - 1
  } else if (searchState.selectedOption > visibleDataList.value.length - 1) {
    searchState.selectedOption = -1
  }

  // Keyboard selection can move past the rendered rows, e.g. wrapping to the last entry.
  if (searchState.selectedOption >= renderedRowCount.value) {
    renderedRowCount.value = searchState.selectedOption + 1
  }

  // Update displayed value
  searchState.keyboardSelectedOptionIndex = searchState.selectedOption
}

function handleOutsideTouch(event) {
  const input = inputRef.value
  if (event.pointerType !== 'touch' || document.activeElement !== input || input.closest('.ft-input-component').contains(event.target)) return
  // iOS can retain focus after dismissing the keyboard, then consume player
  // taps to reopen it. Clear focus before those taps reach the player.
  searchState.isPointerInList = false
  searchState.showOptions = false
  input.blur()
}

// Scrollbar setup restores focus while suppressing focus events. Keep this
// listener for the component lifetime instead of relying on focus/blur pairs.
onMounted(() => {
  if (process.env.IS_IOS) document.addEventListener('pointerdown', handleOutsideTouch, true)
})

onBeforeUnmount(() => {
  if (process.env.IS_IOS) document.removeEventListener('pointerdown', handleOutsideTouch, true)
})

/** Closes the suggestions without picking one, as Escape or the mouse's Back button do. */
function dismissOptions() {
  // Focusing the field opens the suggestions, so it comes first. A TV remote's
  // focus opens no keyboard there, as in handleRemoveClick.
  if (optionsList.value?.contains(document.activeElement) && inputRef.value) {
    if (television.value) focusWithRemote(inputRef.value)
    else inputRef.value.focus()
  }
  searchState.showOptions = false
  searchState.isPointerInList = false
  searchState.keyboardSelectedOptionIndex = -1
  resetSelectedOption()
}

function closeOptions() {
  searchState.showOptions = false
  searchState.isPointerInList = false
}

function handleFocusOut(event) {
  if (!searchState.isPointerInList && !event.currentTarget.contains(event.relatedTarget)) {
    searchState.showOptions = false
  }
}

// The suggestions stay closed until the user types, clicks the field, or
// presses an arrow key, also when the focus returns with the window.
let focusedWithoutOptions = false

function openOptions() {
  focusedWithoutOptions = false
  searchState.showOptions = true
}

function handleInputBlur() {
  // The field stays the active element while only the window loses the focus.
  if (document.activeElement !== inputRef.value) focusedWithoutOptions = false
  emit('blur', inputData.value)
}

function handleFocus() {
  emit('focus')
  if (!focusedWithoutOptions) openOptions()
}

/**
 * Rows keep their index, so after a removal the next row moves up into the
 * removed one, which keeps a TV remote's focus on its Remove button. A next
 * row without one gets the focus on its option instead, which shows what
 * takes the removed row's place. The last row hands the focus to the row
 * before it. Either moves before the focused button goes, and with it the
 * list. When no rows remain, updateVisibleDataList() moves it to the field.
 * @param {number} index
 */
function keepRemoteFocusOnRemoval(index) {
  const rows = optionsList.value?.querySelectorAll(':scope > li:not(.previewOption)') ?? []
  const isLast = index === visibleDataList.value.length - 1
  if (!isLast && getDataListProperty(index + 1)?.isRemoveable) return
  let target
  if (isLast && index > 0) {
    const previousRow = rows[index - 1]
    target = previousRow?.querySelector('.removeButton') ?? previousRow?.querySelector('.optionWrapper')
  } else {
    target = rows[index]?.querySelector('.optionWrapper')
  }
  if (target instanceof HTMLElement) target.focus({ focusVisible: true })
}

async function updateVisibleDataList(preserveSelectionAfterRemoval = false) {
  // Restoring and clamping the offset force layouts. A list at its start has
  // no offset to reset, so typing into it skips both.
  const wasScrolled = optionsList.value != null && optionsList.value.scrollTop !== 0
  if (wasScrolled) {
    restoreOverlayScrollTop(optionsList.value, 0)
  }

  if (inputData.value.trim() === '') {
    visibleDataList.value = props.dataList
    visibleDataListIndexes.value = props.dataList.map((_, index) => index)
  } else {
    // Rows match by their value or the text they show instead, like the
    // title of a link in the search history.
    const lowerCaseInputData = inputData.value.toLowerCase()

    visibleDataListIndexes.value = props.dataList
      .map((_, index) => index)
      .filter(index => props.dataList[index].toLowerCase().includes(lowerCaseInputData) ||
        props.dataListProperties[index]?.displayText?.toLowerCase().includes(lowerCaseInputData))
    visibleDataList.value = visibleDataListIndexes.value.map(index => props.dataList[index])
  }

  // Keep the same row selected only while the removal is reflected in the
  // data list. A text change must clear it, otherwise its index can point past
  // the newly filtered list and submit an undefined value.
  if (!preserveSelectionAfterRemoval || searchState.selectedOption >= visibleDataList.value.length) {
    resetSelectedOption()
    searchState.keyboardSelectedOptionIndex = -1
  }

  if (!preserveSelectionAfterRemoval) {
    renderedRowCount.value = ROW_BATCH_SIZE
  }

  // The list closes once no rows remain, before it would take a TV remote's focus with it.
  if (preserveSelectionAfterRemoval && television.value && visibleDataList.value.length === 0 &&
    optionsList.value?.contains(document.activeElement) && inputRef.value) {
    focusWithRemote(inputRef.value)
  }

  removalMade.value = false

  if (!wasScrolled) return

  await nextTick()
  const list = optionsList.value
  const finalOption = list?.querySelector(':scope > li:last-of-type') ?? null
  if (list !== null) clampOverlayScrollTop(list, finalOption)
  // The list starts over, but a TV remote's focus stays on the row that moved up.
  if (preserveSelectionAfterRemoval && television.value && document.activeElement instanceof HTMLElement &&
    list?.contains(document.activeElement)) {
    document.activeElement.scrollIntoView({ block: 'nearest' })
  }
}

defineExpose({
  focus: () => {
    inputRef.value?.focus()
  },
  focusWithoutOptions: () => {
    if (!inputRef.value || document.activeElement === inputRef.value) return
    focusedWithoutOptions = true
    inputRef.value.focus()
  },
  blur: () => {
    // Under the pointer, the list would stay open
    closeOptions()
    inputRef.value?.blur()
  },
  select: () => {
    inputRef.value?.select()
  },

  /**
   * @param {string} text
   */
  setText: setInputText,

  insertText,

  clear: clearText
})
</script>

<style scoped src="./FtInput.css" />
