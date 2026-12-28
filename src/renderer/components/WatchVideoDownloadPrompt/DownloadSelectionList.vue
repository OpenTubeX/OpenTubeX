<template>
  <FtCheckboxList
    v-model="selectAll"
    :labels="[t('Select all')]"
    :values="['all']"
    :indeterminate-values="selected.length > 0 && selected.length < values.length ? ['all'] : []"
  />
  <div
    ref="scroller"
    v-overlay-scrollbars
    class="selectionScroller"
  >
    <div
      ref="content"
      class="selectionContent"
    >
      <FtCheckboxList
        v-model="selected"
        class="selectionList"
        :labels="labels"
        :values="values"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtCheckboxList from '../FtCheckboxList/FtCheckboxList.vue'
import { useScrollClamp } from '../../composables/useScrollClamp'

/** The parts of a download, such as the videos of a playlist, to leave some out */
const props = defineProps({
  labels: { type: Array, required: true },
  values: { type: Array, required: true }
})
const selected = defineModel({ type: Array, required: true })
const { t } = useI18n()

const selectAll = computed({
  get: () => selected.value.length === props.values.length ? ['all'] : [],
  set: (value) => { selected.value = value.includes('all') ? [...props.values] : [] }
})

// Titles unwrap when the dialog widens, which shortens the list
useScrollClamp(useTemplateRef('scroller'), useTemplateRef('content'))
</script>

<style scoped>
/* The list stays short, so the other options remain within reach */
.selectionScroller {
  /* Room for the checkboxes' state layer, which extends 11px before them */
  margin-inline: -11px;
  max-block-size: min(40vb, 360px);
  overflow-y: auto;
  padding-inline: 11px;
  position: relative;
}

.selectionContent {
  /* Keeps the list's margins inside the measured content */
  display: flow-root;
}

.selectionList {
  margin-block-start: 0;
}

.selectionList :deep(.checkboxLabelText) {
  overflow-wrap: anywhere;
}
</style>
