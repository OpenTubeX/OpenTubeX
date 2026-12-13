<template>
  <span
    v-if="Number.isFinite(size) && size > 0"
    class="downloadSizeOption"
  >
    <span class="optionLabel">{{ label }}</span>
    <bdi dir="ltr">{{ `≈ ${formatBytes(size)}` }}</bdi>
  </span>
  <template v-else>
    {{ label }}
  </template>
</template>

<script setup>
import { formatBytes } from '../../helpers/fileSize'

defineProps({
  label: { type: String, required: true },
  size: { type: Number, default: null }
})
</script>

<style scoped>
.downloadSizeOption {
  align-items: baseline;
  display: flex;
  gap: 12px;
  justify-content: space-between;
}

.optionLabel {
  overflow: hidden;
  text-overflow: ellipsis;
}

bdi {
  color: var(--secondary-text-color);
  font-size: 0.9em;
  white-space: nowrap;
}
</style>
