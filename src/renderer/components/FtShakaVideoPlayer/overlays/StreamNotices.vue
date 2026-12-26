<!-- Notices about a lost connection or a stream that failed and was recovered. -->
<template>
  <!-- Being offline or waiting for the server replaces an older recovery notice until playback resumes -->
  <div
    v-if="showOfflineMessage"
    class="streamRecoveryNotice"
  >
    <ft-icon
      class="streamRecoveryNoticeIcon"
      :icon="['fas', 'wifi-slash']"
    />
    <p class="streamRecoveryNoticeText">
      <span class="streamRecoveryNoticeTitle">{{ $t('Video.Player.You appear to be offline') }}</span>
      <span class="streamRecoveryNoticeDescription">
        {{ $t('Video.Player.Playback will resume automatically when your connection comes back') }}
      </span>
    </p>
  </div>
  <div
    v-else-if="showConnectionWaitMessage"
    class="streamRecoveryNotice shaka-no-propagation"
    role="status"
    @click.stop
    @dblclick.stop
  >
    <ft-icon
      class="streamRecoveryNoticeIcon streamRecoveryNoticeErrorIcon"
      :icon="['fas', 'server']"
    />
    <p class="streamRecoveryNoticeText">
      <span class="streamRecoveryNoticeTitle">{{ $t('Video.Server Unreachable') }}</span>
      <span class="streamRecoveryNoticeDescription">{{ $t('Video.Retrying Automatically') }}</span>
    </p>
    <button
      type="button"
      class="streamRecoveryNoticeButton streamRecoveryNoticeFilledButton"
      :aria-disabled="retryingConnection"
      :aria-busy="retryingConnection"
      @click="retryConnection"
    >
      <ft-icon
        :icon="['fas', 'arrows-rotate']"
        :spin="retryingConnection"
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
  showOfflineMessage,
  showConnectionWaitMessage,
  retryingConnection,
  retryConnection,
  copyStreamRecoveryNotice,
  dismissStreamRecoveryNotice,
} = props.connectionStatus
</script>

<style scoped src="./StreamNotices.css" />
