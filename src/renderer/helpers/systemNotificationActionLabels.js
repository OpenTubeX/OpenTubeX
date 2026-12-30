import store from '../store/index'
import i18n from '../i18n/index'
import { getSharePlaylistId } from './sharePlaylist'

/**
 * The labels of the buttons on system notifications about new videos, by the
 * `ShareAction` they run. The native side shows them, also without the app.
 * @returns {{ playlist?: string, queue: string, watched: string }} without
 *   `playlist` when there is no playlist to save to
 */
export function systemNotificationActionLabels() {
  const { t } = i18n.global
  const playlistName = store.getters.getHidePlaylists ? '' : store.getters.getPlaylist(getSharePlaylistId())?.playlistName
  return {
    ...(playlistName ? { playlist: playlistName } : {}),
    queue: t('Video.Add to Queue'),
    watched: t('Video.Mark As Watched'),
  }
}
