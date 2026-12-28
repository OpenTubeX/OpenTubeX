// Shows the web app enlarged. At the TV's 1920 × 1080 its text is too small to
// read from a sofa, and webOS stretches the finished picture of its own
// 1280 × 720 mode, which blurs it. Zooming the frame lays the app out at that
// size and still draws every pixel of the screen.
import { callService } from './serviceBus.js'

const LAYOUT_WIDTH = 1280

const frame = document.querySelector('iframe')

function fit() {
  const zoom = innerWidth / LAYOUT_WIDTH
  frame.style.zoom = String(zoom)
  frame.style.width = `${LAYOUT_WIDTH}px`
  frame.style.height = `${innerHeight / zoom}px`
}
fit()
addEventListener('resize', fit)

// The remote's keys only reach the page that has the focus.
const focusApp = () => frame.contentWindow.focus()
frame.addEventListener('load', focusApp)
addEventListener('focus', focusApp)
document.addEventListener('visibilitychange', () => { if (!document.hidden) focusApp() })

frame.src = './'

// The service runs for as long as a page holds this subscription.
window.keepAliveCall = callService('keepAlive', { subscribe: true }, () => {})
