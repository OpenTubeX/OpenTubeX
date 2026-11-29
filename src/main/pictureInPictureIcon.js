// @ts-check

/**
 * Gives Chromium's Picture-in-Picture window the app icon, which Electron has
 * no API for. Chromium gives the window the executable's icon on Windows and
 * none on X11.
 *
 * @template Handle
 * @param {{
 *   findWindow: () => Handle | null | Promise<Handle | null>,
 *   setIcon: (handle: Handle) => unknown
 * }} native
 */
export function createPictureInPictureIcon({ findWindow, setIcon }) {
  /** @type {Map<object, Handle>} */
  const visible = new Map()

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
      let handle
      try {
        handle = await findWindow()
      } catch (error) {
        console.error('Failed to find the Picture-in-Picture window', error)
        return
      }
      if (handle === null) return
      visible.set(owner, handle)
      await apply(handle)
    },
    /** @param {object} owner */
    hidden: owner => {
      visible.delete(owner)
    },
    /** Applies a newly selected icon to the windows that show. */
    refresh: async () => {
      for (const handle of new Set(visible.values())) await apply(handle)
    }
  }
}
