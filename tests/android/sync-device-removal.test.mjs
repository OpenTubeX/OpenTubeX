import { test } from 'node:test'
import { verifySyncDeviceReconnection } from '../../e2e/helpers/sync-device-reconnection.mjs'
import { verifySyncDeviceRemoval } from '../../e2e/helpers/sync-device-removal.mjs'
import { blockAppNetwork, connectAndroidApp, reloadAndroidApp } from '../helpers/android-webview.mjs'

// sync-device-removal.spec.mjs runs these and the other cases in Electron.
for (const [title, verify, options] of [
  ['device removal cleans up synced tabs and orphaned sets can be deleted', verifySyncDeviceRemoval, { otherLogin: false }],
  ['device removal disconnects after preserving a reconnected login during current revocation', verifySyncDeviceRemoval, { current: true, reconnectDuringCleanup: true }],
  ['revoked phone reconnects with its persisted device ID after a failed upload', verifySyncDeviceReconnection, { conflict: false }],
  ['pending revocation blocks sync while preserving local tabs', verifySyncDeviceReconnection, { pendingRevocation: true }],
]) {
  test(`Android ${title}`, {
    skip: !process.env.ANDROID_CDP_URL,
  }, async () => {
    const { browser, page } = await connectAndroidApp()
    try {
      await reloadAndroidApp(page)
      // The restored tabs must not reach YouTube; the fixture serves sync.
      await blockAppNetwork(page)
      await verify(page, { phone: true, ...options })
    } finally {
      await page.evaluate(() => window.__androidTestNetwork?.restore()).catch(() => {})
      await browser.close()
    }
  })
}
