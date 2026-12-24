import { translateSponsorBlockCategory } from '../../../helpers/player/utils'
import { isHexColor } from '../../../helpers/colors'
import { updateSponsorBlockSeekBarState } from '../../../helpers/player/sponsorBlockSeekBar'

function createSponsorBlockMarker(
  duration,
  startTime,
  endTime,
  title,
  className,
  isPointMarker = false,
  customColor = null
) {
  const markerDiv = document.createElement('div')

  markerDiv.title = title
  markerDiv.className = className
  markerDiv.style.setProperty('--marker-start', (startTime / duration * 100).toString())
  // A point switches state as a whole; keep its gradient divisor nonzero.
  markerDiv.style.setProperty('--marker-width', Math.max((endTime - startTime) / duration * 100, 0.001).toString())
  if (customColor !== null) {
    markerDiv.style.setProperty('--primary-color', customColor)
  }
  if (isPointMarker) {
    markerDiv.style.left = `calc(${(startTime / duration) * 100}% - 1px)`
  } else {
    markerDiv.style.width = `${((endTime - startTime) / duration) * 100}%`
    markerDiv.style.left = `${(startTime / duration) * 100}%`
  }

  return markerDiv
}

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

  function refreshSponsorBlockMarkers() {
    clearSponsorBlockMarkers()

    const duration = getSponsorBlockMarkerDuration()
    if (!Number.isFinite(duration) || duration <= 0) {
      return
    }

    const markers = sponsorBlock.getSponsorBlockSegments().map((segment) => {
      const isPointMarker = sponsorBlock.isSponsorBlockPointSegment(segment)
      const color = sponsorBlock.sponsorSkips.value.categoryData[segment.category]?.color ?? 'Green'
      const customColor = isHexColor(color) ? color : null

      return createSponsorBlockMarker(
        duration,
        segment.startTime,
        segment.endTime,
        translateSponsorBlockCategory(segment.category),
        `sponsorBlockMarker${isPointMarker ? ' sponsorBlockPointMarker' : ''}${customColor === null ? ` main${color}` : ''}`,
        isPointMarker,
        customColor
      )
    })

    const draftMarkers = sponsorBlock.sponsorBlockCompleteDraftSegments.value
      .filter(segment => !sponsorBlock.isSponsorBlockFullVideoSegment(segment))
      .map((segment) => {
        const isPointMarker = sponsorBlock.isSponsorBlockPointSegment(segment)

        return createSponsorBlockMarker(
          duration,
          segment.startTime,
          segment.endTime,
          translateSponsorBlockCategory(segment.category),
          `sponsorBlockMarker sponsorBlockDraftMarker${isPointMarker ? ' sponsorBlockPointMarker' : ''}`,
          isPointMarker
        )
      })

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
