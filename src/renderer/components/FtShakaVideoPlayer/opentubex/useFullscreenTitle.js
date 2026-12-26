import { computed, watch } from 'vue'

/**
 * The video title that is shown over the video in full screen.
 * @param {import('./playerContext').PlayerContext & {
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 * }} options
 */
export function useFullscreenTitle({ props, t, fullscreenPanels }) {
  const shownTitle = computed(() => props.displayTitle || props.title)

  /** @type {HTMLElement|null} */
  let fullscreenTitleOverlay = null

  // The title shows whether it opened the video information.
  watch(() => fullscreenPanels.dockedPanels.metadata.shown, open => {
    if (fullscreenTitleOverlay) fullscreenTitleOverlay.ariaExpanded = String(open)
  }, { flush: 'sync' })

  watch(shownTitle, title => {
    if (fullscreenTitleOverlay) {
      fullscreenTitleOverlay.textContent = title
      // Other sites' titles are passive headings, see `useControlsSetup`
      if (!props.externalUrl) fullscreenTitleOverlay.ariaLabel = `${t('Video.Metadata', 'Video information')}: ${title}`
    }
  })

  return {
    shownTitle,
    getFullscreenTitleOverlay: () => fullscreenTitleOverlay,
    setFullscreenTitleOverlay: value => { fullscreenTitleOverlay = value },
  }
}

/** @typedef {ReturnType<typeof useFullscreenTitle>} FullscreenTitle */
