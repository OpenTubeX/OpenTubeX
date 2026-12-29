/**
 * Serves a catalog of Mozilla's on-device translation files with an English to
 * German model, and records the catalog requests and file downloads, which
 * fail as the files don't exist.
 * @param {import('@playwright/test').Page} page
 */
export async function mockTranslationModelCatalog(page) {
  const catalogRequests = []
  const downloads = []
  const file = fileType => ({
    name: `${fileType}.bin`,
    attachment: { location: `main-workspace/translations/${fileType}.zst`, hash: '0'.repeat(64), size: 1_000_000 },
    decompressedHash: '0'.repeat(64),
    decompressedSize: 2_000_000,
  })
  await page.route('https://firefox.settings.services.mozilla.com/**', (route) => {
    catalogRequests.push(route.request().url())
    const data = route.request().url().includes('/translations-wasm-v2/')
      ? [{ ...file('engine'), name: 'bergamot-translator', version: '4.0' }]
      : ['model', 'lex', 'vocab'].map(fileType => ({ ...file(fileType), sourceLanguage: 'en', targetLanguage: 'de', version: '3.0', fileType }))
    return route.fulfill({ json: { data } })
  })
  await page.route('https://firefox-settings-attachments.cdn.mozilla.net/**', (route) => {
    downloads.push(route.request().url())
    return route.fulfill({ status: 404 })
  })
  return { catalogRequests, downloads }
}
