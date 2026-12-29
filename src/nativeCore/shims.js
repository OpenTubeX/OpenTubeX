// @ts-check
// The core's page is never drawn, so Chromium gives it no frames. Shared code
// that waits for one continues after a short timer instead.
const idleDeadline = Object.freeze({ didTimeout: false, timeRemaining: () => 50 })

window.requestAnimationFrame = callback => window.setTimeout(() => callback(performance.now()), 16)
window.cancelAnimationFrame = id => window.clearTimeout(id)
window.requestIdleCallback = callback => window.setTimeout(() => callback(idleDeadline), 1)
window.cancelIdleCallback = id => window.clearTimeout(id)

// Android measures "1.2 ألف" as one word when a no-break space joins it, gets a
// width that is too large, and then cuts off its last letters. A plain space
// makes it measure both parts on their own.
const numberFormat = /** @type {PropertyDescriptor & { get: () => (value: number | bigint) => string }} */ (Object.getOwnPropertyDescriptor(Intl.NumberFormat.prototype, 'format'))
const JOINED_WORD = /(\p{Nd}[.,٫]\p{Nd}+)\u00A0(?=[\p{Script=Arabic}\p{Script=Hebrew}])/gu
Object.defineProperty(Intl.NumberFormat.prototype, 'format', {
  ...numberFormat,
  get() {
    const format = numberFormat.get.call(this)
    return (/** @type {number | bigint} */ value) => format(value).replaceAll(JOINED_WORD, '$1 ')
  },
})
