import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import { compileStyle } from 'vue/compiler-sfc'
import { readScopedStyles } from '../helpers/component-styles.mjs'
import { connectAndroidApp } from '../helpers/android-webview.mjs'

let browser
let host
let styles
let layoutSource
before(async () => {
  if (!process.env.ANDROID_CDP_URL) return
  ;({ browser, page: host } = await connectAndroidApp())
  const css = await readScopedStyles(new URL('../../src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', import.meta.url))
  const shakaCss = await readFile(new URL('../../node_modules/shaka-player/dist/controls.css', import.meta.url), 'utf8')
  styles = shakaCss + compileStyle({ source: css, filename: 'player.css', id: 'data-v-controls-test', scoped: true }).code
  const source = await readFile(new URL('../../src/renderer/components/FtShakaVideoPlayer/opentubex/useAdaptiveControlPanelLayout.js', import.meta.url), 'utf8')
  // From the compact modes through updateRightControlGlass, ending before the
  // comment of the next function.
  const start = source.indexOf('  const controlPanelCompactClasses = [')
  const end = source.lastIndexOf('  /**', source.indexOf('  function scheduleControlPanelLayout('))
  assert.ok(start >= 0 && end > start, 'the layout functions must be found in their source')
  const constants = source.match(/^const MIN_\w+ = \d+$/gm)
  assert.ok(constants, 'the size limits must be found in the source')
  layoutSource = `${constants.join('\n')}\n${source.slice(start, end)}`
})
after(async () => { await browser?.close() })

for (const [classic, scale] of [[false, 1.25], [true, 1]]) {
  test(`portrait controls move PiP and captions into settings and restore them when widened (${classic ? 'classic' : 'glass'}, scale ${scale})`, { skip: !process.env.ANDROID_CDP_URL }, async () => {
    const handle = await host.evaluateHandle(({ styles, classic, scale }) => {
      const frame = document.createElement('iframe')
      frame.style.cssText = 'position:fixed;inset:0;width:360px;height:240px;border:0;z-index:2147483647'
      frame.srcdoc = `<style>
        :root { --ui-roundness:1; --app-font-family:Arial; }
        body { margin:0; }
        ${styles}
      </style><body class="appMobilePlayer">
        <div class="ftVideoPlayer shaka-video-container ${classic ? 'classicPlayerControls' : ''}" shaka-controls="true" data-v-controls-test style="width:100%;height:240px;zoom:${scale}">
          <div class="shaka-controls-container" shown="true">
            <div class="shaka-bottom-controls">
              <div class="shaka-controls-button-panel">
                <div class="ft-time-display-group"><button class="shaka-current-time">1:18:15 / 1:55:22</button></div>
                <button class="ft-chapters-button"><span class="ft-chapters-icon">▣</span><span class="ft-chapters-current-title">Chapter title</span><span class="ft-chapters-chevron">⌄</span></button>
                <div class="shaka-spacer"></div>
                <span class="ft-right-control-glass" aria-hidden="true" hidden></span>
                <div class="ft-quick-playback-rate-bar"><button class="ft-quick-playback-rate-button">Normal</button></div>
                <button class="caption-toggle-button">CC</button>
                <button class="shaka-pip-button">PiP</button>
                <button class="shaka-overflow-menu-button">⚙</button>
                <button class="shaka-fullscreen-button">⛶</button>
              </div>
            </div>
            <div class="shaka-overflow-menu shaka-hidden"><button class="shaka-caption-button">Captions</button><button class="shaka-pip-button">Picture in Picture</button></div>
          </div>
        </div>
      </body>`
      document.body.append(frame)
      return frame
    }, { styles, classic, scale })
    try {
      const frame = await handle.asElement().contentFrame()
      await frame.locator('.shaka-controls-button-panel').waitFor()
      const layout = () => frame.evaluate(async layoutSource => {
        const panel = document.querySelector('.shaka-controls-button-panel')
        // Exercise the component's actual layout function in this frame. The
        // frame has no OverlayScrollbars, so the speed preset scroll clamp is a
        // no-op, and no import that turns on the mobile player.
        const updateRightControlGlass = new Function(`const clampOverlayScrollLeft = () => {}\nconst usesMobilePlayer = true\n${layoutSource}\nupdateControlPanelLayout(arguments[0])\nreturn updateRightControlGlass`)(panel)
        // Measure the layout users end up with. The chapter button animates
        // into its compact size where interpolate-size is supported (Chromium
        // 129 and later), and the right pill follows the buttons afterwards.
        await Promise.all(document.getAnimations().map(animation => animation.finished))
        updateRightControlGlass(panel)
        const visible = selector => getComputedStyle(panel.querySelector(selector)).display !== 'none'
        const rightGlass = panel.querySelector('.ft-right-control-glass')
        return {
          pip: visible('.shaka-pip-button'),
          captions: visible('.caption-toggle-button'),
          settings: visible('.shaka-overflow-menu-button'),
          fullscreen: visible('.shaka-fullscreen-button'),
          // The right pill is one glass layer over the visible buttons after the spacer.
          rightGlassStartOffset: rightGlass.getBoundingClientRect().left - panel.querySelector('.shaka-overflow-menu-button').getBoundingClientRect().left,
          rightGlassStartRadius: getComputedStyle(rightGlass).borderStartStartRadius,
          spacerWidth: panel.querySelector('.shaka-spacer').getBoundingClientRect().width,
          captionsMinWidth: Number.parseFloat(getComputedStyle(panel.querySelector('.caption-toggle-button')).minWidth),
          rateBarExcessWidth: (() => {
            const rateBar = panel.querySelector('.ft-quick-playback-rate-bar')
            const style = getComputedStyle(rateBar)
            // Client rects include the player's CSS zoom; computed lengths don't.
            const zoom = Number.parseFloat(getComputedStyle(rateBar.closest('.ftVideoPlayer')).zoom) || 1
            const rates = [...rateBar.children].filter(child => getComputedStyle(child).display !== 'none')
            const contentWidth = rates.reduce((width, child) => width + child.getBoundingClientRect().width, 0) +
              (Math.max(0, rates.length - 1) * Number.parseFloat(style.columnGap) +
                Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)) * zoom
            return rateBar.getBoundingClientRect().width - contentWidth
          })(),
          trailingSpace: panel.getBoundingClientRect().right - panel.querySelector('.shaka-fullscreen-button').getBoundingClientRect().right,
          classes: panel.className,
        }
      }, layoutSource)
      const portrait = await layout()
      assert.equal(portrait.pip, false, JSON.stringify(portrait))
      assert.equal(portrait.captions, false, JSON.stringify(portrait))
      assert.equal(portrait.settings, true)
      assert.equal(portrait.fullscreen, true)
      // Only the controls that do not fit move into settings: the space left
      // over is too narrow for the captions button that moved last.
      assert.ok(portrait.spacerWidth < portrait.captionsMinWidth, JSON.stringify(portrait))
      if (!classic) {
        assert.ok(Math.abs(portrait.rightGlassStartOffset) < 1, JSON.stringify(portrait))
        assert.notEqual(portrait.rightGlassStartRadius, '0px', JSON.stringify(portrait))
      }
      await frame.locator('.shaka-overflow-menu').evaluate(menu => menu.classList.remove('shaka-hidden'))
      assert.equal(await frame.locator('.shaka-overflow-menu > .shaka-caption-button').isVisible(), true)
      assert.equal(await frame.locator('.shaka-overflow-menu > .shaka-pip-button').isVisible(), true)
      await frame.locator('.shaka-overflow-menu').evaluate(menu => menu.classList.add('shaka-hidden'))
      await handle.evaluate(frame => { frame.style.width = '1600px' })
      const landscape = await layout()
      assert.equal(landscape.pip, true, JSON.stringify(landscape))
      assert.equal(landscape.captions, true, JSON.stringify(landscape))
      // Extra width goes to the spacer; the speed strip stays no wider than its presets.
      assert.ok(landscape.rateBarExcessWidth < 1, JSON.stringify(landscape))
      assert.ok(Math.abs(landscape.trailingSpace) < 1, JSON.stringify(landscape))
      const player = frame.locator('.ftVideoPlayer')
      await player.evaluate(element => element.classList.add('shortsPlayer'))
      const shorts = await frame.locator('.ft-quick-playback-rate-bar').evaluate(element => ({
        bar: element.getBoundingClientRect().width,
        panel: element.parentElement.getBoundingClientRect().width,
        grow: getComputedStyle(element).flexGrow,
      }))
      assert.equal(shorts.grow, '0', JSON.stringify(shorts))
      assert.ok(shorts.bar < shorts.panel / 2, JSON.stringify(shorts))
      await player.evaluate(element => element.classList.remove('shortsPlayer'))
      await handle.evaluate(frame => { frame.style.width = '360px' })
      const restored = await layout()
      assert.equal(restored.pip, false, JSON.stringify(restored))
      assert.equal(restored.captions, false, JSON.stringify(restored))

      const rateBar = frame.locator('.ft-quick-playback-rate-bar')
      await rateBar.evaluate(element => {
        for (const speed of ['0.5×', '1.5×', '2×', '3×']) {
          const button = element.firstElementChild.cloneNode(true)
          button.textContent = speed
          element.append(button)
        }
      })
      await layout()
      const endOffset = await rateBar.evaluate(element => {
        element.scrollLeft = element.scrollWidth
        return element.scrollLeft
      })
      assert.ok(endOffset > 0, 'multiple rates must overflow the portrait bar')
      await handle.evaluate(frame => { frame.style.width = '1600px' })
      await layout()
      const expanded = await rateBar.evaluate(element => ({ offset: element.scrollLeft, content: element.scrollWidth, viewport: element.clientWidth }))
      assert.equal(expanded.offset, 0, JSON.stringify(expanded))
      assert.equal(expanded.content, expanded.viewport, JSON.stringify(expanded))
      await handle.evaluate(frame => { frame.style.width = '360px' })
      await layout()
      const narrowed = await rateBar.evaluate(element => ({ offset: element.scrollLeft, content: element.scrollWidth, viewport: element.clientWidth }))
      assert.equal(narrowed.offset, 0, JSON.stringify(narrowed))
      assert.ok(narrowed.content > narrowed.viewport, JSON.stringify(narrowed))
    } finally { await handle.evaluate(frame => frame.remove()) }
  })
}
