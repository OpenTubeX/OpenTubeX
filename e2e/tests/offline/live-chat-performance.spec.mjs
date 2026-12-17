import { chmod, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { choosePickerPaths, expect, test } from '../../helpers/app.mjs'
import { DEMO_MEDIA_URL, routeDemoMedia } from '../../helpers/media.mjs'
import { activeTab, openMockedVideo, waitForPlayback } from '../../helpers/player.mjs'
import { fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

test.use({
  seed: {
    settings: {
      ...WATCH_PAGE_SEED,
      showLiveChatTimestamps: true,
      showTwitchChatEmotes: true,
      showBttvChatEmotes: true,
      showTwitchChatBadges: true
    }
  }
})

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

/**
 * Measures deterministic Blink layout/restyle work counts during a live-chat burst.
 *
 * @template T
 * @param {import('@playwright/test').Page} page
 * @param {() => Promise<T>} run
 */
async function measureWorkCounts(page, run) {
  const session = await page.context().newCDPSession(page)
  const events = []
  session.on('Tracing.dataCollected', ({ value }) => events.push(...value))
  try {
    await session.send('Performance.enable')
    await session.send('Tracing.start', {
      categories: 'devtools.timeline',
      transferMode: 'ReportEvents'
    })
    const before = await session.send('Performance.getMetrics')
    const result = await run()
    const after = await session.send('Performance.getMetrics')
    const complete = new Promise(resolve => session.once('Tracing.tracingComplete', resolve))
    await session.send('Tracing.end')
    await complete

    const toMap = response => Object.fromEntries(response.metrics.map(metric => [metric.name, metric.value]))
    const beforeMap = toMap(before)
    const afterMap = toMap(after)
    const diff = key => (afterMap[key] ?? 0) - (beforeMap[key] ?? 0)

    let totalRestyled = 0
    for (const event of events) {
      if (event.name === 'UpdateLayoutTree') {
        totalRestyled += event.args?.elementCount ?? 0
      }
    }

    return {
      result,
      layoutCount: Math.round(diff('LayoutCount')),
      recalcStyleCount: Math.round(diff('RecalcStyleCount')),
      totalRestyled,
      taskMs: +(diff('TaskDuration') * 1000).toFixed(1)
    }
  } finally {
    await session.detach()
  }
}

test('busy YouTube live chat coalesces layouts and limits restyles', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.route('https://yt3.ggpht.com/**', route => fulfillVisualFixture(route, 'avatar'))
  await openMockedVideo(page)
  await page.locator('video.player').evaluate(element => element.pause())

  const view = await watchViewHandle(page)
  await view.evaluate(async (view, tinyPng) => {
    const listeners = new Map()
    const chat = new EventTarget()
    chat.is_replay = false
    chat.on = (event, listener) => listeners.set(listener, event)
    chat.once = chat.on
    chat.off = (_event, listener) => listeners.delete(listener)
    chat.emit = (event, value) => {
      for (const [listener, listenerEvent] of listeners) {
        if (listenerEvent === event) listener(value)
      }
    }
    chat.stop = () => {}
    chat.start = () => {}
    window.__makeYtAction = (id) => ({
      is: type => type.type === 'AddChatItemAction',
      item: {
        is: type => type.type === 'LiveChatTextMessage',
        id: `yt-msg-${id}`,
        timestamp: Date.now(),
        message: {
          runs: [
            { text: `Busy chat message ${id} ` },
            ...(id % 4 === 0 ? [{ text: 'https://example.com/watch ' }] : []),
            { text: 'hello everyone!' }
          ]
        },
        author: {
          badges: id % 5 === 0 ? [{ is: () => true, custom_thumbnail: [{ url: tinyPng }], tooltip: 'Member' }] : [],
          id: `author-${id % 50}`,
          name: `Viewer_${id % 50}`,
          thumbnails: [{ url: tinyPng }],
          is_moderator: id % 10 === 0
        }
      }
    })
    window.__emitYtMsg = (id) => view.liveChat.emit('chat-update', window.__makeYtAction(id))
    view.$store.commit('setHideLiveChat', false)
    view.liveChat = chat
    view.liveChatIsReplay = false
    view.liveChatOpen = true
    view.isLive = true
    view.isUpcoming = false
    await view.$nextTick()
  }, TINY_PNG)

  await expect(page.locator(`${activeTab} .liveChatSkeleton`)).toBeVisible()
  await view.evaluate(view => {
    const actions = Array.from({ length: 150 }, (_, index) => window.__makeYtAction(index))
    view.liveChat.emit('start', { actions })
  })

  const scroller = page.locator(`${activeTab} .liveChatComments`)
  await expect(scroller.locator('.comment')).toHaveCount(150)

  const liveEdge = await measureWorkCounts(page, async () => {
    await page.evaluate(() => new Promise(resolve => {
      let sent = 0
      const total = 100
      const timer = setInterval(() => {
        if (sent >= total) {
          clearInterval(timer)
          resolve(sent)
          return
        }
        window.__emitYtMsg(150 + sent)
        sent++
      }, 20)
    }))
    await expect(scroller.locator('.chatMessage').last()).toContainText('Busy chat message 249')
  })

  expect(liveEdge.layoutCount, 'YouTube live-edge layout count for 100 messages').toBeLessThan(80)
  expect(liveEdge.recalcStyleCount, 'YouTube live-edge style recalcs for 100 messages').toBeLessThan(350)
  // UpdateLayoutTree includes initial style calculation for newly inserted
  // message nodes (~7 elements/msg on YouTube); restyling all 150 mounted
  // siblings per batch would exceed 15,000 elements.
  expect(liveEdge.totalRestyled, 'YouTube live-edge restyled elements for 100 messages').toBeLessThan(1400)
  await expect(scroller.locator('.comment')).toHaveCount(150)

  // Read-back mode retains 500 messages and paces offscreen trimming gently.
  await scroller.evaluate(element => {
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
    element.scrollTop = Math.max(0, element.scrollTop - 300)
  })
  await page.evaluate(() => {
    for (let index = 250; index < 650; index++) window.__emitYtMsg(index)
  })
  await expect(scroller.locator('.comment')).toHaveCount(500)

  const readback = await measureWorkCounts(page, async () => {
    await page.evaluate(() => new Promise(resolve => {
      let sent = 0
      const total = 60
      const timer = setInterval(() => {
        if (sent >= total) {
          clearInterval(timer)
          resolve(sent)
          return
        }
        window.__emitYtMsg(650 + sent)
        sent++
      }, 25)
    }))
    await expect(scroller.locator('.chatMessage').last()).toContainText('Busy chat message 709')
  })

  expect(readback.layoutCount, 'YouTube read-back layout count for 60 messages').toBeLessThan(30)
  // 60 newly inserted rows (~400 elements) without restyling the 500 mounted siblings.
  expect(readback.totalRestyled, 'YouTube read-back restyled elements for 60 messages').toBeLessThan(700)
  await expect(scroller.locator('.comment')).toHaveCount(500)
})

test('busy Twitch live chat bounds live-edge DOM and coalesces layouts', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/busychannel'
  const executable = path.join(app.userDataDir, 'twitch-perf-yt-dlp.sh')
  const response = JSON.stringify({
    title: 'Busy Twitch Stream',
    description: '',
    chapters: [],
    webpage_url: mediaUrl,
    live_status: 'is_live',
    formats: [{
      format_id: 'webm-360',
      url: DEMO_MEDIA_URL,
      protocol: 'https',
      ext: 'webm',
      vcodec: 'vp9',
      acodec: 'opus',
      width: 640,
      height: 360,
      tbr: 200
    }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    await window.$store.dispatch('updateYtDlpSource', 'system')
  })
  await app.electronApp.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('twitch-live-vod')
    ipcMain.handle('twitch-live-vod', () => null)
    ipcMain.removeHandler('twitch-ad-free-live-playlist')
    ipcMain.handle('twitch-ad-free-live-playlist', () => null)
  })

  await page.route(/^https:\/\/(static-cdn\.jtvnw\.net|cdn\.betterttv\.net)\//, route => fulfillVisualFixture(route, 'avatar'))
  await page.route('https://api.betterttv.net/3/cached/emotes/global', route => route.fulfill({
    json: [{ id: '000000000000000000000001', code: 'KEKW' }]
  }))
  await page.route('https://api.betterttv.net/3/cached/users/twitch/**', route => route.fulfill({ status: 404, json: {} }))
  await page.route('https://gql.twitch.tv/gql', route => route.fulfill({
    json: {
      data: {
        badges: [{ setID: 'moderator', version: '1', title: 'Moderator', imageURL: 'https://static-cdn.jtvnw.net/badges/v1/3267646d-33f0-4b17-b3df-f923a41db1d0/1' }]
      }
    }
  }))

  await page.evaluate(() => {
    class MockTwitchSocket extends EventTarget {
      constructor() {
        super()
        window.mockTwitchSocket = this
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }

      send() {}
      close() {}
    }
    window.WebSocket = MockTwitchSocket
  })

  await page.evaluate(url => window.ftElectron.tabs.create({ route: '/external-media', query: { url }, makeActive: true }), mediaUrl)
  const video = await waitForPlayback(page)
  await video.evaluate(element => element.pause())

  const chat = page.locator(`${activeTab} .twitchChat`)
  await expect(chat).toBeVisible()

  await page.evaluate(() => {
    const lines = Array.from({ length: 300 }, (_, index) =>
      `@badges=moderator/1;color=#1E90FF;display-name=Viewer_${index % 50};emotes=25:0-4;id=tw-${index};room-id=999;tmi-sent-ts=${Date.now()} :v!v@v.tmi.twitch.tv PRIVMSG #busychannel :Kappa hello chat KEKW message ${index}`)
    window.mockTwitchSocket.dispatchEvent(new MessageEvent('message', { data: `${lines.join('\r\n')}\r\n` }))
  })

  const scroller = chat.locator('.liveChatComments')
  await expect(scroller.locator('.comment')).toHaveCount(150)

  const liveEdge = await measureWorkCounts(page, async () => {
    await page.evaluate(() => new Promise(resolve => {
      let sent = 0
      const batches = 100
      const timer = setInterval(() => {
        if (sent >= batches) {
          clearInterval(timer)
          resolve(sent * 2)
          return
        }
        const id = 300 + sent * 2
        const lines = [
          `@badges=moderator/1;color=#FF4500;display-name=Viewer_${id % 50};emotes=25:0-4;id=tw-${id};tmi-sent-ts=${Date.now()} :v!v@v.tmi.twitch.tv PRIVMSG #busychannel :Kappa chat spam KEKW ${id}`,
          `@badges=moderator/1;color=#00FF7F;display-name=Viewer_${(id + 1) % 50};emotes=25:0-4;id=tw-${id + 1};tmi-sent-ts=${Date.now()} :v!v@v.tmi.twitch.tv PRIVMSG #busychannel :Kappa nice play KEKW ${id + 1}`
        ]
        window.mockTwitchSocket.dispatchEvent(new MessageEvent('message', { data: `${lines.join('\r\n')}\r\n` }))
        sent++
      }, 20)
    }))
    await expect(scroller.locator('.chatMessage').last()).toContainText('499')
  })

  expect(liveEdge.layoutCount, 'Twitch live-edge layout count for 200 messages').toBeLessThan(60)
  // 200 newly inserted Twitch rows (10 elements/msg = 2,000 elements) without
  // restyling the 150 mounted siblings per batch (which would exceed 25,000).
  expect(liveEdge.totalRestyled, 'Twitch live-edge restyled elements for 200 messages').toBeLessThan(3000)
  await expect(scroller.locator('.comment')).toHaveCount(150)

  // Read-back mode expands to 500 messages and restores the scroll anchor
  // explicitly even without native scroll anchoring.
  await scroller.evaluate(element => {
    element.style.overflowAnchor = 'none'
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
    const anchor = element.querySelectorAll('.comment')[90]
    element.scrollTop = anchor.offsetTop
  })
  const anchorText = await scroller.locator('.comment').nth(90).locator('.chatMessage').textContent()
  const anchorLocator = scroller.locator('.comment').filter({ hasText: anchorText })
  const anchorTop = await anchorLocator.evaluate(element => (
    element.getBoundingClientRect().top - element.closest('.liveChatComments').getBoundingClientRect().top
  ))
  await page.evaluate(() => {
    const lines = Array.from({ length: 420 }, (_, index) =>
      `@badges=moderator/1;color=#1E90FF;display-name=Viewer_${index % 50};emotes=25:0-4;id=tw-rb-${index};tmi-sent-ts=${Date.now()} :v!v@v.tmi.twitch.tv PRIVMSG #busychannel :Kappa readback ${index}`)
    window.mockTwitchSocket.dispatchEvent(new MessageEvent('message', { data: `${lines.join('\r\n')}\r\n` }))
  })
  await expect(scroller.locator('.comment')).toHaveCount(500)
  await expect.poll(() => anchorLocator.evaluate(element => Math.round(
    element.getBoundingClientRect().top - element.closest('.liveChatComments').getBoundingClientRect().top
  ))).toBe(Math.round(anchorTop))

  // Returning to the live edge trims back to the 150-row cap even if no new messages arrive.
  await chat.getByRole('button', { name: 'Scroll to Bottom' }).click()
  await expect(scroller.locator('.comment')).toHaveCount(150)
})
