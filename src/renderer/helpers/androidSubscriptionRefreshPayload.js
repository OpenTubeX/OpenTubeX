/**
 * Reads the payload of a pending closed-app refresh result from its file,
 * which the WebView serves locally. Android leaves it out of the result it
 * passes over the bridge, where a large response takes hundreds of milliseconds.
 * @param {string} url the file's local URL
 * @param {string} id the result's ID
 * @returns {Promise<object | null>} null when a newer result of the same feed
 *  replaced the file meanwhile, which the import reaches next
 */
export async function readAndroidSubscriptionRefreshPayload(url, id) {
  const response = await fetch(url)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Unable to read the pending subscription refresh result: HTTP ${response.status}`)
  const result = await response.json()
  return result?.id === id ? result.payload : null
}
