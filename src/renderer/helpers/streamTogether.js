// @ts-check

/**
 * @typedef {import('../../platforms/types').PlatformCollaborator} PlatformCollaborator
 * @typedef {{ id: string, name: string, thumbnail: string, subtitle: string }} StreamTogetherRow
 */

/**
 * The channels of a stream that streams together with others, as the
 * collaborators prompt lists them: its own channel first.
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

/**
 * The names of the channels a stream streams together with, in one sentence.
 * @param {string} locale
 * @param {PlatformCollaborator[]} collaborators
 */
export function formatStreamTogetherNames(locale, collaborators) {
  return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(collaborators.map(collaborator => collaborator.name))
}
