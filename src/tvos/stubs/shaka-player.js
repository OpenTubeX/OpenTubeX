// Stands in for Shaka Player, which the shared player helpers import and some
// extend while they load. The tvOS app plays through AVPlayer.
/** @returns {any} */
function createStub() {
  // A class, so modules can extend it, whose properties are stubs too.
  const stub = class {}
  return new Proxy(stub, {
    get(target, property) {
      if (property === 'prototype') return target.prototype
      if (typeof property === 'symbol' || property === 'then') return undefined
      if (!(property in target)) target[property] = createStub()
      return target[property]
    },
    apply() {
      return undefined
    },
  })
}

const shaka = createStub()
export default shaka
