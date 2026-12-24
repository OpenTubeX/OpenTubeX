<!-- Notices about a lost connection or a stream that failed and was recovered. -->
<template>
  <!-- The wait offers Retry now, so it replaces an older recovery notice until playback resumes -->
  <div
    v-if="showConnectionWaitMessage"
    class="streamRecoveryNotice shaka-no-propagation"
    role="status"
    @click.stop
    @dblclick.stop
  >
    <ft-icon
      class="streamRecoveryNoticeIcon"
      :icon="['fas', 'wifi']"
      aria-hidden="true"
    />
    <span class="streamRecoveryNoticeMessage">{{ $t('Video.Waiting For Connection') }}</span>
    <button
      type="button"
      class="streamRecoveryNoticeButton"
      :aria-disabled="retryingConnection"
      :aria-busy="retryingConnection"
      @click="retryConnection"
    >
      <ft-icon
        :icon="['fas', 'arrows-rotate']"
        :spin="retryingConnection"
        aria-hidden="true"
      />
      {{ $t('Video.Retry Now') }}
    </button>
  </div>
  <div
    v-else-if="streamRecoveryNotice !== null"
    class="streamRecoveryNotice shaka-no-propagation"
    role="alert"
    @click.stop
    @dblclick.stop
  >
    <ft-icon
      class="streamRecoveryNoticeIcon streamRecoveryNoticeErrorIcon"
      :icon="['fas', 'circle-exclamation']"
    />
    <span
      class="streamRecoveryNoticeMessage"
      :title="streamRecoveryNotice"
    >{{ streamRecoveryNotice }}</span>
    <button
      type="button"
      class="streamRecoveryNoticeButton"
      @click="copyStreamRecoveryNotice"
    >
      <ft-icon :icon="['fas', 'copy']" />
      {{ $t('Copy') }}
    </button>
    <button
      type="button"
      class="streamRecoveryNoticeButton"
      @click="dismissStreamRecoveryNotice"
    >
      <ft-icon :icon="['fas', 'xmark']" />
      {{ $t('Dismiss') }}
    </button>
  </div>
</template>

<script setup>
const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useConnectionStatus').ConnectionStatus>} */
  connectionStatus: { type: Object, required: true },
  streamRecoveryNotice: {
    type: String,
    default: null
  },
})

const {
  showConnectionWaitMessage,
  retryingConnection,
  retryConnection,
  copyStreamRecoveryNotice,
  dismissStreamRecoveryNotice,
} = props.connectionStatus
</script>

<style scoped src="./StreamNotices.css" />
