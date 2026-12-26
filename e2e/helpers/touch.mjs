import { expect } from '@playwright/test'

/**
 * Sends a touch event at a point, or without one to end the touch.
 * @param {import('@playwright/test').CDPSession} session
 * @param {'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel'} type
 * @param {{ x: number, y: number }} [point]
 */
export const sendTouch = (session, type, point) =>
  session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] })

/**
 * Starts a touch and moves it down by each distance from its start, without ending it.
 * @param {import('@playwright/test').CDPSession} session
 * @param {{ x: number, y: number }} start
 * @param {number[]} distances
 * @param {() => Promise<void>} [afterMove] a pause after each move, which decides whether the release is a fling
 */
export async function dragTouch(session, start, distances, afterMove) {
  await sendTouch(session, 'touchStart', start)
  for (const distance of distances) {
    await sendTouch(session, 'touchMove', { ...start, y: start.y + distance })
    await afterMove?.()
  }
}

/**
 * Drags from the top of an element, without ending the touch.
 * @param {import('@playwright/test').CDPSession} session
 * @param {import('@playwright/test').Locator} target
 * @param {number} distance
 */
export async function dragElement(session, target, distance) {
  await expect(target).toBeVisible()
  const bounds = await target.boundingBox()
  await dragTouch(session, { x: bounds.x + bounds.width / 2, y: bounds.y + Math.min(20, bounds.height / 2) },
    [1, 2, 3, 4, 5].map(step => distance * step / 5))
}
