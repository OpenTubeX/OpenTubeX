/**
 * Draws chapter markers on the seek bar, and places the markers of other features.
 * @param {import('./playerContext').PlayerContext} options
 */
export function useSeekBarMarkers({ props, container, getPlayer }) {
  function createChapterMarkers() {
    const { start, end } = getPlayer().seekRange()
    const duration = end - start

    addMarkers(
      props.chapters.map(chapter => {
        const markerDiv = document.createElement('div')

        markerDiv.title = chapter.title
        markerDiv.className = 'chapterMarker'
        // Due to unknown reasons, there are offsets to the left of actual timestamp on seek bar for later timestamps
        // The markers will be adjusted to the left to align with the chapter previews
        const extraOffsetPercentAbs = Math.pow(((chapter.startSeconds - (duration * 0.5)) / duration), 2)
        const extraOffsetPercent = chapter.startSeconds > duration * 0.5 ? -extraOffsetPercentAbs : extraOffsetPercentAbs
        markerDiv.style.left = `calc(${((chapter.startSeconds) / duration) * 100 + extraOffsetPercent}% - 1px)`

        return markerDiv
      })
    )
  }

  function refreshChapterMarkers() {
    if (!getPlayer() || !container.value?.querySelector('.shaka-seek-bar-container')) return
    container.value.querySelectorAll('.chapterMarker').forEach(marker => marker.remove())
    if (props.chapters.length > 0) {
      createChapterMarkers()
    }
  }

  /**
   * @param {HTMLElement[]} markers
   */
  function addMarkers(markers) {
    const seekBarContainer = container.value.querySelector('.shaka-seek-bar-container')
    // addUICustomizations draws them once the controls exist
    if (!(seekBarContainer instanceof HTMLElement)) return

    let markerBar = seekBarContainer.querySelector(':scope > .markerContainer')
    if (!markerBar) {
      markerBar = document.createElement('div')
      markerBar.className = 'markerContainer'
      seekBarContainer.prepend(markerBar)
    }
    markerBar.append(...markers)
  }

  return { createChapterMarkers, refreshChapterMarkers, addMarkers }
}

/** @typedef {ReturnType<typeof useSeekBarMarkers>} SeekBarMarkers */
