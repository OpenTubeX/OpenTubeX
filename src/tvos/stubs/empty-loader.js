// Drops the stylesheets that shared modules import; the tvOS core has no DOM.
module.exports = function () {
  return 'export default {}'
}
