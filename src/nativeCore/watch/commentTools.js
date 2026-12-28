// @ts-check
// What the comments of a section share beyond the section itself. In the
// WebView interface, each comment's own component does this.
import { reactive, ref, shallowReactive, toRaw, watch } from 'vue'
import { useCommentWatching } from '../../renderer/components/CommentSection/commentWatching'
import { shouldOfferCommentTranslation } from '../../renderer/helpers/comment-translations'

/** @param {Record<string, any>} section the bindings of the comment section */
export function useCommentTools(section) {
  /** Whether a text is in another language, by the text. @type {Map<string, boolean>} */
  const offers = shallowReactive(new Map())
  /** Comments with the same text share its detection. @type {Map<string, Promise<boolean>>} */
  const detections = new Map()
  /** The text that a comment was last checked with. @type {WeakMap<object, string>} */
  let checked = new WeakMap()
  let generation = 0

  watch([section.translationLanguage, section.commentTranslationIgnoredLanguages, section.autoTranslateComments], () => {
    generation++
    offers.clear()
    detections.clear()
    checked = new WeakMap()
  })

  /** @param {any} comment @param {string} text */
  async function check(comment, text) {
    const current = generation
    const isCurrent = () => current === generation && comment.translationText === text
    try {
      let detection = detections.get(text)
      if (!detection) {
        detection = shouldOfferCommentTranslation(text, section.translationLanguage.value, section.commentTranslationIgnoredLanguages.value)
        detections.set(text, detection)
      }
      const offered = await detection
      if (current !== generation) {
        // Without an answer yet, clearing them showed no comment again, which would check it with the new settings
        offersTranslation(comment)
        return
      }
      offers.set(text, offered)
      if (!isCurrent()) return
      if (offered) section.translateCommentAutomatically(comment, isCurrent)
      // The user reads this language now, so its translation goes too, also one that still loads
      else if (comment.showTranslated || section.loadingTranslationIds.has(comment.id)) section.restoreCommentTranslation(comment)
    } catch (error) {
      console.error('Comment language detection failed', error)
    }
  }

  /**
   * Whether the comment offers a translation. The first time, detection
   * starts and the comment shows again once it knows.
   * @param {any} comment
   * @returns {boolean}
   */
  function offersTranslation(comment) {
    const text = comment.translationText
    const key = toRaw(comment)
    if (checked.get(key) !== text) {
      checked.set(key, text)
      // Reading a comment for the interface must not change what it reads
      queueMicrotask(() => check(comment, text))
    }
    return offers.get(text) ?? false
  }

  return {
    /** Whether a comment is being posted or saved. */
    posting: ref(false),
    /** Replies whose own replies the user folded. */
    collapsed: reactive(new Set()),
    /** How many replies of a thread show, by its ID, once it is more than at first. */
    replyLimits: reactive(new Map()),
    watching: useCommentWatching(section.youTubeComments),
    offersTranslation,
  }
}

/** @typedef {ReturnType<typeof useCommentTools>} CommentTools */
