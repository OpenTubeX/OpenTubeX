import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const { window } = new JSDOM('')
globalThis.DOMParser = window.DOMParser

const { decodeRssFeed, htmlToPlainText, MAX_DETAILED_RSS_ITEMS, MAX_RSS_DESCRIPTION_LENGTH, parseRssFeed } = await import('../../src/renderer/helpers/rssFeedParser.js')

const FEED_URL = 'https://podcast.example.test/feed.xml'

/**
 * @param {string} items
 */
function podcastFeed(items) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:psc="http://podlove.org/simple-chapters"
  xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>Example Podcast</title>
    <itunes:image href="https://podcast.example.test/cover.jpg"/>
    ${items}
  </channel>
</rss>`
}

test('reads the inline chapters of an episode and the address of its chapters file', () => {
  const { items: [episode] } = parseRssFeed(podcastFeed(`
    <item>
      <title>Episode 1</title>
      <guid isPermaLink="false">episode-1</guid>
      <pubDate>Mon, 01 Jun 2026 10:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.test/episode-1.mp3" type="audio/mpeg" length="1"/>
      <itunes:duration>1:00:00</itunes:duration>
      <podcast:chapters url="/chapters/episode-1.json" type="application/json+chapters"/>
      <psc:chapters version="1.2">
        <psc:chapter start="00:12:30.500" title="  Second
          topic " image="https://images.example.test/second.jpg"/>
        <psc:chapter start="0" title="Intro" image="javascript:alert(1)"/>
        <psc:chapter start="1:02:03" title=""/>
        <psc:chapter start="00:12:30.500" title="Repeated start"/>
        <psc:chapter start="soon" title="Invalid start"/>
      </psc:chapters>
    </item>`), FEED_URL)

  assert.equal(episode.chaptersUrl, 'https://podcast.example.test/chapters/episode-1.json')
  assert.deepEqual(episode.chapters, [
    // Only web images are kept
    { startSeconds: 0, title: 'Intro' },
    { startSeconds: 750.5, title: 'Second topic', image: 'https://images.example.test/second.jpg' },
    // Untitled chapters are numbered by their position in the feed
    { startSeconds: 3723, title: '3' },
  ])
})

test('reads show notes as plain text and leaves out their markup', () => {
  const { items } = parseRssFeed(podcastFeed(`
    <item>
      <title>Show notes</title>
      <enclosure url="https://cdn.example.test/notes.mp3" type="audio/mpeg"/>
      <description>A shorter summary</description>
      <content:encoded><![CDATA[
        <p>First <b>paragraph</b> with <a href="javascript:alert(1)" onclick="alert(1)">a link</a>.</p>
        <script>alert('script')</script><style>p { color: red }</style>
        <img src="https://tracker.example.test/pixel.gif" onerror="alert(1)">
        <ul><li>One</li><li>Two &amp; three</li></ul>
        Line<br>break&nbsp;&nbsp;and   spaces
      ]]></content:encoded>
    </item>
    <item>
      <title>Summary only</title>
      <enclosure url="https://cdn.example.test/summary.mp3" type="audio/mpeg"/>
      <itunes:summary>&lt;i&gt;Escaped&lt;/i&gt; summary</itunes:summary>
    </item>`), FEED_URL)

  assert.equal(items[0].description, 'First paragraph with a link.\n\n• One\n• Two & three\n\nLine\nbreak and spaces')
  assert.equal(items[1].description, 'Escaped summary')
})

test('decodes feeds in the encoding their header or declaration names', () => {
  const feed = (/** @type {string} */ declaration) => Uint8Array.from(
    `<?xml version="1.0"${declaration}?><rss version="2.0"><channel><title>Caf\u00e9 \u20ac</title></channel></rss>`,
    character => ({ '\u20ac': 0x80 })[character] ?? character.charCodeAt(0))
  const title = (/** @type {Uint8Array} */ bytes, /** @type {string | null} */ contentType) =>
    parseRssFeed(decodeRssFeed(bytes, contentType), FEED_URL).title

  assert.equal(title(feed(' encoding="windows-1252"'), 'application/rss+xml'), 'Caf\u00e9 \u20ac')
  assert.equal(title(feed(`${' '.repeat(300)}encoding="windows-1252"`), null), 'Caf\u00e9 \u20ac')
  assert.equal(title(feed(''), 'text/xml; charset="ISO-8859-1"'), 'Caf\u00e9 \u20ac')
  // Some servers send blank lines before the declaration, which XML doesn't allow.
  assert.equal(title(Uint8Array.of(0x0D, 0x0A, 0x20, ...feed(' encoding="windows-1252"')), null), 'Caf\u00e9 \u20ac')
  // The header wins over the declaration, and unknown labels fall back to UTF-8.
  const utf8 = new TextEncoder().encode('<?xml version="1.0" encoding="windows-1252"?><rss version="2.0"><channel><title>Caf\u00e9</title></channel></rss>')
  assert.equal(title(utf8, 'application/xml; charset=utf-8'), 'Caf\u00e9')
  assert.equal(title(utf8.subarray(utf8.indexOf(0x3E) + 1), 'text/xml; charset=no-such-encoding'), 'Caf\u00e9')
})

test('reads the length and cover of video podcast episodes', () => {
  const { items } = parseRssFeed(`<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
    <title>Talks</title>
    <itunes:image href="https://feed.example.test/cover.jpg"/>
    <item>
      <title>Talk</title>
      <enclosure url="https://feed.example.test/talk.mp4" type="video/mp4"/>
      <itunes:duration>00:42:10</itunes:duration>
    </item>
  </channel></rss>`, FEED_URL)
  assert.deepEqual([items[0].duration, items[0].thumbnail], [2530, 'https://feed.example.test/cover.jpg'])
})

test('reads dates with the name of a time zone, unless it names several', () => {
  const dates = ['Wed, 30 Dec 2026 10:00:00 CET', 'Wed, 01 Jul 2026 10:00:00 CEST', 'Wed, 30 Dec 2026 10:00:00 JST', 'Wed, 30 Dec 2026 10:00:00 EST', 'Wed, 30 Dec 2026 10:00:00 IST']
  const { items } = parseRssFeed(`<rss version="2.0"><channel><title>Dates</title>${dates.map((date, index) => `
    <item><title>${index}</title><link>https://feed.example.test/${index}</link><pubDate>${date}</pubDate></item>`).join('')}
  </channel></rss>`, FEED_URL)
  assert.deepEqual(dates.map((_, index) => items.find(item => item.title === String(index)).published), [
    Date.UTC(2026, 11, 30, 9), Date.UTC(2026, 6, 1, 8), Date.UTC(2026, 11, 30, 1), Date.UTC(2026, 11, 30, 15), null
  ])
})

test('reads feeds with HTML entities and bare ampersands', () => {
  const { title, items } = parseRssFeed(`<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>News &amp; Notes&nbsp;&mdash; R&D</title>
  <item>
    <title>Fish & chips &#x2014; &copy; &unknown;</title>
    <link>https://feed.example.test/item?a=1&b=2</link>
    <description><![CDATA[<p>Kept &nbsp; as written ${Array.from({ length: 300 }, (_, index) => `&fake${index};`).join('')}</p>]]></description>
  </item>
  <item>
    <title>After &hellip; CDATA</title>
    <link>https://feed.example.test/second</link>
  </item>
</channel></rss>`, FEED_URL)

  assert.equal(title, 'News & Notes\u00a0\u2014 R&D')
  assert.equal(items[0].title, 'Fish & chips \u2014 \u00a9 &unknown;')
  assert.equal(items[0].url, 'https://feed.example.test/item?a=1&b=2')
  // Entity names inside CDATA, which stays as written, do not use up the decoded names.
  assert.equal(items.find(item => item.url.endsWith('/second')).title, 'After \u2026 CDATA')
  assert.throws(() => parseRssFeed('<rss><channel><title>Unclosed</channel></rss>', FEED_URL), /Not an RSS or Atom feed/)
})

test('reads Atom summaries by their type', () => {
  const { items } = parseRssFeed(`<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom feed</title>
  <entry>
    <id>text</id>
    <title>Text summary</title>
    <link href="https://atom.example.test/text"/>
    <summary>Plain &lt;b&gt;text&lt;/b&gt; stays as written</summary>
  </entry>
  <entry>
    <id>html</id>
    <title>HTML content</title>
    <link href="https://atom.example.test/html"/>
    <summary>Shorter</summary>
    <content type="html">&lt;p&gt;Full &lt;em&gt;content&lt;/em&gt;&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>xhtml</id>
    <title>XHTML content</title>
    <link href="https://atom.example.test/xhtml"/>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>XHTML</p><p>content</p></div></content>
  </entry>
  <entry>
    <id>binary</id>
    <title>Binary content</title>
    <link href="https://atom.example.test/binary"/>
    <content type="application/octet-stream">AAEC</content>
    <summary>Summary of the media</summary>
  </entry>
  <entry>
    <id>empty-type</id>
    <title>Empty type</title>
    <link href="https://atom.example.test/empty-type"/>
    <summary type="">Text without a type</summary>
  </entry>
  <entry>
    <id>xhtml-media-type</id>
    <title>XHTML media type</title>
    <link href="https://atom.example.test/xhtml-media-type"/>
    <content type="application/xhtml+xml"><div xmlns="http://www.w3.org/1999/xhtml"><script>hidden()</script><p>Episode notes</p></div></content>
  </entry>
  <entry>
    <id>html-charset</id>
    <title>HTML with a charset</title>
    <link href="https://atom.example.test/html-charset"/>
    <summary type="text/html; charset=utf-8">&lt;p&gt;Marked &lt;em&gt;up&lt;/em&gt;&lt;/p&gt;</summary>
  </entry>
  <entry>
    <id>xml-dtd</id>
    <title>XML DTD content</title>
    <link href="https://atom.example.test/xml-dtd"/>
    <content type="application/xml-dtd">&lt;!ELEMENT note (#PCDATA)&gt;</content>
  </entry>
</feed>`, 'https://atom.example.test/feed.atom')

  assert.deepEqual(Object.fromEntries(items.map(item => [item.id, item.description])), {
    text: 'Plain <b>text</b> stays as written',
    html: 'Full content',
    xhtml: 'XHTML\ncontent',
    // Atom encodes content of other types with Base64
    binary: 'Summary of the media',
    'empty-type': 'Text without a type',
    'html-charset': 'Marked up',
    'xhtml-media-type': 'Episode notes',
    'xml-dtd': '<!ELEMENT note (#PCDATA)>',
  })
})

test('keeps the cached details of feeds with long back catalogs small', () => {
  const longNotes = 'word '.repeat(MAX_RSS_DESCRIPTION_LENGTH)
  const episodes = Array.from({ length: MAX_DETAILED_RSS_ITEMS + 5 }, (_, index) => `
    <item>
      <title>Episode ${index}</title>
      <pubDate>${new Date(Date.UTC(2026, 0, 1) - index * 86_400_000).toUTCString()}</pubDate>
      <enclosure url="https://cdn.example.test/${index}.mp3" type="audio/mpeg"/>
      <description>${longNotes}</description>
      <psc:chapters><psc:chapter start="0" title="Start"/></psc:chapters>
    </item>`)
  // Feeds can list older episodes first
  const { items } = parseRssFeed(podcastFeed(episodes.toReversed().join('')), FEED_URL)

  assert.equal(items[0].title, 'Episode 0')
  assert.ok(items[0].description.length <= MAX_RSS_DESCRIPTION_LENGTH)
  assert.ok(items[0].description.endsWith('word…'))
  const recent = items.slice(0, MAX_DETAILED_RSS_ITEMS).map(item => item.title)
  assert.deepEqual(items.filter(item => item.description !== undefined).map(item => item.title), recent)
  assert.deepEqual(items.filter(item => item.chapters !== undefined).map(item => item.title), recent)
})

test('turns HTML into lines of text without running or loading anything', () => {
  assert.equal(htmlToPlainText('<h2>Title</h2><div>Body<br/>text</div><iframe src="https://example.test">frame</iframe>'), 'Title\nBody\ntext')
  assert.equal(htmlToPlainText('Introduction <em>here</em><p>First topic</p>Last <b>words</b>'), 'Introduction here\nFirst topic\nLast words')
  assert.equal(htmlToPlainText('Zero​width\u0007 control'), 'Zerowidth control')
})
