// @ts-check

/**
 * Reads an image of a saved chat. Its address only works in the core's page.
 * @param {string} url
 * @returns {Promise<string>} in Base64
 */
export async function readChatImage(url) {
  if (!url.startsWith('blob:')) throw new Error('Not an image of a saved chat')
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
  let binary = ''
  // The arguments of a call have a limit
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  return btoa(binary)
}
