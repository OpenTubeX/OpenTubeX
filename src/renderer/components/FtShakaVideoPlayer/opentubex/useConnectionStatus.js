import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { retryWaitingRequestsVisibly } from '../../../helpers/networkRecovery'
import { copyToClipboard } from '../../../helpers/utils'

/**
 * Whether the device is offline or a stream failed, and the messages that say so.
 * @param {import('./playerContext').PlayerContext & {
 *   bufferingSpinner: import('./useBufferingSpinner').BufferingSpinner,
 *   pauseWhenMuted: ReturnType<typeof import('../../../helpers/player/pauseWhenMuted').createPauseWhenMutedController>,
 * }} options
 */
export function useConnectionStatus({ props, emit, t, video, bufferingSpinner, pauseWhenMuted }) {
  const isOffline = ref(!navigator.onLine)

  function updateOffline() {
    isOffline.value = !navigator.onLine
  }

  window.addEventListener('online', updateOffline)
  window.addEventListener('offline', updateOffline)
  onBeforeUnmount(() => {
    window.removeEventListener('online', updateOffline)
    window.removeEventListener('offline', updateOffline)
  })

  const retryingConnection = ref(false)

  async function retryConnection() {
    if (retryingConnection.value) return
    retryingConnection.value = true
    try {
      await retryWaitingRequestsVisibly()
    } finally {
      retryingConnection.value = false
    }
  }

  // Local files can buffer while seeking without needing a network connection.
  // Only display the offline message for streams while buffering/the loading symbol is visible.
  // If we briefly lose the connection but it comes back before the buffer is empty,
  // the user won't notice anything so we don't need to display the message.
  const showOfflineMessage = computed(() => {
    return !props.localFilePlayback && isOffline.value && (bufferingSpinner.isBuffering.value || bufferingSpinner.mediaWaiting.value)
  })

  // Like the offline message, only once the buffered video has played
  const showConnectionWaitMessage = computed(() => {
    return props.waitingForConnection && !isOffline.value && (bufferingSpinner.isBuffering.value || bufferingSpinner.mediaWaiting.value)
  })

  // Stream-failure recovery pauses in place so the notice can be read and
  // reported before playback continues.
  watch(() => props.streamRecoveryNotice, notice => {
    if (notice !== null && props.pauseForStreamRecovery) {
      pauseWhenMuted.cancelResume()
      video.value?.pause()
    }
  })

  function dismissStreamRecoveryNotice() {
    emit('stream-recovery-notice-dismiss')
  }

  function copyStreamRecoveryNotice() {
    copyToClipboard(props.streamRecoveryNotice, {
      messageOnSuccess: t('Video.Player.Stream Recovery.Error Copied')
    })
  }

  return {
    retryingConnection,
    retryConnection,
    showOfflineMessage,
    showConnectionWaitMessage,
    dismissStreamRecoveryNotice,
    copyStreamRecoveryNotice,
  }
}

/** @typedef {ReturnType<typeof useConnectionStatus>} ConnectionStatus */
