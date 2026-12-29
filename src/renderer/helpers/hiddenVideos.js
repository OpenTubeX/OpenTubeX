import store from '../store/index'
import { showToast } from './utils'

/**
 * Hides a video from the lists that apply the block lists.
 * @param {{ videoId: string, title: string, author: string }} video media from other sites has its history ID
 * @param {(key: string) => string} t
 */
export async function hideVideo({ videoId, title, author }, t) {
  // The time tells this hide apart from a later one, which Undo must keep.
  const video = { videoId, title, author, hiddenAt: Date.now() }
  // Edit the saved list, which sync or another window may have changed.
  // A failed save restores the list, so the video stays and nothing is announced.
  const saved = await store.dispatch('updateVideosHidden', saved => JSON.stringify([
    ...JSON.parse(saved).filter(item => item?.videoId !== videoId),
    video
  ]))
  if (!saved) return

  showToast({
    message: t('Video Hidden From Lists'),
    time: 5000,
    icon: ['fas', 'eye-slash'],
    buttons: [{
      label: t('Undo'),
      icon: ['fas', 'arrow-rotate-left'],
      primary: true,
      action: () => store.dispatch('updateVideosHidden', saved => JSON.stringify(JSON.parse(saved)
        .filter(item => item?.videoId !== videoId || item.hiddenAt !== video.hiddenAt))),
    }],
  })
}

/**
 * @param {string} videoId
 * @param {(key: string) => string} t
 */
export async function unhideVideo(videoId, t) {
  if (!await store.dispatch('updateVideosHidden', saved => JSON.stringify(JSON.parse(saved).filter(item => item?.videoId !== videoId)))) return
  showToast({ message: t('Video Shown In Lists Again'), icon: ['fas', 'eye'] })
}
