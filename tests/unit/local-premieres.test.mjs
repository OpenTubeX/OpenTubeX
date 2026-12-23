import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Parser, YTNodes } from 'youtubei.js'
import { createLocalFeedParsers } from '../../src/renderer/helpers/api/local-feed-parsers.js'
import { withYouTubeTextLanguage } from '../../src/renderer/helpers/youtube-text.js'

const fixture = JSON.parse(await readFile(new URL('../../e2e/fixtures/innertube/watch/review-channel-lockup.json', import.meta.url), 'utf8'))
const { parseLockupView, parseLocalListVideo } = createLocalFeedParsers(() => false)

/**
 * A channel tab's lockup, whose only metadata row holds the time or the viewers
 * @param {{ text: string, badgeStyle?: string }} badge
 * @param {string} part
 */
function channelLockup(badge, part) {
  const raw = structuredClone(fixture)
  raw.contentImage.thumbnailViewModel.overlays[0].thumbnailBottomOverlayViewModel.badges[0].thumbnailBadgeViewModel = {
    badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT',
    ...badge
  }
  raw.metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel.metadataRows = [{ metadataParts: [{ text: { content: part } }] }]
  return new YTNodes.LockupView(raw)
}

for (const [language, badge, part, isPremiere] of [
  ['en', 'Upcoming', 'Premieres 12/2/26, 3:00 AM', true],
  ['en', 'Upcoming', 'Scheduled for 12/2/26, 3:00 AM', false],
  ['es', 'Próximamente', 'Fecha de estreno: 2/12/26, 3:00', true],
  ['es', 'Próximamente', 'Programado para el 2/12/26, 3:00', false],
  // The words follow the date
  ['ja', '近日公開', '2026/12/02 3:00にプレミア公開', true],
  ['ja', '近日公開', '2026/12/02 3:00 に公開予定', false]
]) {
  test(`tells an upcoming ${isPremiere ? 'premiere' : 'stream'} in ${language} lockups`, () => {
    const video = withYouTubeTextLanguage(language, () => parseLockupView(channelLockup({ text: badge }, part), 'UC-sample-channel', 'Sample channel'))
    assert.equal(video.isUpcoming, true)
    assert.equal(video.isPremiere, isPremiere)
    assert.equal(video.premiereDate?.getTime(), new Date(2026, 11, 2, 3).getTime())
  })
}

for (const [language, badge, isPremiere] of [['es', 'ESTRENO', true], ['es', 'EN DIRECTO', false], ['en', 'PREMIERE', true]]) {
  test(`tells a live ${isPremiere ? 'premiere' : 'stream'} by its ${language} badge ${badge}`, () => {
    const lockup = channelLockup({ text: badge, badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' }, '35 watching')
    const video = withYouTubeTextLanguage(language, () => parseLockupView(lockup, 'UC-sample-channel', 'Sample channel'))
    assert.equal(video.liveNow, true)
    assert.equal(video.isPremiere, isPremiere)
  })
}

/**
 * @param {object} fields
 */
function searchVideo(fields) {
  return Parser.parseItem({
    videoRenderer: {
      videoId: 'abcdefghijk',
      title: { runs: [{ text: 'Title' }] },
      ownerText: { runs: [{ text: 'Channel', navigationEndpoint: { browseEndpoint: { browseId: 'UC-sample-channel' } } }] },
      ...fields
    }
  }, YTNodes.Video)
}

test('tells premieres in search results by their duration, in any language', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 29) })
  const upcoming = {
    upcomingEventData: { startTime: String(new Date(2026, 11, 2, 3).getTime() / 1000), upcomingEventText: { runs: [{ text: 'Fecha de estreno: ' }, { text: 'DATE_PLACEHOLDER' }] } },
    thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: 'Próximamente' }, style: 'UPCOMING' } }]
  }
  const premiere = parseLocalListVideo(searchVideo({ ...upcoming, lengthText: { simpleText: '24:22' } }))
  assert.equal(premiere.isUpcoming, true)
  assert.equal(premiere.isPremiere, true)
  const stream = parseLocalListVideo(searchVideo(upcoming))
  assert.equal(stream.isUpcoming, true)
  assert.equal(stream.isPremiere, false)

  const live = { badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW', label: 'ESTRENO' } }] }
  assert.equal(parseLocalListVideo(searchVideo({ ...live, lengthText: { simpleText: '43:07' } })).isPremiere, true)
  assert.equal(parseLocalListVideo(searchVideo({ badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW', label: 'EN DIRECTO' } }] })).isPremiere, false)
})
