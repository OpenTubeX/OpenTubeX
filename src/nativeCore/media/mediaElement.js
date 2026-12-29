// @ts-check
// What the shared page reads from the `<video>` element of its player, answered
// from what the native player reports.

/**
 * @param {Record<string, any>} methods of the player, which this adds to
 * @param {{ report: import('../watch/playerState.js').PlayerReport, props: Record<string, any>, command: (name: string, data?: Record<string, unknown>) => void, emit: (event: string, ...args: any[]) => void }} player
 */
export function addMediaElement(methods, { report, props, command, emit }) {
  const video = {
    get duration() { return report.duration ?? NaN },
    get currentTime() { return methods.getCurrentTime() },
    get paused() { return report.paused },
    get playbackRate() { return report.rate },
    get volume() { return 1 },
    get muted() { return report.muted },
    // The native player plays separate files as one, and repeats the video under a longer soundtrack.
    get loop() { return false },
    set loop(_loops) { /* see above */ },
    pause: () => command('pause'),
  }
  const { setCurrentTime } = methods
  Object.defineProperties(methods, Object.getOwnPropertyDescriptors({
    $refs: { video, container: null, scrollMiniPlaceholder: null },
    scrollMiniPlayerActive: false,
    /** Where the source that failed to load would have started. */
    getLoadStartTime: () => props.startTime ?? null,
    /** How many seconds playback is behind the latest moment of a live stream. The clock moves both on until the next report. */
    getLiveDelay: () => report.loaded && report.seekEnd !== null ? Math.max(0, report.seekEnd - report.position) : null,
    /**
     * The viewer's own seeks come back as events, unlike those of the page.
     * @param {number} position
     * @param {boolean} [recordSeek]
     */
    setCurrentTime(position, recordSeek = false) {
      setCurrentTime(position, recordSeek)
      if (!recordSeek) emit('seeking', position)
    },
  }))
}
