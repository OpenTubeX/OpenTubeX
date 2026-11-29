// @ts-check

const FIND_ATTEMPTS = 10
const FIND_INTERVAL = 100

/**
 * Gives Chromium's Picture-in-Picture window the app icon, which Electron has
 * no API for. Chromium gives the window the executable's icon on Windows and
 * none on X11.
 *
 * @template Handle
 * @param {{
 *   findWindow: () => Handle | null | Promise<Handle | null>,
 *   setIcon: (handle: Handle) => unknown,
 *   wait?: (ms: number) => Promise<void>
 * }} native
 */
export function createPictureInPictureIcon({ findWindow, setIcon, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  /** @type {Map<object, Handle>} */
  const visible = new Map()
  /** @type {Map<object, symbol>} the latest showing of each owner's window */
  const showings = new Map()

  /** @param {Handle} handle */
  const apply = async handle => {
    try {
      await setIcon(handle)
    } catch (error) {
      console.error('Failed to set the Picture-in-Picture window icon', error)
    }
  }

  return {
    /** @param {object} owner the web contents that opened the window */
    shown: async owner => {
      const showing = Symbol('showing')
      showings.set(owner, showing)
      for (let attempt = 0; attempt < FIND_ATTEMPTS; attempt++) {
        // On X11, the window manager lists the window only once it handled
        // the window's mapping, which can come after the page hears about it.
        if (attempt > 0) await wait(FIND_INTERVAL)
        if (showings.get(owner) !== showing) return
        let handle
        try {
          handle = await findWindow()
        } catch (error) {
          console.error('Failed to find the Picture-in-Picture window', error)
          return
        }
        if (showings.get(owner) !== showing) return
        if (handle === null) continue
        visible.set(owner, handle)
        await apply(handle)
        return
      }
    },
    /** @param {object} owner */
    hidden: owner => {
      showings.delete(owner)
      visible.delete(owner)
    },
    /** Applies a newly selected icon to the windows that show. */
    refresh: async () => {
      for (const handle of new Set(visible.values())) await apply(handle)
    }
  }
}
