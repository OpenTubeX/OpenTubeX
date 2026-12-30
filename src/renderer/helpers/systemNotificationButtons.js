import store from '../store/index'
import i18n from '../i18n/index'
import { getSharePlaylistId } from './sharePlaylist'

/**
 * The buttons of system notifications about new videos: their labels by the
 * `ShareAction` they run, and the playlist that `playlist` saves to. A button
 * keeps them while it shows. The native side shows them, also without the app.
 * @returns {{ labels: { playlist?: string, queue: string, watched: string }, playlistId: string | null }}
 *   `labels` has no `playlist` when there is no playlist to save to
 */
export function systemNotificationButtons() {
  const { t } = i18n.global
  const playlist = store.getters.getHidePlaylists ? undefined : store.getters.getPlaylist(getSharePlaylistId())
  return {
    labels: {
      ...(playlist ? { playlist: playlist.playlistName } : {}),
      queue: t('Video.Add to Queue'),
      watched: t('Video.Mark As Watched'),
    },
    playlistId: playlist?._id ?? null,
  }
}
