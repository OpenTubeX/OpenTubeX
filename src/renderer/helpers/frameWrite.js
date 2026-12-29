/**
 * Coalesces the writes of a gesture to one per animation frame. Touch input
 * can deliver several moves per frame, so each move replaces the pending
 * write with one for its own position, and the next frame runs the latest.
 * Release and cancellation flush or drop it, so a settle animation starts
 * where the finger lifted and no stale write lands after it.
 */
export function createFrameWrite() {
  let frame = null
  /** @type {(() => void) | null} */
  let pending = null

  function run() {
    frame = null
    const write = pending
    pending = null
    write?.()
  }

  return {
    /** @param {() => void} write */
    schedule(write) {
      pending = write
      frame ??= requestAnimationFrame(run)
    },
    /** Runs the pending write now. */
    flush() {
      if (frame !== null) cancelAnimationFrame(frame)
      run()
    },
    /** Drops the pending write. */
    cancel() {
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null
      pending = null
    },
  }
}
