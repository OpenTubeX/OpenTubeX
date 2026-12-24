export function createSponsorBlockMuteController({ getMuted, setMuted }) {
  const sources = new Set()
  const suppressedSources = new Set()
  let mutedBeforeSponsorBlock = false
  let overridden = false
  let pendingMutedValue = null
  // Whether the element's current mute came from SponsorBlock rather than the viewer
  let mutedBySponsorBlock = false

  function applyMuted(muted) {
    if (getMuted() === muted) {
      return
    }

    pendingMutedValue = muted
    setMuted(muted)
  }

  // The player also calls this regularly during a segment
  function setSourceActive(source, active) {
    // The viewer undid the last change before its volumechange, which then never arrives
    if (getMuted() !== pendingMutedValue) {
      pendingMutedValue = null
    }

    const wasActive = sources.size > 0
    const wasMutedBySponsorBlock = shouldMute()

    if (active) {
      sources.add(source)
    } else {
      sources.delete(source)
      suppressedSources.delete(source)
    }

    const isActive = sources.size > 0
    if (!wasActive && isActive) {
      mutedBeforeSponsorBlock = getMuted()
      overridden = false
      applyMuted(shouldMute())
    } else if (wasActive && !isActive) {
      if (!overridden) {
        applyMuted(mutedBeforeSponsorBlock)
      }
      overridden = false
    } else if (isActive && wasMutedBySponsorBlock !== shouldMute() && !overridden) {
      applyMuted(shouldMute())
    }
  }

  function shouldMute() {
    return [...sources].some(source => !suppressedSources.has(source))
  }

  function handleVolumeChange() {
    const muted = getMuted()
    const isPendingChange = muted === pendingMutedValue
    // Otherwise the viewer changed it back, so a later change to that value is the viewer's too
    pendingMutedValue = null
    if (isPendingChange) {
      mutedBySponsorBlock = muted
      return true
    }

    // Changing only the volume keeps SponsorBlock's mute; unmuting ends it.
    if (!muted) {
      mutedBySponsorBlock = false
    }

    if (sources.size > 0) {
      overridden = true
    }
    return false
  }

  function enforceMuted() {
    if (sources.size === 0) {
      return
    }

    overridden = false
    applyMuted(true)
  }

  function setSourceSuppressed(source, suppressed) {
    if (!sources.has(source)) {
      suppressedSources.delete(source)
      return
    }

    if (suppressedSources.has(source) === suppressed) {
      return
    }

    if (suppressed) {
      suppressedSources.add(source)
    } else {
      suppressedSources.delete(source)
    }

    overridden = false
    applyMuted(shouldMute())
  }

  function reset() {
    const wasActive = sources.size > 0
    sources.clear()
    suppressedSources.clear()
    if (wasActive && !overridden) {
      applyMuted(mutedBeforeSponsorBlock)
    }
    overridden = false
  }

  return {
    enforceMuted,
    handleVolumeChange,
    isMutedBySponsorBlock: () => mutedBySponsorBlock,
    reset,
    setSourceActive,
    setSourceSuppressed,
  }
}
