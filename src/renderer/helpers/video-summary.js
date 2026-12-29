import { YTNodes } from 'youtubei.js'

/**
 * Extract YouTube's summary of a video from its parsed watch-next response,
 * excluding the summaries of recommendations.
 * @param {any} next
 * @returns {string[]}
 */
export function parseLocalVideoSummary(next) {
  const contents = next?.contents
  const node = contents?.is_node ? contents.item() : null
  const watch = node?.is(YTNodes.TwoColumnWatchNextResults) ? node : null
  const description = next?.engagement_panels?.find(panel =>
    panel.panel_identifier === 'engagement-panel-structured-description'
  )?.content
  const items = [...(watch?.results ?? []), ...(description?.items ?? [])]
  const summary = items.find(item =>
    item.type === 'ExpandableMetadata' && item.expanded_content?.type === 'VideoSummaryContentView'
  )?.expanded_content

  const paragraphs = Array.isArray(summary?.paragraphs) ? summary.paragraphs : []
  return paragraphs.map(paragraph => paragraph.text?.text?.trim())
    .filter(text => typeof text === 'string' && text.length > 0)
}
