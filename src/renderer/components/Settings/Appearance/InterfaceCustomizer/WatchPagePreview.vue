<template>
  <div
    class="watchPagePreview"
    :class="{ startColumn: shownLayout.start.length > 0, endColumn: shownLayout.end.length > 0 }"
    aria-hidden="true"
    inert
  >
    <div
      v-for="place in WATCH_PAGE_PLACES"
      :key="place"
      class="previewPlace"
      :class="place"
    >
      <template v-if="place === 'below'">
        <div class="previewPlayer">
          <PreviewVideo />
        </div>
        <div class="previewInfo">
          <span class="previewLine" />
          <span class="previewLine short" />
        </div>
      </template>
      <div
        v-for="panel in shownLayout[place]"
        :key="panel"
        class="previewPanel"
        :class="{ tall: TALL_PANELS.includes(panel) }"
        :data-preview-watch-panel="panel"
      >
        <FtIcon :icon="WATCH_PAGE_PANELS[panel].icon" />
        <!-- eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -->
        <span>{{ t(WATCH_PAGE_PANELS[panel].labelKey) }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import PreviewVideo from './PreviewVideo.vue'

import store from '../../../../store/index'
import { useWatchPageLayoutEditor } from '../../../../composables/useWatchPageLayout'
import { getHiddenWatchPagePanels, mergeWatchPageColumns, WATCH_PAGE_PANELS, WATCH_PAGE_PLACES } from '../../../../helpers/watchPageLayout'

/** The panels with the most content, which fill the space that the others leave */
const TALL_PANELS = ['comments', 'recommendations']

const { t } = useI18n()
const { mergesColumns } = useWatchPageLayoutEditor()

/** Like on the page, a column without panels takes no space. */
const shownLayout = computed(() => {
  const hidden = getHiddenWatchPagePanels(store.getters)
  const layout = store.getters.getWatchPageLayout
  return Object.fromEntries(Object.entries(mergesColumns.value ? mergeWatchPageColumns(layout) : layout)
    .map(([place, panels]) => [place, panels.filter(panel => !hidden.includes(panel))]))
})
</script>

<style scoped src="./previewCards.css" />

<style scoped>
.watchPagePreview {
  background-color: var(--bg-color);
  block-size: 100%;
  border: 1px solid var(--divider-color);
  border-radius: var(--shape-corner-medium);
  box-sizing: border-box;
  color: var(--primary-text-color);
  display: grid;
  gap: 8px;
  grid-template: 'below' minmax(0, 1fr) / minmax(0, 1fr);
  overflow: hidden;
  padding: 8px;
  user-select: none;
}

.watchPagePreview.endColumn {
  grid-template: 'below end' minmax(0, 1fr) / minmax(0, 2fr) minmax(0, 1fr);
}

.watchPagePreview.startColumn {
  grid-template: 'start below' minmax(0, 1fr) / minmax(0, 1fr) minmax(0, 2fr);
}

.watchPagePreview.startColumn.endColumn {
  grid-template: 'start below end' minmax(0, 1fr) / minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr);
}

.previewPlace {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-block-size: 0;
  min-inline-size: 0;
}

.previewPlace.start {
  grid-area: start;
}

.previewPlace.below {
  grid-area: below;
}

.previewPlace.end {
  grid-area: end;
}

.watchPagePreview:not(.startColumn) > .start,
.watchPagePreview:not(.endColumn) > .end {
  display: none;
}

.previewPlayer {
  aspect-ratio: 16 / 9;
  border-radius: var(--shape-corner-small);
  flex: 0 1 auto;
  isolation: isolate;
  min-block-size: 40px;
  overflow: hidden;
  position: relative;
}

.previewInfo {
  display: grid;
  gap: 4px;
  padding-block: 2px 4px;
}

.previewInfo .previewLine {
  block-size: 8px;
}

.previewPanel {
  align-items: center;
  background-color: var(--card-bg-color);
  border: 1px solid var(--divider-color);
  border-radius: var(--shape-corner-small);
  box-sizing: border-box;
  display: flex;
  flex: 0 1 34px;
  font-size: 13px;
  gap: 8px;
  min-block-size: 22px;
  min-inline-size: 0;
  padding-inline: 10px;
}

.previewPanel.tall {
  align-items: start;
  flex: 1 1 90px;
  padding-block: 8px;
}

.previewPanel > :first-child {
  color: var(--secondary-text-color);
  flex: none;
}

.previewPanel > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
