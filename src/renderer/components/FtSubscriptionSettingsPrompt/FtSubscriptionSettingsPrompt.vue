<template>
  <FtPrompt
    :label="t('Channel.Subscription settings')"
    autosize
    @click="emit('close')"
  >
    <p class="description">
      {{ description }}
    </p>
    <FtSelectedChannelPreferences
      class="preferences"
      :channel-ids="channelIds"
    />
    <FtFlexBox>
      <FtButton
        :label="t('Close')"
        :icon="['fas', 'xmark']"
        @click="emit('close')"
      />
    </FtFlexBox>
  </FtPrompt>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtSelectedChannelPreferences from '../FtSelectedChannelPreferences/FtSelectedChannelPreferences.vue'

defineProps({
  /** The keys that the channels have in subscription groups */
  channelIds: {
    /** @type {import('vue').PropType<Set<string>>} */
    type: Set,
    required: true
  },
  /** How many channels the settings change */
  description: {
    type: String,
    required: true
  }
})

const emit = defineEmits(['close'])

const { t } = useI18n()
</script>

<style scoped>
.description {
  margin-block: 0 16px;
  color: var(--secondary-text-color);
  text-align: center;
}

.preferences {
  margin-block-end: 16px;
  text-align: start;
}
</style>
