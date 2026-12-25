import { test } from '../../helpers/app.mjs'
import { verifyCustomThemeSync } from '../../helpers/sync-custom-themes.mjs'

test('custom themes sync with a server', async ({ page }) => {
  await verifyCustomThemeSync(page)
})
