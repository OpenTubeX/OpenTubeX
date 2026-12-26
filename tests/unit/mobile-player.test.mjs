import assert from 'node:assert/strict'
import test from 'node:test'

import { isMobileUserAgent } from '../../src/renderer/helpers/mobilePlayer.js'

const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
const APPLE = 'Apple Computer, Inc.'

// The mobile player has no volume controls, so a computer must never get it.
test('only phones and tablets get the mobile player in a browser', () => {
  const mobile = {
    'Chrome on Android': { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' },
    'Firefox on Android': { userAgent: 'Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0' },
    iPhone: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1', vendor: APPLE },
    'iPad, which reports a Mac': { userAgent: MAC_SAFARI, vendor: APPLE, maxTouchPoints: 5 },
  }
  const desktop = {
    Mac: { userAgent: MAC_SAFARI, vendor: APPLE, maxTouchPoints: 0 },
    'Windows laptop with a touch screen': { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', vendor: 'Google Inc.', maxTouchPoints: 10, userAgentData: { mobile: false } },
    'desktop site requested on Android': { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', vendor: 'Google Inc.', maxTouchPoints: 5, userAgentData: { mobile: false } },
    'Android TV': { userAgent: 'Mozilla/5.0 (Linux; Android 14; Android TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' },
    'no user agent': undefined,
  }
  for (const [name, navigator] of Object.entries(mobile)) assert.equal(isMobileUserAgent(navigator), true, name)
  for (const [name, navigator] of Object.entries(desktop)) assert.equal(isMobileUserAgent(navigator ?? {}), false, name)
})
