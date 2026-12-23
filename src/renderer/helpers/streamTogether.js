// @ts-check

/**
 * @typedef {import('../../platforms/types').PlatformCollaborator} PlatformCollaborator
 * @typedef {{ id: string, name: string, thumbnail: string, subtitle: string }} StreamTogetherRow
 */

/**
 * The channels of a stream that streams together with others, as the
 * Stream Together popover lists them: its own channel first.
 * @param {{ id: string, name: string, avatar?: string, viewerCount?: number }} channel
 * @param {PlatformCollaborator[]} collaborators
 * @param {((count: number) => string) | null} watching the text of a channel's viewers, null while views are hidden
 * @returns {StreamTogetherRow[]}
 */
export function getStreamTogetherRows(channel, collaborators, watching) {
  return [channel, ...collaborators].map(({ id, name, avatar, viewerCount }) => ({
    id,
    name,
    thumbnail: avatar ?? '',
    subtitle: watching && typeof viewerCount === 'number' && Number.isFinite(viewerCount) ? watching(viewerCount) : ''
  }))
}
