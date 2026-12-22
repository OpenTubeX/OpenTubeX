<template>
  <div class="mediaNotificationPreview">
    <!-- The media controls of Android 13 and later, as in the notification
         shade and on the lock screen. -->
    <div class="previewControls">
      <div
        class="previewVideo"
        aria-hidden="true"
      >
        <span class="previewVideoSun" />
        <span class="previewVideoHill" />
        <span class="previewVideoHill back" />
      </div>
      <div class="previewDetails">
        <div class="previewText">
          <span class="previewTitle">{{ t('Settings.Interface Customizer.Example Video Title') }}</span>
          <span class="previewLine" />
        </div>
        <span
          class="previewPlay"
          :title="t('Settings.Mini Player Controls.Play and Pause')"
        >
          <FtIcon
            :icon="['fas', 'pause']"
            aria-hidden="true"
          />
        </span>
      </div>
      <div class="previewActions">
        <span
          v-for="button in leadingButtons"
          :key="button.slot"
          class="previewButton"
          :class="{ empty: !button.id }"
          :title="button.label"
          :data-preview-media-notification-button="button.id"
        >
          <FtIcon
            v-if="button.icon"
            :icon="button.icon"
            aria-hidden="true"
          />
        </span>
        <span class="previewProgress" />
        <span
          v-for="button in trailingButtons"
          :key="button.slot"
          class="previewButton"
          :class="{ empty: !button.id }"
          :title="button.label"
          :data-preview-media-notification-button="button.id"
        >
          <FtIcon
            v-if="button.icon"
            :icon="button.icon"
            aria-hidden="true"
          />
        </span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { layoutMediaNotificationButtons, MEDIA_NOTIFICATION_BUTTON_DEFINITIONS } from '../../../../helpers/mediaNotificationButtons'

const props = defineProps({
  /** 'playlist' for a video with previous and next, 'single' for one without */
  layout: {
    type: String,
    required: true
  },
  /** The selected buttons in their order */
  buttons: {
    type: Array,
    required: true
  }
})

const { t } = useI18n()

const PLAYLIST_BUTTONS = {
  previous: { icon: ['fas', 'backward-step'], labelKey: 'Video.Previous' },
  next: { icon: ['fas', 'forward-step'], labelKey: 'Video.Next' },
}

function describe(id, slot) {
  const definition = PLAYLIST_BUTTONS[id] ?? MEDIA_NOTIFICATION_BUTTON_DEFINITIONS.find(button => button.id === id)
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  return { slot, id, icon: definition?.icon, label: definition ? t(definition.labelKey) : null }
}

const placedButtons = computed(() => layoutMediaNotificationButtons(props.buttons, props.layout === 'playlist'))
// Android keeps the places of previous and next around the progress bar, even when they are empty.
const leadingButtons = computed(() => [describe(placedButtons.value.previous, 'previous')])
const trailingButtons = computed(() => [
  describe(placedButtons.value.next, 'next'),
  ...placedButtons.value.extras.map((id, index) => describe(id, `extra${index}`)),
])
</script>

<style scoped src="./previewVideo.css" />
<style scoped>
.mediaNotificationPreview {
  align-items: center;
  block-size: 100%;
  display: flex;
  justify-content: center;
  user-select: none;
}

.previewControls {
  border-radius: var(--shape-corner-extra-large);
  box-shadow: 0 4px 16px rgb(0 0 0 / 25%);
  box-sizing: border-box;
  color: #fff;
  display: flex;
  flex-direction: column;
  gap: 12px;
  inline-size: min(100%, 360px);
  isolation: isolate;
  max-block-size: 100%;
  overflow: hidden;
  padding-block: 12px;
  padding-inline: 16px;
  position: relative;
}

/* Android darkens the artwork behind the text and buttons. */
.previewControls .previewVideo {
  aspect-ratio: auto;
  block-size: 100%;
  inset: 0;
  translate: none;
  z-index: -2;
}

.previewControls::before {
  background: rgb(0 0 0 / 45%);
  content: '';
  inset: 0;
  position: absolute;
  z-index: -1;
}

.previewDetails {
  align-items: center;
  display: flex;
  gap: 12px;
}

.previewText {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 6px;
  min-inline-size: 0;
}

.previewTitle {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.previewLine {
  background: rgb(255 255 255 / 55%);
  block-size: 8px;
  border-radius: calc(4px * var(--ui-roundness));
  inline-size: 40%;
}

.previewPlay {
  align-items: center;
  background-color: var(--primary-color);
  block-size: 40px;
  border-radius: var(--shape-corner-large);
  color: var(--text-with-main-color);
  display: flex;
  flex: none;
  font-size: 20px;
  inline-size: 40px;
  justify-content: center;
}

.previewActions {
  align-items: center;
  display: flex;
  gap: 4px;
}

.previewButton {
  align-items: center;
  block-size: 32px;
  display: flex;
  flex: none;
  font-size: 20px;
  inline-size: 32px;
  justify-content: center;
}

.previewProgress {
  background: rgb(255 255 255 / 35%);
  block-size: 4px;
  border-radius: calc(2px * var(--ui-roundness));
  flex: 1 1 auto;
  margin-inline: 4px;
  min-inline-size: 24px;
  overflow: hidden;
}

.previewProgress::before {
  background: #fff;
  block-size: 100%;
  content: '';
  display: block;
  inline-size: 35%;
}

/* The phone layout leaves the preview little height. */
@container (block-size < 128px) {
  .previewControls {
    gap: 4px;
    padding-block: 8px;
    padding-inline: 12px;
  }

  .previewLine {
    display: none;
  }

  .previewPlay {
    block-size: 32px;
    font-size: 18px;
    inline-size: 32px;
  }

  .previewButton {
    block-size: 28px;
    font-size: 18px;
    inline-size: 28px;
  }
}
</style>
