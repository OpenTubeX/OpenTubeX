// @ts-check

// Only names that nothing but tracking uses. Affiliate and referral parameters,
// such as `tag` or `ref`, stay, as creators' income and discounts depend on them.
const TRACKING_PARAMETER = /^(?:utm_\w+|fbclid|gclid|gbraid|wbraid|dclid|msclkid|twclid|ttclid|igsh|igshid|mc_eid)$/i

/**
 * Removes tracking parameters from a link. Works on the text, as `URLSearchParams`
 * would encode the remaining parameters differently, which breaks some sites.
 * @param {string} url
 */
export function removeTrackingParameters(url) {
  return url.replace(/^([^?#]*)\?([^#]*)/, (match, base, query) => {
    const parameters = query.split('&')
    const kept = parameters.filter((/** @type {string} */ parameter) => {
      const [name = ''] = new URLSearchParams(parameter).keys()
      return !TRACKING_PARAMETER.test(name)
    })
    if (kept.length === parameters.length) return match
    return kept.length > 0 ? `${base}?${kept.join('&')}` : base
  })
}
