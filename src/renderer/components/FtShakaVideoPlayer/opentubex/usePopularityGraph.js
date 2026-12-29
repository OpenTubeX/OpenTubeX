import { computed, watch } from 'vue'
import { createPopularityPath } from '../../../helpers/player/videoPopularity'
import store from '../../../store/index'
import { formatDurationAsTimestamp } from '../../../helpers/utils'

/**
 * Draws the "Most replayed" graph above the seek bar.
 * @param {import('./playerContext').PlayerContext & {
 *   seekBarPreview: import('./useSeekBarPreview').SeekBarPreview,
 * }} options
 */
export function usePopularityGraph({ props, t, container, isLive, hasLoaded, getPlayer, seekBarPreview }) {
  const hidePopularityGraph = computed(() => store.getters.getHidePopularityGraph)

  function refreshPopularityGraph() {
    const seekBarContainer = container.value?.querySelector('.shaka-seek-bar-container')
    if (!seekBarContainer) return
    try {
      addPopularityGraph(seekBarContainer)
    } finally {
      // The graph moves the seek preview, which measures it again.
      seekBarContainer.dispatchEvent(new Event('ft-seek-bar-layout-change'))
      // It moves without resizing, which the chapter title's observer misses.
      seekBarPreview.fitChapterPreview()
    }
  }

  /** @param {HTMLElement} seekBarContainer */
  function addPopularityGraph(seekBarContainer) {
    seekBarContainer.querySelector('.ft-popularity-graph')?.remove()
    seekBarContainer.classList.remove('ft-has-popularity')
    const thumbnailTime = seekBarContainer.querySelector('.shaka-player-ui-thumbnail-time')
    const preview = seekBarPreview.seekBarTooltipLabels.get(thumbnailTime)
    if (preview) seekBarPreview.updateSeekBarTooltip(seekBarContainer, preview.hoverTime, preview.secondsPerPixel)
    if (hidePopularityGraph.value || !hasLoaded.value || isLive.value || !getPlayer()) return

    const path = createPopularityPath(props.popularityMarkers, getPlayer().seekRange())
    if (!path) return
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.classList.add('ft-popularity-graph')
    svg.setAttribute('viewBox', '0 0 1000 40')
    svg.setAttribute('preserveAspectRatio', 'none')
    svg.setAttribute('role', 'img')
    const peak = props.popularityMarkers.reduce((peak, marker) => marker.intensity > peak.intensity ? marker : peak)
    svg.setAttribute('aria-label', `${t('Video.Player.Most Replayed')}: ${formatDurationAsTimestamp(peak.startSeconds)}`)
    const area = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    area.setAttribute('d', path)
    svg.appendChild(area)
    seekBarContainer.appendChild(svg)
    seekBarContainer.classList.add('ft-has-popularity')
  }

  watch([() => props.popularityMarkers, hasLoaded, isLive, hidePopularityGraph, () => t('Video.Player.Most Replayed')], refreshPopularityGraph, { flush: 'post' })

  return { refreshPopularityGraph }
}

/** @typedef {ReturnType<typeof usePopularityGraph>} PopularityGraph */
