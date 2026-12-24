import { ref } from 'vue'

/**
 * How far playback is behind a live stream's latest moment, and whether it counts as live. The end of the seek range moves in steps, so the distance is smoothed.
 * @param {import('./playerContext').PlayerContext} options
 */
export function useLiveEdge({ props, container, getUi }) {
  /**
   * Whether playback is at the live edge, where Shaka shows "Live" in the time
   * display and cancels speeds above normal, so speed controls are hidden there.
   */
  const atLiveEdge = ref(false)

  /**
   * The live edge that non-YouTube streams are measured against, which advances
   * with the clock, and whether playback counted as live at the last update.
   * @type {{ edge: number, at: number } | null}
   */
  let smoothedLiveEdge = null
  let liveEdgeLatched = false
  /** Whether the current source's live edge moves in segment-sized steps, and since when it moved smoothly. */
  let liveEdgeSteps = false
  /** @type {number | null} */
  let liveEdgeSmoothSince = null
  /**
   * The current source's timeline, looked up once because `getManifest()` logs
   * a warning on every call. Native HLS playback has none.
   * @type {shaka.media.PresentationTimeline | null | undefined}
   */
  let liveTimeline

  /**
   * The seconds behind the live edge that the time display shows, or 0 while
   * playback counts as live. The shaka-player patch calls this for the time
   * display, so it and the speed controls agree.
   * @param {number} seekRangeEnd
   * @param {number} displayTime
   */
  function getSecondsBehindLive(seekRangeEnd, displayTime) {
    const controls = getUi()?.getControls()
    const player = controls?.getPlayer()
    // YouTube keeps Shaka's own rule: live from less than a second behind the edge
    if (!props.externalUrl || !player) return Math.floor(seekRangeEnd - displayTime)

    // HLS playlists list whole segments, so once a stream falls behind the clock,
    // such as after an upload hiccup, Shaka holds the edge at the newest segment
    // and moves it in segment-sized steps while playback moves smoothly. Against
    // that edge, the distance behind swings by a whole segment, and the time
    // flickered between two values (2 seconds on Twitch). Measure against an edge
    // that advances with the clock instead, between Shaka's edge and one segment
    // past it. It follows Shaka's edge again within one segment.
    if (liveTimeline === undefined) liveTimeline = player.getManifest()?.presentationTimeline ?? null
    const segmentDuration = liveTimeline?.getMaxSegmentDuration() || 1
    const now = performance.now() / 1000
    // Shaka only updates the time while the controls are shown, so a stale edge starts over
    const fresh = !!smoothedLiveEdge && now - smoothedLiveEdge.at < segmentDuration
    const projected = fresh ? smoothedLiveEdge.edge + now - smoothedLiveEdge.at : seekRangeEnd
    const edge = Math.min(Math.max(projected, seekRangeEnd), seekRangeEnd + segmentDuration)
    smoothedLiveEdge = { edge, at: now }
    const behindLive = edge - displayTime

    // The edge steps while Shaka holds it, and moves smoothly again once a late
    // playlist catches up
    const heldFor = edge - seekRangeEnd
    if (heldFor > segmentDuration / 2) {
      liveEdgeSteps = true
    }
    if (!fresh || heldFor > 0.1) {
      liveEdgeSmoothSince = null
    } else if (now - (liveEdgeSmoothSince ??= now) > 2 * segmentDuration) {
      liveEdgeSteps = false
    }

    // Like Shaka, count playback as live until it falls a second behind the edge,
    // and once live, until it falls another second behind. While the edge steps,
    // playback that seeks to Shaka's edge falls up to a segment behind the
    // smoothed one until Shaka's edge moves, so that is still live too. Paused
    // playback only falls further behind, so it doesn't become live again just
    // because the edge turned out to step.
    const segmentAllowance = liveEdgeSteps && (liveEdgeLatched || !controls.getVideo().paused) ? segmentDuration : 0
    const liveThreshold = segmentAllowance + (liveEdgeLatched ? 2 : 1)
    liveEdgeLatched = !controls.isSeeking() && behindLive < liveThreshold
    return liveEdgeLatched ? 0 : Math.floor(behindLive)
  }

  /** Follows the time display, which shows "Live" while playback is less than a second behind by `getSecondsBehindLive`. */
  function updateAtLiveEdge() {
    const controls = getUi()?.getControls()
    const player = controls?.getPlayer()
    if (!player) {
      atLiveEdge.value = false
      return
    }
    const { start, end } = player.seekRange()
    const reachedLiveEdge = !Number.isFinite(end - start) ||
      (player.isDynamic() && !controls.isSeeking() && getSecondsBehindLive(end, controls.getDisplayTime()) < 1)
    // The speed menu stays open after its button hides, so close it when playback catches up.
    // Shaka shows one settings menu at a time, so this leaves no other menu closed.
    if (reachedLiveEdge && !atLiveEdge.value && container.value?.querySelector('.shaka-playback-rates:not(.shaka-hidden)')) {
      controls.hideSettingsMenus()
    }
    atLiveEdge.value = reachedLiveEdge
  }

  /** After a seek or a new source, playback counts as live again only from closer to the edge. */
  function resetAtLiveEdge() {
    liveEdgeLatched = false
  }

  /** A new source has its own timeline and live edge. */
  function resetLiveEdgeSource() {
    resetAtLiveEdge()
    smoothedLiveEdge = null
    liveEdgeSteps = false
    liveEdgeSmoothSince = null
    liveTimeline = undefined
  }

  return { atLiveEdge, getSecondsBehindLive, updateAtLiveEdge, resetAtLiveEdge, resetLiveEdgeSource }
}

/** @typedef {ReturnType<typeof useLiveEdge>} LiveEdge */
