import { onBeforeUnmount, ref, watch } from 'vue'

import { getAndroidAmazonWebView } from '../../../helpers/androidUi'

/**
 * Keeps the page scrolled to its top while the video covers the screen on
 * Amazon's WebView (Fire TV and Fire tablets).
 *
 * That WebView places its video layer at the page's scroll offset but ends
 * it at the WebView's unscrolled bottom edge, so a page scrolled down behind
 * the video squeezes the picture into the top of the screen above a black
 * band as tall as the scroll offset.
 *
 * Android has full window only in the TV layout, which leaves it by leaving
 * the page, and fullscreen already scrolls the page to its top, so there is
 * no scroll position to restore afterwards.
 * @param {import('vue').Ref<boolean>} coversScreen Whether the presented player is fullscreen or full window
 */
export function useAmazonWebViewScrollHold(coversScreen) {
  const amazonWebView = ref(false)
  if (process.env.IS_ANDROID) {
    getAndroidAmazonWebView().then((amazon) => { amazonWebView.value = amazon })
  }

  function holdAtTop() {
    if (window.scrollY !== 0) window.scrollTo({ top: 0, behavior: 'instant' })
  }

  watch(() => amazonWebView.value && coversScreen.value, (hold) => {
    if (hold) {
      holdAtTop()
      window.addEventListener('scroll', holdAtTop, { passive: true })
    } else {
      window.removeEventListener('scroll', holdAtTop)
    }
  }, { flush: 'post' })

  onBeforeUnmount(() => window.removeEventListener('scroll', holdAtTop))
}
