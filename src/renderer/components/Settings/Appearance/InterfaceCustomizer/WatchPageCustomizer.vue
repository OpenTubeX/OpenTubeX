<template>
  <div class="watchPageCustomizer">
    <p class="customizerHint">
      {{ IS_CAPACITOR ? t('Settings.Watch Page Layout.Tablet Hint') : t('Settings.Watch Page Layout.Hint') }}
    </p>
    <div class="reorderControls">
      <FtButton
        :label="t('KeyboardShortcutPrompt.Reset to Defaults')"
        :icon="['fas', 'arrow-rotate-left']"
        :disabled="isDefaultWatchPageLayout(layout)"
        theme="secondary"
        @click="store.dispatch('resetSettingToDefault', 'watchPageLayout')"
      />
    </div>

    <!-- The first place stays above the list, so that no panel can go before it. -->
    <div class="placeHeader">
      <h3>{{ placeLabels.start }}</h3>
      <p
        v-if="layout.start.length === 0"
        class="emptyPlace"
      >
        {{ t('Settings.Watch Page Layout.Empty') }}
      </p>
    </div>
    <!-- One list holds the panels of every place and the headings between them,
         so panels can be dragged from one place into another. -->
    <ul
      class="panelList"
      @pointerdown.capture="startDrag"
    >
      <template
        v-for="item in items"
        :key="item.id"
      >
        <li
          v-if="item.place"
          class="placeHeader listItem"
          :data-watch-page-item="item.id"
        >
          <h3>{{ placeLabels[item.place] }}</h3>
          <p
            v-if="layout[item.place].length === 0"
            class="emptyPlace"
          >
            {{ t('Settings.Watch Page Layout.Empty') }}
          </p>
        </li>
        <li
          v-else
          class="panelItem listItem reorderRow"
          :data-watch-page-item="item.id"
        >
          <span
            class="dragHandle"
            aria-hidden="true"
          >
            <FtIcon :icon="['fas', 'grip']" />
          </span>
          <FtIcon
            class="reorderIcon"
            :icon="item.icon"
          />
          <span class="panelLabel">
            <span>
              <bdi>{{ item.label }}</bdi>
              <!-- The space lets the line break before the note. -->
              <template v-if="hiddenPanels.includes(item.id)">
                {{ ' ' }}<span class="panelNote">{{ t('Settings.Subscription Tabs.Hidden') }}</span>
              </template>
            </span>
            <span
              v-if="item.id === 'comments' && layout.below.includes(item.id) && layout.below.length > 1"
              class="panelNote"
            >{{ t('Settings.Watch Page Layout.Comments Last') }}</span>
          </span>
          <div class="itemActions">
            <FtIconButton
              :title="t('Home Page.Move section up', { section: item.label })"
              :disabled="moveWatchPagePanel(layout, item.id, -1) === layout"
              :icon="['fas', 'arrow-up']"
              theme="base-no-default"
              @click="movePanel(item.id, -1)"
            />
            <FtIconButton
              :title="t('Home Page.Move section down', { section: item.label })"
              :disabled="moveWatchPagePanel(layout, item.id, 1) === layout"
              :icon="['fas', 'arrow-down']"
              theme="base-no-default"
              @click="movePanel(item.id, 1)"
            />
          </div>
        </li>
      </template>
    </ul>
    <p
      class="visuallyHidden"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ status }}
    </p>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../../FtButton/FtButton.vue'
import FtIconButton from '../../../FtIconButton/FtIconButton.vue'

import store from '../../../../store/index'
import { saveMoveStep, useGridReorder } from '../../../../composables/useGridReorder'
import {
  getHiddenWatchPagePanels,
  isDefaultWatchPageLayout,
  moveWatchPagePanel,
  WATCH_PAGE_PANELS,
  WATCH_PAGE_PLACES,
  watchPageLayoutFromList,
  watchPageLayoutToList,
} from '../../../../helpers/watchPageLayout'

const IS_CAPACITOR = !!process.env.IS_CAPACITOR

const { locale, t } = useI18n()

const layout = computed(() => store.getters.getWatchPageLayout)
const hiddenPanels = computed(() => getHiddenWatchPagePanels(store.getters))

const placeLabels = computed(() => {
  // The page mirrors its columns in right-to-left languages.
  const rtl = locale.value !== '' && document.body.dir === 'rtl'
  const left = t('Settings.Watch Page Layout.Left of the Video')
  const right = t('Settings.Watch Page Layout.Right of the Video')
  return {
    start: rtl ? right : left,
    below: t('Settings.Watch Page Layout.Below the Video'),
    end: rtl ? left : right,
  }
})

const items = computed(() => watchPageLayoutToList(layout.value).slice(1).map(id => {
  const panel = WATCH_PAGE_PANELS[id]
  if (!panel) return { id, place: id.slice(id.indexOf(':') + 1) }
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  return { id, icon: panel.icon, label: t(panel.labelKey) }
}))

const status = ref('')

/**
 * @param {string} id the moved panel
 * @param {import('../../../../helpers/watchPageLayout').WatchPageLayout} moved
 */
async function saveMove(id, moved) {
  if (!await saveMoveStep(() => store.dispatch('updateWatchPageLayout', moved))) return
  const place = WATCH_PAGE_PLACES.find(place => moved[place].includes(id))
  status.value = t('Home Page.Section moved', {
    section: t('Display Label', {
      label: placeLabels.value[place],
      // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
      value: t(WATCH_PAGE_PANELS[id].labelKey)
    }),
    position: moved[place].indexOf(id) + 1,
    total: moved[place].length,
  })
}

/**
 * @param {string} id
 * @param {1 | -1} step
 */
function movePanel(id, step) {
  const moved = moveWatchPagePanel(layout.value, id, step)
  if (moved !== layout.value) saveMove(id, moved)
}

const { onPointerDown: startDrag } = useGridReorder({
  itemSelector: '.listItem',
  handleSelector: '.dragHandle',
  getId: item => item.dataset.watchPageItem,
  commit: (id, order) => saveMove(id, watchPageLayoutFromList(order)),
})
</script>

<style scoped src="../../../ActionListCustomizer/reorderEditor.css" />

<style scoped>
.watchPageCustomizer {
  inline-size: 100%;
  margin-inline: auto;
  max-inline-size: 720px;
}

.customizerHint {
  color: var(--secondary-text-color);
  margin-block: 0 16px;
  text-align: center;
}

/* Rows measure the same distance to the headings as to each other, so the
   space around a heading is part of it. */
.panelList {
  display: grid;
  gap: 2px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.placeHeader {
  padding-block-end: 6px;
}

.placeHeader.listItem {
  padding-block-start: 18px;
}

.placeHeader h3 {
  color: var(--secondary-text-color);
  font-size: 14px;
  font-weight: 600;
  margin: 0;
  text-transform: uppercase;
}

.emptyPlace {
  border: 1px dashed var(--divider-color);
  border-radius: var(--shape-corner-large-increased);
  color: var(--secondary-text-color);
  margin-block: 8px 0;
  padding: 16px;
  text-align: center;
}

.panelItem:first-child,
.placeHeader + .panelItem {
  border-start-start-radius: var(--shape-corner-large-increased);
  border-start-end-radius: var(--shape-corner-large-increased);
}

.panelItem:last-child,
.panelItem:has(+ .placeHeader) {
  border-end-start-radius: var(--shape-corner-large-increased);
  border-end-end-radius: var(--shape-corner-large-increased);
}

.panelItem.reorderDragged {
  border-radius: var(--shape-corner-large-increased);
}

.panelLabel {
  display: grid;
  gap: 2px;
  padding-block: 8px;
}

.panelNote {
  color: var(--secondary-text-color);
}

.panelLabel > .panelNote {
  font-size: 13px;
}
</style>
