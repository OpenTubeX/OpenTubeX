<template>
  <section
    class="repairStatus"
    :aria-label="label"
  >
    <div class="repairStatusHeader">
      <h3
        class="repairStatusTitle"
        aria-live="polite"
      >
        <FtIcon
          :icon="['fas', 'wrench']"
          aria-hidden="true"
        />
        {{ phaseLabel }}
      </h3>
      <FtButton
        ref="button"
        :label="state.running ? t('Cancel') : t('Close')"
        :icon="['fas', 'xmark']"
        @click="state.running ? cancelMetadataRepair() : emit('close')"
      />
    </div>
    <p
      class="repairCounts"
      role="status"
    >
      {{ t('History.Repair Progress', state) }}
    </p>
    <progress
      class="repairProgress"
      :max="state.total || 1"
      :value="state.running && state.phase !== 'checking' ? undefined : state.checked"
      :aria-label="t('History.Repair Progress', state)"
    />
    <p
      v-if="state.error"
      class="repairError"
      role="alert"
    >
      {{ state.error }}
    </p>
  </section>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from './FtButton/FtButton.vue'

import { cancelMetadataRepair } from '../helpers/historyRepair'

const props = defineProps({
  /** The repair's reactive state, see `historyRepairState` */
  state: {
    type: Object,
    required: true
  },
  label: {
    type: String,
    required: true
  }
})

const emit = defineEmits(['close'])

const { t } = useI18n()

const phaseLabel = computed(() => ({
  checking: t('History.Repair Checking'),
  waiting: t('History.Repair Waiting'),
  retrying: t('History.Repair Retrying'),
  finished: t('History.Repair Finished'),
  stopped: t('History.Repair Stopped')
})[props.state.phase])

const button = useTemplateRef('button')
defineExpose({
  /** Focuses the button that cancels the repair, or closes this once it ended */
  focus: () => button.value.$el.focus({ preventScroll: true })
})
</script>

<style scoped>
.repairStatus {
  padding: 16px;
  margin-block: 16px;
  border-radius: var(--shape-corner-large);
  background: var(--secondary-card-bg-color);
}

.repairStatusHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.repairStatusTitle {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0;
  font-size: 1rem;
  line-height: 1.5;
}

.repairCounts {
  margin-block: 12px;
  color: var(--secondary-text-color);
  font-size: 0.9rem;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.repairProgress {
  display: block;
  appearance: none;
  inline-size: 100%;
  block-size: 6px;
  border: 0;
  border-radius: var(--shape-corner-full);
  background: var(--border-color);
  accent-color: var(--primary-color);
}

.repairProgress::-webkit-progress-bar {
  border-radius: var(--shape-corner-full);
  background: var(--border-color);
}

.repairProgress::-webkit-progress-value {
  border-radius: var(--shape-corner-full);
  background: var(--primary-color);
}

.repairProgress::-moz-progress-bar {
  border-radius: var(--shape-corner-full);
  background: var(--primary-color);
}

.repairError {
  margin-block: 12px 0;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.repairStatusHeader > .btn {
  flex: 0 0 auto;
  min-inline-size: 0;
  min-block-size: 44px;
  margin: 0;
}

.repairStatusTitle :deep(svg) {
  flex: 0 0 auto;
}
</style>
