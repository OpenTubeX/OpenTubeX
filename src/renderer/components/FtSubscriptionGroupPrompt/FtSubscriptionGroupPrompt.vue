<template>
  <FtPrompt
    v-if="!groupEditorOpen"
    :label="t('Subscription Groups.Add to Group')"
    autosize
    @click="emit('close')"
  >
    <p
      class="channelName"
      dir="auto"
    >
      {{ description }}
    </p>
    <FtSubscriptionGroupChips
      role="group"
      :aria-label="t('Subscription Groups.Groups')"
      class="groupChips"
      :channel-ids="channelIds"
      @changed="emit('changed')"
      @new-group="groupEditorOpen = true"
    />
    <FtFlexBox>
      <FtButton
        :label="t('Close')"
        :icon="['fas', 'xmark']"
        @click="emit('close')"
      />
    </FtFlexBox>
  </FtPrompt>
  <!-- Replaces the prompt right away, so the editor doesn't wait for its exit animation -->
  <FtSubscriptionGroupEditor
    v-else
    :initial-channel-ids="channelIds"
    @created="emit('changed')"
    @close="emit('close')"
  />
</template>

<script setup>
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtSubscriptionGroupChips from '../FtSubscriptionGroupChips/FtSubscriptionGroupChips.vue'
import FtSubscriptionGroupEditor from '../FtSubscriptionGroupEditor/FtSubscriptionGroupEditor.vue'

defineProps({
  /** @type {import('vue').PropType<string[]>} */
  channelIds: {
    type: Array,
    required: true
  },
  /** The channel's name, or how many channels there are */
  description: {
    type: String,
    required: true
  }
})

const emit = defineEmits(['close', 'changed'])

const { t } = useI18n()

const groupEditorOpen = ref(false)
</script>

<style scoped>
.channelName {
  margin-block: 0 16px;
  color: var(--secondary-text-color);
  overflow-wrap: anywhere;
  text-align: center;
}

.groupChips {
  justify-content: center;
  margin-block-end: 16px;
}
</style>
