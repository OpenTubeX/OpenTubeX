<template>
  <span
    v-if="detail || hasSize"
    class="downloadSizeOption"
  >
    <span class="optionRow">
      <span class="optionLabel">{{ label }}</span>
      <bdi dir="ltr">
        <span
          v-if="detail"
          class="optionDetail"
          :class="{ withSize: hasSize }"
        >{{ detail }}</span>
        <template v-if="hasSize">{{ `≈ ${formatBytes(size)}` }}</template>
      </bdi>
    </span>
  </span>
  <template v-else>
    {{ label }}
  </template>
</template>

<script setup>
import { computed } from 'vue'
import { formatBytes } from '../../helpers/fileSize'

const props = defineProps({
  label: { type: String, required: true },
  detail: { type: String, default: '' },
  size: { type: Number, default: null }
})

const hasSize = computed(() => Number.isFinite(props.size) && props.size > 0)
</script>

<style scoped>
.downloadSizeOption {
  display: block;
}

.optionRow {
  align-items: baseline;
  column-gap: 12px;
  display: flex;
  justify-content: space-between;
}

.optionLabel {
  overflow: hidden;
  text-overflow: ellipsis;
}

bdi {
  color: var(--secondary-text-color);
  font-size: 0.9em;
  margin-inline-start: auto;
  white-space: nowrap;
}

.optionDetail.withSize {
  margin-inline-end: 0.5em;
}

/* In the list, a detail that doesn't fit beside the label moves below it. */
.selectOption .optionRow {
  flex-wrap: wrap;
}

.selectOption .optionLabel {
  overflow-wrap: normal;
}

/* The closed field keeps one line, so narrow ones leave the detail to the list. */
.selectedValue .downloadSizeOption {
  container-type: inline-size;
}

@container (inline-size < 20rem) {
  .optionDetail.withSize {
    display: none;
  }
}
</style>
