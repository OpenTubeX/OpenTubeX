import { translateSponsorBlockCategory } from '../../../helpers/player/utils'
import { isHexColor } from '../../../helpers/colors'
import { updateSponsorBlockSeekBarState } from '../../../helpers/player/sponsorBlockSeekBar'

/**
 * Draws the SponsorBlock segments on the seek bar.
 * @param {import('./playerContext').PlayerContext & {
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 *   addMarkers: (markers: HTMLElement[]) => void,
 * }} options
 */
export function useSponsorBlockMarkers({ container, hasLoaded, getPlayer, sponsorBlock, addMarkers }) {
  function clearSponsorBlockMarkers() {
    container.value.querySelectorAll('.sponsorBlockMarker').forEach(marker => marker.remove())
  }

  function getSponsorBlockMarkerDuration() {
    if (hasLoaded.value && getPlayer()) {
      const { start, end } = getPlayer().seekRange()
      return end - start
    }

    return sponsorBlock.getSponsorBlockAverageVideoDuration() || sponsorBlock.getSponsorBlockSubmissionVideoDuration() || 0
  }

  /**
   * @param {{ category: import('../../../helpers/sponsorblock').SponsorBlockCategory, startTime: number, endTime: number }} segment
   * @param {number} duration
   * @param {string} [className]
   */
  function createMarker(segment, duration, className = '') {
    const marker = document.createElement('div')
    const isPoint = sponsorBlock.isSponsorBlockPointSegment(segment)
    const start = segment.startTime / duration * 100
    const width = (segment.endTime - segment.startTime) / duration * 100

    marker.title = translateSponsorBlockCategory(segment.category)
    marker.className = `sponsorBlockMarker ${className}`
    marker.classList.toggle('sponsorBlockPointMarker', isPoint)
    marker.style.setProperty('--marker-start', String(start))
    // A point switches state as a whole; keep its gradient divisor nonzero.
    marker.style.setProperty('--marker-width', String(Math.max(width, 0.001)))
    marker.style.left = isPoint ? `calc(${start}% - 1px)` : `${start}%`
    if (!isPoint) marker.style.width = `${width}%`
    return marker
  }

  function refreshSponsorBlockMarkers() {
    clearSponsorBlockMarkers()

    const duration = getSponsorBlockMarkerDuration()
    if (!Number.isFinite(duration) || duration <= 0) {
      return
    }

    const markers = sponsorBlock.getSponsorBlockSegments().map((segment) => {
      const color = sponsorBlock.sponsorSkips.value.categoryData[segment.category]?.color ?? 'Green'
      if (!isHexColor(color)) return createMarker(segment, duration, `main${color}`)

      const marker = createMarker(segment, duration)
      marker.style.setProperty('--primary-color', color)
      return marker
    })

    const draftMarkers = sponsorBlock.sponsorBlockCompleteDraftSegments.value
      .filter(segment => !sponsorBlock.isSponsorBlockFullVideoSegment(segment))
      .map(segment => createMarker(segment, duration, 'sponsorBlockDraftMarker'))

    const allMarkers = markers.concat(draftMarkers)
    addMarkers(allMarkers)
    if (allMarkers.length > 0) {
      const seekBarContainer = container.value.querySelector('.shaka-seek-bar-container')
      if (seekBarContainer instanceof HTMLElement) updateSponsorBlockSeekBarState(seekBarContainer)
    }
  }

  return { clearSponsorBlockMarkers, refreshSponsorBlockMarkers }
}

/** @typedef {ReturnType<typeof useSponsorBlockMarkers>} SponsorBlockMarkers */
