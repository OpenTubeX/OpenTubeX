/**
 * Marks how Shaka lays out the cues in each caption wrapper, which only its
 * inline styles tell, for `captions.css`. Matching inline styles in `:has()`
 * makes Chromium check every `:has()` on the page again whenever any inline
 * style changes, such as several times on every pointer move over the seek bar.
 *
 * - `ft-cue-structured`: the cues are flex containers (e.g. TTML)
 * - `ft-cue-inline`: the cues are inline, such as one span per word
 * - `ft-cue-own-background`: the cues paint their own backgrounds, such as the styled captions of
 *   YouTube (`youtubeTimedText.js`). Shaka gives the wrapper the background of its cue, unless the
 *   background is customized in the captions settings.
 * - `ft-cue-vertical`: the cue's text runs vertically
 *
 * Shaka styles a cue before adding it, so the marks are in place before the
 * captions render.
 *
 * @param {HTMLElement} videoContainer the element Shaka adds its caption container to
 * @returns {() => void} cleanup
 */
export function setupCaptionCueLayout(videoContainer) {
  /** @type {Element | null} */
  let textContainer = null
  const observer = new MutationObserver(update)

  function update() {
    // Shaka creates a new caption container for each video it loads
    const current = videoContainer.querySelector(':scope > .shaka-text-container')
    if (current !== textContainer) {
      textContainer = current
      observer.disconnect()
      observer.observe(videoContainer, { childList: true })
      if (textContainer) observer.observe(textContainer, { childList: true, subtree: true })
    }
    if (!textContainer) return
    for (const wrapper of textContainer.getElementsByClassName('shaka-text-wrapper')) {
      const displays = Array.from(wrapper.children, child => child instanceof HTMLElement ? child.style.display : '')
      wrapper.classList.toggle('ft-cue-structured', displays.includes('flex'))
      wrapper.classList.toggle('ft-cue-inline', displays.includes('inline'))
      wrapper.classList.toggle('ft-cue-own-background', wrapper instanceof HTMLElement && wrapper.style.backgroundColor !== '')
      const writingMode = wrapper.parentElement?.style.writingMode ?? ''
      wrapper.classList.toggle('ft-cue-vertical', writingMode !== '' && writingMode !== 'horizontal-tb')
    }
  }

  observer.observe(videoContainer, { childList: true })
  update()
  return () => observer.disconnect()
}
