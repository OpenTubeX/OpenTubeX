import { setUpComponent } from './mount-component.mjs'

/**
 * Sets up a video card for its functions and computed properties, which use
 * what `stand` replaces, including the card's own state.
 * @param {Record<string, any>} [stand]
 * @param {Record<string, any>} [props]
 */
export function setUpListVideo(stand, props) {
  return setUpComponent('src/renderer/components/FtListVideo/FtListVideo.vue', { props: { data: {}, ...props }, stand })
}
