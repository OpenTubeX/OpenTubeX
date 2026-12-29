/**
 * @typedef {'left' | 'right' | 'none'} AndroidBackEdge
 * @typedef {{ begin: (event?: { edge?: AndroidBackEdge }) => boolean,
 *   update: (progress: number, drag: number) => void,
 *   finish: (commit: boolean) => Promise<void>, cancel: () => void }} AndroidBackPreview
 * @typedef {(options: { back: () => Promise<void>, isAvailable: () => boolean }) => AndroidBackPreview} AndroidBackPageFactory
 */

/** Finish from the held position; reversing at zero would replay from the end.
 * @param {Animation} animation
 * @param {boolean} commit
 */
export async function settleAndroidBackAnimation(animation, commit) {
  if (!commit && animation.currentTime === 0) return
  if (commit) animation.play()
  else animation.reverse()
  await animation.finished.catch(() => {})
}

/**
 * @template K, V
 * @param {{ get: (key: K) => V | undefined, set: (key: K, value: V) => unknown, delete: (key: K) => boolean }} entries
 */
function createRegistry(entries) {
  return {
    /** @param {K} key @param {V} value */
    register(key, value) {
      entries.set(key, value)
      return () => {
        if (entries.get(key) === value) entries.delete(key)
      }
    },
    /** @param {K} key */
    get: key => entries.get(key) ?? null
  }
}

export const { register: registerAndroidBackSheet, get: getAndroidBackSheet } =
  createRegistry(/** @type {WeakMap<HTMLElement, AndroidBackPreview>} */ (new WeakMap()))

export const { register: registerAndroidBackPlayer, get: getAndroidBackPlayer } =
  createRegistry(/** @type {Map<string, AndroidBackPreview>} by tab ID */ (new Map()))

export const { register: registerAndroidBackPage, get: getAndroidBackPage } =
  createRegistry(/** @type {Map<string, AndroidBackPageFactory>} by tab ID */ (new Map()))

/** Previews Back inside a dialog, from one of its views to the one it returns to. */
export const { register: registerAndroidBackView, get: getAndroidBackView } =
  createRegistry(/** @type {WeakMap<Element, AndroidBackPageFactory>} by dialog */ (new WeakMap()))

/**
 * Use the first preview that can begin; the rest keep their ordinary Back.
 * @param {(AndroidBackPreview | null | undefined)[]} previews
 * @returns {AndroidBackPreview}
 */
export function combineAndroidBackPreviews(previews) {
  /** @type {AndroidBackPreview | null} */
  let active = null
  return {
    begin(event) {
      active = previews.find(preview => preview?.begin(event)) ?? null
      return active !== null
    },
    update(progress, drag) { active?.update(progress, drag) },
    async finish(commit) { await active?.finish(commit) },
    cancel() { active?.cancel() },
  }
}

/**
 * Keep the selected action for the whole gesture. Cancel never invokes Back;
 * button navigation (a commit without a start) uses the normal handler.
 * @param {{ getPreview: () => AndroidBackPreview | null, back: () => Promise<void> }} options
 */
export function createAndroidBackGestureHandler({ getPreview, back }) {
  let preview = null
  let finishing = false
  let disposed = false
  let pendingCommits = 0
  return {
    async handle({ phase, progress = 0, edge = 'none', drag = progress }) {
      if (disposed) return
      if (finishing) {
        // A later press must act on the layer/history after the current action.
        if (phase === 'commit') pendingCommits++
        return
      }
      if (phase === 'start') {
        preview?.cancel()
        const candidate = getPreview()
        preview = candidate?.begin({ edge }) ? candidate : null
      } else if (phase === 'progress') {
        // Progress eases out. Drag is how far the finger moved across the page.
        preview?.update(Math.max(0, Math.min(1, progress)), Math.max(0, Math.min(1, drag)))
      } else if (phase === 'commit' || phase === 'cancel') {
        finishing = true
        const current = preview
        try {
          if (current) await current.finish(phase === 'commit')
          else if (phase === 'commit') await back()
          while (pendingCommits > 0) {
            if (disposed) break
            pendingCommits--
            await back()
          }
        } finally {
          if (preview === current) preview = null
          finishing = false
          pendingCommits = 0
        }
      }
    },
    dispose() {
      disposed = true
      preview?.cancel()
      preview = null
    }
  }
}
