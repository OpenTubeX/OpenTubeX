import { applyAnimationSpeed } from './animationSpeed'
import { getCapacitorTabPreviewRegion } from './capacitorTabPreviewRegion'
import { getFixedBackgroundContainment, getWindowFieldPlacement } from './fixedBackground'
import { holdWindowedLists } from './windowedList'

export function organizerSwipeProgress(distance, height) {
  return Math.max(0, Math.min(1, distance / Math.min(320, height * 0.45)))
}

export function shouldOpenSwipedOrganizer(distance, height, elapsed) {
  return organizerSwipeProgress(distance, height) >= 0.35 ||
    (distance >= 48 && distance / Math.max(1, elapsed) > 0.5)
}

// Animate the live page rather than a screenshot, preserving video and scroll
// position. Use the same viewport bounds as the cached preview.
export function createOrganizerSwipeAnimation(page, preview, overlay) {
  const from = page.getBoundingClientRect()
  const to = preview.getBoundingClientRect()
  const scale = to.width / from.width
  const region = getCapacitorTabPreviewRegion()
  const top = Math.max(0, Math.min(from.height, region.top - from.top))
  const bottom = Math.max(0, from.top + from.height - region.bottom)
  const visibleBottom = from.height - bottom
  const cropBottom = Math.min(visibleBottom, top + to.height / scale)
  const fillsPreview = (from.height - top - bottom) * scale >= to.height
  const radius = Number.parseFloat(getComputedStyle(preview).borderTopLeftRadius) || 0
  const reduced = document.documentElement.dataset.reducedMotion === 'reduce'
  // The shrinking page takes most of its rows out of the viewport. Evicting
  // them, and mounting them again once the organizer covers the page or the
  // page grows back, would rebuild them twice for every opening.
  const releaseWindowedLists = holdWindowedLists()
  const animations = []
  /** @type {{ element: HTMLElement, name: string }[]} */
  let pageStyles = []
  /**
   * The page's morph at a progress, so settling can continue from any frame.
   * @param {number} fraction
   */
  const pageFrameAt = fraction => {
    // Exact ends keep the final frame identical to the gesture's.
    const mix = (from, to) => fraction === 1 ? to : from + (to - from) * fraction
    const cornerRadius = mix(0, radius / scale)
    return {
      transform: `translate(${mix(0, to.left - from.left)}px, ${mix(0, to.top - from.top - top * scale)}px) scale(${mix(1, scale)})`,
      clipPath: `inset(${top}px 0 calc(100% - ${mix(visibleBottom, cropBottom)}px) round ${cornerRadius === 0 ? '0px' : `${cornerRadius}px ${cornerRadius}px 0 0`})`,
      opacity: fillsPreview ? 1 : 1 - fraction
    }
  }
  // The organizer is fully shown from this progress on.
  const BACKDROP_SHOWN = 0.18
  /**
   * The backdrop's keyframes from one progress to another. The effect's easing
   * applies before keyframe offsets, so they are fractions of that distance.
   * @param {number} start
   * @param {number} destination
   */
  const backdropFrames = (start, destination) => {
    const opacityAt = progress => ({ opacity: Math.min(1, progress / BACKDROP_SHOWN) })
    const offset = (BACKDROP_SHOWN - start) / (destination - start)
    return offset > 0 && offset < 1
      ? [opacityAt(start), { opacity: 1, offset }, opacityAt(destination)]
      : [opacityAt(start), opacityAt(destination)]
  }
  if (!reduced) {
    // The page lets the window's field show through, so its backdrop paints
    // the field where the page covers it. The class's transform hint also
    // makes the page contain the fixed field layers of its cards, which
    // would jump to other parts of their fields and span the whole page,
    // where repainting them for every step of the crop drops frames. Measure
    // them before the hint applies, see getFixedBackgroundContainment.
    const { size, position } = getWindowFieldPlacement(from.left, from.top)
    pageStyles = [
      { element: page, name: '--organizer-swipe-field-size', value: size },
      { element: page, name: '--organizer-swipe-field-position', value: position },
      ...getFixedBackgroundContainment(page)
    ]
    page.classList.add('organizerSwipePage')
    for (const { element, name, value } of pageStyles) element.style.setProperty(name, value)
    // Short landscape pages cannot fill a compact card at this width scale.
    // Crossfade to the cached image, which covers the whole card.
    if (fillsPreview) {
      preview.classList.add('organizerSwipePreview')
    }
    animations.push(page.animate([
      // Anchor the crop to the captured region, not the page's old height:
      // feed rows can load or disappear while the finger is still down.
      pageFrameAt(0),
      pageFrameAt(1)
    ], { duration: 1000, fill: 'both' }))
  }
  // Reveal the organizer early so its header never remains superimposed on
  // the app header while the live page continues travelling to its card.
  const backdrop = reduced
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [{ opacity: 0 }, { opacity: 1, offset: BACKDROP_SHOWN }, { opacity: 1 }]
  animations.push(overlay.animate(backdrop, { duration: 1000, fill: 'both' }))
  for (const animation of animations) animation.pause()
  let disposed = false
  let progress = 0
  return {
    update(value) {
      if (disposed) return
      progress = value
      for (const animation of animations) animation.currentTime = value * 1000
    },
    async finish(commit) {
      if (disposed) return
      const destination = commit ? 1 : 0
      if (!reduced && progress !== destination) {
        // Hand settlement directly to Web Animations on the compositor instead
        // of scrubbing currentTime in a JS rAF loop, which forces a main-thread
        // commit and raster pass on every frame.
        const start = progress
        for (const animation of animations) animation.cancel()
        animations.length = 0
        const timing = { duration: 240, easing: 'cubic-bezier(0.33, 1, 0.68, 1)', fill: 'both' }
        animations.push(
          applyAnimationSpeed(page.animate([pageFrameAt(start), pageFrameAt(destination)], timing)),
          applyAnimationSpeed(overlay.animate(backdropFrames(start, destination), timing))
        )
        progress = destination
        await Promise.all(animations.map(animation => animation.finished.catch(() => {})))
        return
      }
      this.update(destination)
    },
    dispose() {
      disposed = true
      releaseWindowedLists()
      for (const animation of animations) animation.cancel()
      page.classList.remove('organizerSwipePage')
      for (const { element, name } of pageStyles) element.style.removeProperty(name)
      preview.classList.remove('organizerSwipePreview')
    }
  }
}
