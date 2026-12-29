import { observeIosBoldText } from './androidUi'

// WebKit ignores iOS's Bold Text setting, so the page adds to its font weights
// itself (see postcssFontWeight.js) as Android's boot.js does.
if (process.env.IS_IOS) {
  observeIosBoldText((enabled) => {
    if (enabled) {
      document.documentElement.style.setProperty('--font-weight-adjustment', '300')
    } else {
      document.documentElement.style.removeProperty('--font-weight-adjustment')
    }
  }).catch(error => {
    console.error('Failed to observe Bold Text:', error)
  })
}
