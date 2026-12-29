/**
 * Plays without an unhandled rejection when a pause or a new source
 * interrupts the request, such as when pressing play and pause quickly.
 * @param {HTMLMediaElement | null | undefined} element
 */
export function playMedia(element) {
  element?.play().catch(error => {
    if (error?.name !== 'AbortError') console.warn('Could not play the video', error)
  })
}
