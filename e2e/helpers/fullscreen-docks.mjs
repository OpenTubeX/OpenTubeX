/** Sample layout and fitted image sizes while toggling the real metadata dock. */
export async function measureFullscreenDockToggle(watch, open) {
  return watch.evaluate(async (component, open) => {
    const video = document.querySelector('.ftVideoPlayer video')
    const player = document.querySelector('.ftVideoPlayer')
    const controls = document.querySelector('.ftVideoPlayer .shaka-controls-container')
    const actionDock = document.querySelector('.ftVideoPlayer .fullscreenActions')
    // Offsets ignore transforms, so they only change when the dock's layout does.
    const actionDockEnd = () => actionDock.offsetLeft + actionDock.offsetWidth
    const widths = [video.clientWidth]
    const controlWidths = [controls.clientWidth]
    const actionDockEnds = [actionDockEnd()]
    const fittedWidths = []
    let animationKeyframes = []
    let actionDockKeyframes = []
    const frames = []
    const start = performance.now()
    // Capture creation synchronously: under CPU throttling an entire short
    // animation can finish before the next requestAnimationFrame callback.
    const animate = video.animate
    video.animate = (...args) => {
      const animation = animate.apply(video, args)
      const keyframes = animation.effect.getKeyframes()
      if (keyframes.some(frame => frame.scale != null)) animationKeyframes = keyframes
      return animation
    }
    const animateActionDock = actionDock.animate
    actionDock.animate = (...args) => {
      const animation = animateActionDock.apply(actionDock, args)
      actionDockKeyframes = animation.effect.getKeyframes()
      return animation
    }
    try {
      component.proxy.$refs.player.setDockedPanel('metadata', open)
      await new Promise(resolve => {
        const sample = now => {
          widths.push(video.clientWidth)
          controlWidths.push(controls.clientWidth)
          actionDockEnds.push(actionDockEnd())
          const bounds = video.getBoundingClientRect()
          const animation = video.getAnimations().find(animation => animation.effect.getKeyframes().some(frame => frame.scale != null))
          if (animation) animationKeyframes = animation.effect.getKeyframes()
          fittedWidths.push(video.videoWidth * Math.min(
            bounds.width / video.videoWidth, bounds.height / video.videoHeight
          ))
          frames.push(now - start)
          // Closing commits its layout two frames late, so on a loaded machine
          // the dock can still be settling after the sampling window.
          const settled = player.classList.contains('fullscreenDockLayoutOpen') === open
          if (now - start < 450 || !settled) requestAnimationFrame(sample)
          else resolve()
        }
        requestAnimationFrame(sample)
      })
      await Promise.all([video, actionDock].flatMap(element => element.getAnimations())
        .map(animation => animation.finished.catch(() => {})))
      return {
        widths: [...new Set(widths)],
        controlWidths: [...new Set(controlWidths)],
        actionDockEnds: [...new Set(actionDockEnds)],
        fittedWidths,
        frames,
        animationKeyframes,
        actionDockKeyframes,
      }
    } finally {
      video.animate = animate
      actionDock.animate = animateActionDock
    }
  }, open)
}
