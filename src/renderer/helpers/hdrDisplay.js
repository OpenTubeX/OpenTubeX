import { ref } from 'vue'

/**
 * Whether surfaces over the video must not blur it. Chromium on Windows shows a
 * video as a hardware overlay only while no backdrop filter touches it, and on
 * HDR displays the overlay's black levels differ from the ones it draws itself.
 * A blur that comes and goes, as with the player controls, would make them jump.
 */
export const videoBlurDisabled = ref(false)

if (/windows nt/i.test(navigator.userAgent)) {
  const hdrDisplay = window.matchMedia('(dynamic-range: high)')
  const update = () => { videoBlurDisabled.value = hdrDisplay.matches }
  // Also changes when the window moves to another display
  hdrDisplay.addEventListener('change', update)
  update()
}
