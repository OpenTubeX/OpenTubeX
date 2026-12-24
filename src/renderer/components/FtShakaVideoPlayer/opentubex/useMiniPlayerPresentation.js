import { watch } from 'vue'
import { tabMediaCoordinator } from '../../../tabs/TabMediaCoordinator'

/**
 * Tells the app about this player's mini player, and hands it over to the next video's player.
 * @param {import('./playerContext').PlayerContext & {
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   isCrossTabMiniPlayerPresented: import('vue').Ref<boolean>,
 *   miniPlayerStartPending: import('vue').Ref<boolean>,
 *   pictureInPictureActive: import('vue').Ref<boolean>,
 *   getScreenWakeBinding: () => any,
 * }} options
 */
export function useMiniPlayerPresentation({
  props,
  mediaTabId,
  video,
  isActiveTab,
  musicAudio,
  scrollMiniPlayer,
  isCrossTabMiniPlayerPresented,
  miniPlayerStartPending,
  pictureInPictureActive,
  getScreenWakeBinding,
}) {
  let miniPlayerHandoffHeight = props.miniPlayerStartHeight

  watch(scrollMiniPlayer.scrollMiniPlayerDetached, (detached) => {
    isCrossTabMiniPlayerPresented.value = detached
    tabMediaCoordinator.setMiniPlayer(mediaTabId, detached)
  }, { immediate: true })
  // Synchronous, so the ended event that hides a mini player over another
  // tab already finds the handoff to the next video's player.
  watch([scrollMiniPlayer.scrollMiniPlayerDetached, scrollMiniPlayer.scrollMiniPlaceholderHeight], ([detached, height]) => {
    if (detached) {
      miniPlayerHandoffHeight = height
      miniPlayerStartPending.value = false
    } else if (video.value?.ended && miniPlayerHandoffHeight > 0 && !scrollMiniPlayer.scrollMiniPlayerDismissed.value) {
      miniPlayerStartPending.value = true
    }
  }, { flush: 'sync' })

  /**
   * The inline height that the next player of this Watch page needs to take
   * over the mini player, or 0 when this one does not play there.
   */
  function getMiniPlayerHandoffHeight() {
    // A mini player that turned into Picture-in-Picture docks again once the window closes.
    return scrollMiniPlayer.scrollMiniPlayerDetached.value || miniPlayerStartPending.value || pictureInPictureActive.value
      ? miniPlayerHandoffHeight
      : 0
  }

  watch([isActiveTab, isCrossTabMiniPlayerPresented, scrollMiniPlayer.scrollMiniPlayerDismissed, musicAudio.audioPlayerMode], () => {
    getScreenWakeBinding()?.update()
  })

  return { getMiniPlayerHandoffHeight }
}
