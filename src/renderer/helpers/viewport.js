// Reading the window's size lays out the page if a script has changed it since
// the last layout, such as while a page mounts or in an earlier resize
// observer, and Android WebView lays it out for innerWidth and innerHeight
// regardless. Keep what the last resize event reported instead.
let width = 0
let height = 0
if (typeof window !== 'undefined') {
  const readSize = () => {
    width = window.innerWidth
    height = window.innerHeight
  }
  readSize()
  window.addEventListener('resize', readSize)
}

/** The window's innerWidth as of its last resize. */
export function getViewportWidth() {
  return width
}

/** The window's innerHeight as of its last resize. */
export function getViewportHeight() {
  return height
}
