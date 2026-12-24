/**
 * Applies the projection that a VR video's own initialization segment describes.
 * @param {import('./playerContext').PlayerContext} options
 */
export function useVrLayout({ getUi }) {
  let vrLayoutGeneration = 0
  /** @type {string | null} */
  let vrLayoutKey = null

  /**
   * Hands the stereo mode and the mesh of a VR180 stream's initialization
   * segment to Shaka. YouTube's side-by-side streams map the view with a mesh
   * instead of a half-equirectangular projection, and its WEB streams hold a
   * single view.
   * @param {ReturnType<typeof import('../../../helpers/player/vrLayout').readVrLayout>} pendingLayout
   */
  async function applyVrLayout(pendingLayout) {
    if (pendingLayout === null) return
    const generation = vrLayoutGeneration
    try {
      const layout = await pendingLayout
      if (generation !== vrLayoutGeneration || layout.key === vrLayoutKey) return
      vrLayoutKey = layout.key
      getUi()?.getControls()?.ftSetVrLayout(layout)
    } catch (error) {
      console.error('Failed to read the layout of the VR video', error)
    }
  }

  function resetVrLayout() {
    vrLayoutGeneration++
    if (vrLayoutKey === null) return
    vrLayoutKey = null
    getUi()?.getControls()?.ftSetVrLayout(null)
  }

  return { applyVrLayout, resetVrLayout }
}

/** @typedef {ReturnType<typeof useVrLayout>} VrLayout */
