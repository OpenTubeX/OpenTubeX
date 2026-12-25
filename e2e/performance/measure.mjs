/** Runs in the page. */
function sampleUntil(act, isDone, timeoutMs) {
  return new Promise((resolve, reject) => {
    const startedAt = performance.now()
    let previousFrame = startedAt
    let longestFrame = 0
    const sampleFrame = () => {
      // A frame's timestamp can predate the action that started within it.
      const timestamp = performance.now()
      longestFrame = Math.max(longestFrame, timestamp - previousFrame)
      previousFrame = timestamp
    }
    const waitForDone = () => {
      sampleFrame()
      if (!isDone()) return requestAnimationFrame(waitForDone)
      requestAnimationFrame(() => {
        sampleFrame()
        resolve({ elapsed: previousFrame - startedAt, longestFrame })
      })
    }
    setTimeout(() => reject(new Error(`Not rendered within ${timeoutMs} ms: ${isDone}`)), timeoutMs)
    if (typeof act === 'string') {
      [...document.querySelectorAll(act)].find(element => element.getClientRects().length > 0).click()
    } else {
      act()
    }
    requestAnimationFrame(waitForDone)
  })
}

/**
 * Acts on the page and samples its frames until it shows the result.
 * @param {import('@playwright/test').Page} page
 * @param {string | (() => void)} act selector of the element to click, or a function without outside variables
 * @param {() => unknown} isDone also without outside variables
 * @returns {Promise<{ elapsed: number, longestFrame: number }>}
 */
export function measureUntil(page, act, isDone) {
  return page.evaluate(`(${sampleUntil})(${typeof act === 'string' ? JSON.stringify(act) : act}, ${isDone}, 30_000)`)
}
