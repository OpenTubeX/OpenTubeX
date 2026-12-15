const HIDDEN_CLASS = 'app-scrollbar-idle'
const AUTO_HIDE_DELAY = 1300

/**
 * Shows scrollbars while the pointer moves or the content scrolls, and hides
 * them once both rest. Only visibility transitions touch the DOM, so scroll
 * frames never rewrite the bars' classes.
 *
 * @param {object} elements
 * @param {HTMLElement} elements.host element whose pointer movement shows the bars
 * @param {EventTarget} elements.scrollEventElement target of the scroll events
 * @param {HTMLElement[]} elements.scrollbars
 * @returns {() => void} removes listeners and the pending hide timer
 */
export function addScrollbarAutoHide({ host, scrollEventElement, scrollbars }) {
  const document = host.ownerDocument
  let hidden = false
  let hideTimer
  let activePointer = null
  let documentListenersAttached = false

  const setHidden = (value) => {
    if (hidden === value) return
    hidden = value
    for (const scrollbar of scrollbars) scrollbar.classList.toggle(HIDDEN_CLASS, value)
  }
  const detachDocumentListeners = () => {
    if (!documentListenersAttached) return
    documentListenersAttached = false
    document.removeEventListener('pointerup', onPointerEnd, { capture: true })
    document.removeEventListener('pointercancel', onPointerEnd, { capture: true })
  }
  const attachDocumentListeners = () => {
    if (documentListenersAttached) return
    documentListenersAttached = true
    // Capture also sees the page drag handler's stopped pointerup/pointercancel.
    document.addEventListener('pointerup', onPointerEnd, { passive: true, capture: true })
    document.addEventListener('pointercancel', onPointerEnd, { passive: true, capture: true })
  }
  const show = () => {
    setHidden(false)
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => {
      if (activePointer === null) setHidden(true)
    }, AUTO_HIDE_DELAY)
  }
  const onPointerMove = (event) => {
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') show()
  }
  const onPointerDown = (event) => {
    if (event.button !== 0 || !event.isPrimary) return
    activePointer = event.pointerId
    attachDocumentListeners()
    show()
  }
  const onPointerEnd = (event) => {
    if (event.pointerId !== activePointer) return
    activePointer = null
    detachDocumentListeners()
    show()
  }

  setHidden(true)
  host.addEventListener('pointermove', onPointerMove, { passive: true })
  scrollEventElement.addEventListener('scroll', show, { passive: true })
  for (const scrollbar of scrollbars) {
    scrollbar.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true })
    scrollbar.addEventListener('pointerleave', onPointerMove, { passive: true })
    scrollbar.addEventListener('lostpointercapture', onPointerEnd, { passive: true })
  }

  return () => {
    clearTimeout(hideTimer)
    detachDocumentListeners()
    host.removeEventListener('pointermove', onPointerMove)
    scrollEventElement.removeEventListener('scroll', show)
    for (const scrollbar of scrollbars) {
      scrollbar.removeEventListener('pointerdown', onPointerDown, { capture: true })
      scrollbar.removeEventListener('pointerleave', onPointerMove)
      scrollbar.removeEventListener('lostpointercapture', onPointerEnd)
    }
  }
}
