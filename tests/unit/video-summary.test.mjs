import assert from 'node:assert/strict'
import test from 'node:test'
import { Parser } from 'youtubei.js'
import { parseLocalVideoSummary } from '../../src/renderer/helpers/video-summary.js'

function watchNext(results, secondaryResults = []) {
  return Parser.parseResponse({
    contents: {
      twoColumnWatchNextResults: {
        results: { results: { contents: results } },
        secondaryResults: { secondaryResults: { results: secondaryResults } }
      }
    }
  })
}

function summary(paragraphs) {
  return {
    expandableMetadataRenderer: {
      expandedContent: {
        videoSummaryContentViewModel: {
          paragraphs: paragraphs.map(content => ({ videoSummaryParagraphViewModel: { text: { content } } }))
        }
      }
    }
  }
}

test('extracts YouTube summary paragraphs using the real parser', () => {
  assert.deepEqual(parseLocalVideoSummary(watchNext([summary([' First paragraph. ', '', 'Second paragraph.'])])),
    ['First paragraph.', 'Second paragraph.'])
})

test('does not use summaries from recommended videos', () => {
  assert.deepEqual(parseLocalVideoSummary(watchNext([], [summary(['Other video'])])), [])
})

test('handles missing summaries and missing watch responses', () => {
  assert.deepEqual(parseLocalVideoSummary(undefined), [])
  assert.deepEqual(parseLocalVideoSummary(watchNext([])), [])
  assert.deepEqual(parseLocalVideoSummary(watchNext([summary([' ', ''])])), [])
})

test('handles a summary with invalid paragraphs', () => {
  const info = watchNext([summary(['Paragraph'])])
  const parsedSummary = info.contents.item().results[0].expanded_content

  parsedSummary.paragraphs = null

  assert.deepEqual(parseLocalVideoSummary(info), [])
})

test('ignores non-watch response contents', () => {
  assert.deepEqual(parseLocalVideoSummary(Parser.parseResponse({
    contents: { messageRenderer: { text: { simpleText: 'Unavailable' } } }
  })), [])
})

test('extracts the summary from the structured description panel used by _PEq2T_iAs4', () => {
  const parsed = Parser.parseResponse({
    engagementPanels: [{
      engagementPanelSectionListRenderer: {
        panelIdentifier: 'engagement-panel-structured-description',
        content: {
          structuredDescriptionContentRenderer: {
            items: [summary(['Cas and Chary XR explores the technical capabilities of this modular, Linux-based headset.'])]
          }
        }
      }
    }]
  })
  assert.deepEqual(parseLocalVideoSummary(parsed), [
    'Cas and Chary XR explores the technical capabilities of this modular, Linux-based headset.'
  ])
})
