/**
 * @param {string} url
 * @param {string} instanceUrl
 */
export function isInvidiousInstanceUrl(url, instanceUrl) {
  const request = URL.parse(url)
  const instance = URL.parse(instanceUrl)
  if (!request || !instance || request.origin !== instance.origin) return false

  const instancePath = instance.pathname.replace(/\/+$/, '')
  return instancePath === '' ||
    request.pathname === instancePath ||
    request.pathname.startsWith(`${instancePath}/`)
}
