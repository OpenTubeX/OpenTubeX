import thumbnailPlaceholder from '../assets/img/thumbnail_placeholder.svg'
import imageSkeleton from '../assets/img/image_skeleton.svg'
import { observeFirstVisible } from './firstVisible.js'

/** @type {WeakMap<Element, Set<() => void>>} */
const elementCleanups = new WeakMap()

/**
 * Cancels pending placeholder deadlines and visibility observers attached to
 * images inside `element` (for example before replacing HTML or on unmount).
 * @param {Element} element
 */
export function cleanupHtmlImagePlaceholders(element) {
  const cleanups = elementCleanups.get(element)
  if (!cleanups) return
  elementCleanups.delete(element)
  for (const cleanup of cleanups) cleanup()
}

// Sanitized HTML cannot mount Vue components, so keep its images hidden until
// decoded and reserve their original slot with the shared loading skeleton.
export function addHtmlImagePlaceholders(element) {
  cleanupHtmlImagePlaceholders(element)
  const pendingImages = []
  for (const image of element.querySelectorAll('img')) {
    // Cached images are already decoded; skip placeholder DOM and style reads.
    if (image.complete && image.naturalWidth > 0) continue
    pendingImages.push(image)
  }
  if (pendingImages.length === 0) return

  // Read computed styles for every image before mutating styles or inserting
  // placeholders, preventing N forced synchronous layouts per comment/message.
  const measuredStyles = pendingImages.map(image => {
    const imageStyle = getComputedStyle(image)
    return {
      display: imageStyle.display === 'inline' ? 'inline-block' : imageStyle.display,
      verticalAlign: imageStyle.verticalAlign,
    }
  })

  /** @type {Set<() => void> | null} */
  let cleanups = null
  for (let index = 0; index < pendingImages.length; index++) {
    const image = pendingImages[index]
    const measured = measuredStyles[index]
    const placeholder = document.createElement('span')
    const sizingImage = image.cloneNode()
    for (const attribute of ['srcset', 'sizes', 'id', 'title']) sizingImage.removeAttribute(attribute)
    sizingImage.src = imageSkeleton
    sizingImage.alt = ''
    // The wrapper owns the original image's outer box; applying these styles
    // to both elements would duplicate margins, padding and positioning.
    placeholder.style.cssText = image.style.cssText
    // Presentation attributes must remain overridable by stylesheet sizing.
    for (const dimension of ['width', 'height']) {
      const value = image.getAttribute(dimension)
      if (value !== null) {
        placeholder.style.setProperty(`--html-image-${dimension}`, value.trim().endsWith('%') ? value : `${Number.parseInt(value, 10)}px`)
      }
    }
    placeholder.style.display = measured.display
    placeholder.style.verticalAlign = measured.verticalAlign
    sizingImage.removeAttribute('style')
    sizingImage.style.objectFit = image.style.objectFit
    sizingImage.style.objectPosition = image.style.objectPosition
    placeholder.append(sizingImage)
    placeholder.setAttribute('aria-hidden', 'true')
    placeholder.classList.add('htmlImagePlaceholder', 'ft-shimmer')
    // A <picture>'s sources can override even an img without its own srcset.
    const anchor = image.parentElement.tagName === 'PICTURE' ? image.parentElement : image
    const originalStyle = image.getAttribute('style')
    image.style.position = 'absolute'
    image.style.visibility = 'hidden'
    image.style.pointerEvents = 'none'
    anchor.after(placeholder)

    // A stalled response must not leave a permanent animated loading indication.
    const showFallback = () => {
      sizingImage.src = thumbnailPlaceholder
      placeholder.classList.remove('ft-shimmer')
    }
    let skeletonTimeout
    let stopObservingVisibility
    const clearLoadingDeadline = () => {
      clearTimeout(skeletonTimeout)
      skeletonTimeout = undefined
      stopObservingVisibility?.()
      stopObservingVisibility = undefined
      cleanups?.delete(clearLoadingDeadline)
    }
    const registerCleanup = () => {
      if (cleanups === null) {
        cleanups = new Set()
        elementCleanups.set(element, cleanups)
      }
      cleanups.add(clearLoadingDeadline)
    }

    image.addEventListener('load', () => {
      if (!image.naturalWidth) return
      clearLoadingDeadline()
      if (originalStyle === null) image.removeAttribute('style')
      else image.setAttribute('style', originalStyle)
      placeholder.remove()
    })
    image.addEventListener('error', () => {
      clearLoadingDeadline()
      if (image.alt) {
        placeholder.replaceWith(document.createTextNode(image.alt))
        image.remove()
        return
      }
      showFallback()
      image.style.position = 'absolute'
      image.style.visibility = 'hidden'
      image.style.pointerEvents = 'none'
      if (!placeholder.isConnected) anchor.after(placeholder)
    })
    // Images may have loaded or failed before the helper attached its listeners.
    // Missing sources are also complete and should keep a permanent fallback.
    if (image.complete) {
      image.dispatchEvent(new Event(image.naturalWidth ? 'load' : 'error'))
    } else if (image.loading === 'lazy') {
      // Offscreen lazy images may not have started their request yet. Share
      // one observer so busy chats with many emojis don't spawn one per image.
      registerCleanup()
      stopObservingVisibility = observeFirstVisible(image, () => {
        stopObservingVisibility = undefined
        skeletonTimeout = setTimeout(showFallback, 10_000)
      })
    } else {
      registerCleanup()
      skeletonTimeout = setTimeout(showFallback, 10_000)
    }
  }
}
