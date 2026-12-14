import { overrideShakaMethods } from './overrideShakaMethods.js'

/**
 * Replaces Shaka's fullscreen toggle with one that prepares entering
 * fullscreen first. While an entry is pending, toggling again returns it
 * instead of starting another. Leaving fullscreen stays Shaka's own.
 * @param {{ toggleFullScreen: () => Promise<void>, isFullScreenEnabled: () => boolean }} controls
 * @param {{
 *   isActive?: () => boolean,
 *   before: () => Promise<unknown>,
 *   after: (disposed: boolean) => void,
 * }} options `before` runs ahead of the entry, which only follows when it
 *   resolves to a truthy value. `after` runs once the entry settled, also when it failed or the
 *   binding was disposed meanwhile.
 * @returns {() => void} restores Shaka's toggle
 */
export function bindGuardedFullscreenToggle(controls, { isActive = () => true, before, after }) {
  const toggle = controls.toggleFullScreen.bind(controls)
  let pending = null
  let disposed = false
  const restore = overrideShakaMethods(controls, {
    toggleFullScreen: () => {
      if (pending) return pending
      if (disposed || !isActive()) return Promise.resolve()
      if (controls.isFullScreenEnabled()) return toggle()
      pending = (async () => {
        try {
          if (await before() && !disposed && isActive()) await toggle()
        } finally {
          try {
            after(disposed)
          } finally {
            // A failing `after` must not keep every later entry pending
            pending = null
          }
        }
      })()
      return pending
    },
  })
  return () => {
    disposed = true
    restore()
  }
}
