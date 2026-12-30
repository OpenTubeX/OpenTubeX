<template>
  <div
    class="watchVideoChaptersPanel"
    :style="{ '--sidebar-panel-max-block-size': listSize ? `${listSize + 60}px` : null }"
  >
    <div class="chaptersPanelHeader">
      <h3 class="chaptersPanelTitle">
        {{ title }}
      </h3>
      <button
        type="button"
        class="chaptersPanelClose"
        :aria-label="t('Chapters.Close Chapters')"
        :title="t('Chapters.Close Chapters')"
        @click="emit('close')"
      >
        <FtIcon :icon="['fas', 'xmark']" />
      </button>
    </div>
    <p
      v-if="note"
      class="chaptersPanelNote"
    >
      <FtIcon
        :icon="['fas', 'circle-info']"
      />
      {{ note }}
    </p>
    <WatchVideoChapters
      ref="chapterList"
      :chapters="chapters"
      :chapter-thumbnails="chapterThumbnails"
      :current-chapter-index="currentChapterIndex"
      :fallback-thumbnail="fallbackThumbnail"
      :looped-chapter-index="loopedChapterIndex"
      :hide-links="hideLinks"
      themed-sync-button
      :list-size="listSize"
      @copy-timestamp="emit('copy-timestamp', $event)"
      @loop-chapter="emit('loop-chapter', $event)"
      @timestamp-event="emit('timestamp-event', $event)"
    />
    <FtPanelResizeHandle
      v-model="listSize"
      :target="chapterList?.chaptersWrapper"
      :min="90"
    />
  </div>
</template>

<script setup>
import { useTemplateRef } from 'vue'
import { FtIcon } from '@opentubex/icons'
import { useI18n } from 'vue-i18n'
import FtPanelResizeHandle from '../FtPanelResizeHandle/FtPanelResizeHandle.vue'
import WatchVideoChapters from '../WatchVideoChapters/WatchVideoChapters.vue'
import { usePanelSize } from '../../composables/usePanelSize'

defineProps({
  title: { type: String, required: true },
  note: { type: String, default: '' },
  chapters: { type: Array, required: true },
  currentChapterIndex: { type: Number, required: true },
  chapterThumbnails: { type: Array, default: () => [] },
  fallbackThumbnail: { type: String, default: '' },
  loopedChapterIndex: { type: Number, default: null },
  hideLinks: { type: Boolean, default: false }
})
const emit = defineEmits(['close', 'copy-timestamp', 'loop-chapter', 'timestamp-event'])
const { t } = useI18n()

// The list fits its chapters up to this height.
const listSize = usePanelSize('opentubex-chapters-panel-height')
const chapterList = useTemplateRef('chapterList')
</script>

<style scoped src="./WatchVideoChaptersPanel.css" />
