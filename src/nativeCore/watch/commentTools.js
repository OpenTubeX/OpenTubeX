// @ts-check
// What the comments of a section share beyond the section itself. In the
// WebView interface, each comment's own component does this.
import { reactive, ref, shallowReactive, watch } from 'vue'
import { useCommentWatching } from '../../renderer/components/CommentSection/commentWatching'
import { shouldOfferCommentTranslation } from '../../renderer/helpers/comment-translations'

/** @param {Record<string, any>} section the bindings of the comment section */
export function useCommentTools(section) {
  /** Whether a text is in another language, by the text. @type {Map<string, boolean>} */
  const offers = shallowReactive(new Map())
  const detecting = new Set()
  let generation = 0

  watch([section.translationLanguage, section.commentTranslationIgnoredLanguages, section.autoTranslateComments], () => {
    generation++
    offers.clear()
    detecting.clear()
  })

  /** @param {any} comment */
  async function detect(comment) {
    const text = comment.translationText
    const current = generation
    try {
      const offered = await shouldOfferCommentTranslation(text, section.translationLanguage.value, section.commentTranslationIgnoredLanguages.value)
      if (current !== generation) return
      offers.set(text, offered)
      if (offered) section.translateCommentAutomatically(comment, () => current === generation && comment.translationText === text)
      // The user reads this language now, so its translation goes too
      else if (comment.showTranslated) section.restoreCommentTranslation(comment)
    } catch (error) {
      console.error('Comment language detection failed', error)
    }
  }

  return {
    /** Whether a comment is being posted or saved. */
    posting: ref(false),
    /** Replies whose own replies the user folded. */
    collapsed: reactive(new Set()),
    /** How many replies of a thread show, by its ID, once it is more than at first. */
    replyLimits: reactive(new Map()),
    watching: useCommentWatching(section.youTubeComments),
    /**
     * Whether the comment offers a translation. The first time, detection
     * starts and the comment shows again once it knows.
     * @param {any} comment
     * @returns {boolean}
     */
    offersTranslation(comment) {
      const text = comment.translationText
      const known = offers.get(text)
      if (known !== undefined) return known
      if (!detecting.has(text)) {
        detecting.add(text)
        // Reading a comment for the interface must not change what it reads
        queueMicrotask(() => detect(comment))
      }
      return false
    },
  }
}

/** @typedef {ReturnType<typeof useCommentTools>} CommentTools */
