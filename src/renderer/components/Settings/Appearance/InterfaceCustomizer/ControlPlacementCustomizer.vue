<template>
  <div class="controlPlacementCustomizer">
    <div class="placementControls">
      <FtButton
        :label="t('KeyboardShortcutPrompt.Reset to Defaults')"
        :icon="['fas', 'arrow-rotate-left']"
        :disabled="isDefault"
        theme="secondary"
        @click="resetPlacement"
      />
    </div>

    <section
      v-for="section in sections"
      :key="section.id"
      class="placementSection"
      :data-placement-section="section.id"
    >
      <h3>{{ section.label }}</h3>
      <div
        v-if="section.lists.some(list => list.items.length > 0)"
        class="placementLists"
      >
        <!-- The chapters button stays next to the time, so it keeps its place on the control bar. -->
        <ul
          v-for="list in section.lists.filter(list => list.items.length > 0)"
          :key="list.id"
          class="placementList"
          @pointerdown.capture="startDrag"
        >
          <li
            v-for="(item, index) in list.items"
            :key="item.id"
            class="placementItem reorderRow"
            v-bind="{ [section.idAttribute]: item.id }"
            :class="{ unordered: !list.ordered }"
          >
            <span
              v-if="list.ordered"
              class="dragHandle"
              aria-hidden="true"
            >
              <FtIcon :icon="['fas', 'grip']" />
            </span>
            <FtIcon
              class="reorderIcon"
              :icon="item.icon"
            />
            <span>{{ item.label }}</span>
            <div class="itemActions">
              <template v-if="list.ordered">
                <FtIconButton
                  :title="t('Home Page.Move section up', { section: item.label })"
                  :disabled="index === 0"
                  :icon="['fas', 'arrow-up']"
                  theme="base-no-default"
                  @click="moveWithinSection(section, item.id, -1)"
                />
                <FtIconButton
                  :title="t('Home Page.Move section down', { section: item.label })"
                  :disabled="index === list.items.length - 1"
                  :icon="['fas', 'arrow-down']"
                  theme="base-no-default"
                  @click="moveWithinSection(section, item.id, 1)"
                />
              </template>
              <FtIconButton
                v-if="item.higher"
                :title="higherTitle(item)"
                :icon="['fas', 'plus']"
                theme="base-no-default"
                data-placement-action="higher"
                @click="place(item, item.higher)"
              />
              <FtIconButton
                v-if="item.lower"
                :title="lowerTitle(item)"
                :icon="['fas', item.lower === 'hidden' ? 'eye-slash' : 'minus']"
                theme="base-no-default"
                data-placement-action="lower"
                @click="place(item, item.lower)"
              />
            </div>
          </li>
        </ul>
      </div>
      <FtStatusMessage
        v-else
        class="emptyState"
        compact
        tone="neutral"
        :icon="['fas', 'list']"
        :message="t('Settings.Control Bar.Empty')"
      />
    </section>

    <p
      class="reorderStatus visuallyHidden"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ reorderStatus }}
    </p>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../../FtButton/FtButton.vue'
import FtIconButton from '../../../FtIconButton/FtIconButton.vue'
import FtStatusMessage from '../../../FtStatusMessage/FtStatusMessage.vue'

import store from '../../../../store/index'
import { DEFAULT_SETTINGS } from '../../../../store/modules/settings'
import { getControlBarButtonDefinitions, replaceShownControlBarButtons } from '../../../../helpers/controlBarButtons'
import { getPlayerMenuControlDefinitions, normalizeHiddenPlayerMenuControls } from '../../../../helpers/playerMenuControls'
import { saveMoveStep, useGridReorder } from '../../../../composables/useGridReorder'
import { moveItemByVisibleOffset } from '../../../../../orderedItems'

const { t } = useI18n()

const barDefinitions = new Map(getControlBarButtonDefinitions().map(control => [control.id, control]))
const menuDefinitions = new Map(getPlayerMenuControlDefinitions().map(control => [control.id, control]))
const placementKeys = ['controlBarButtons', 'playerMenuControls', 'hiddenPlayerMenuControls']

const barButtons = computed(() => store.getters.getControlBarButtons)
const menuOrder = computed(() => store.getters.getPlayerMenuControls)
// The getter leaves out controls on the control bar, but they keep their saved
// state, which decides where they go when they leave the control bar.
const hiddenControls = computed(() => normalizeHiddenPlayerMenuControls(store.state.settings.hiddenPlayerMenuControls))

/** @param {string} id */
function isShownInMenu(id) {
  return !hiddenControls.value.includes(id)
}

/**
 * Each control moves one section up or down, skipping the sections it has no
 * place in: the fullscreen button has no menu entry, and most menu controls
 * have no control bar button.
 * @param {string} id
 * @param {'bar' | 'menu' | 'hidden'} placement
 */
function createItem(id, placement) {
  const { labelKey, icon, required } = barDefinitions.get(id) ?? menuDefinitions.get(id)
  const places = ['bar', 'menu', 'hidden'].filter(place => (
    place === placement ||
    (place === 'bar' && barDefinitions.has(id)) ||
    (place === 'menu' && menuDefinitions.has(id)) ||
    (place === 'hidden' && !required)
  ))
  const index = places.indexOf(placement)
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  return { id, icon, label: t(labelKey), higher: places[index - 1], lower: places[index + 1] }
}

/**
 * The editor only places controls. Controls of features that are turned off
 * in the player settings have nothing to place, so they are left out.
 * @param {string} id
 */
function isAvailable(id) {
  const definition = menuDefinitions.get(id)
  if (definition?.settingKey) return store.state.settings[definition.settingKey] !== !!definition.inverted
  return id !== 'voiceOverTranslation' || store.getters.getUseVoiceOverTranslation
}

/** @param {string} id */
function isOnBar(id) {
  return barButtons.value.includes(id) && isAvailable(id)
}

/** @param {string} id */
function isInMenu(id) {
  return menuDefinitions.has(id) && isAvailable(id) && !barButtons.value.includes(id)
}

const menuControls = computed(() => menuOrder.value.filter(id => isInMenu(id) && isShownInMenu(id)))

const reorderStatus = ref('')

/** @param {string[]} items */
function updateBarButtons(items) {
  return store.dispatch('updateControlBarButtons', replaceShownControlBarButtons(store.state.settings.controlBarButtons, items))
}

async function moveWithinSection(section, id, offset) {
  // The ordered list is a section's last one.
  const { items } = section.lists.at(-1)
  const index = items.findIndex(item => item.id === id)
  const reordered = moveItemByVisibleOffset(section.order, items.map(item => item.id), id, offset)
  if (reordered === section.order || !await saveMoveStep(() => section.update(reordered))) return
  reorderStatus.value = t('Home Page.Section moved', {
    section: items[index].label,
    position: index + offset + 1,
    total: items.length,
  })
}

const { onPointerDown: startDrag } = useGridReorder({
  itemSelector: '.placementItem',
  handleSelector: '.dragHandle',
  getId: row => row.dataset.controlBarButtonId ?? row.dataset.playerMenuControlId,
  commit: (id, _order, offset) => moveWithinSection(sections.value[barButtons.value.includes(id) ? 0 : 1], id, offset),
})

const sections = computed(() => {
  const barItems = barButtons.value.filter(isOnBar).map(id => createItem(id, 'bar'))
  return [
    {
      id: 'bar',
      label: t('Settings.Control Bar.Title'),
      idAttribute: 'data-control-bar-button-id',
      lists: [
        // The chapters button stays next to the time, so it has no order.
        { id: 'fixed', items: barItems.filter(item => item.id === 'chapters'), ordered: false },
        { id: 'ordered', items: barItems.filter(item => item.id !== 'chapters'), ordered: true },
      ],
      order: barButtons.value,
      update: updateBarButtons,
    },
    {
      id: 'menu',
      label: t('Settings.Interface Customizer.Player Menu'),
      idAttribute: 'data-player-menu-control-id',
      lists: [{ id: 'ordered', items: menuControls.value.map(id => createItem(id, 'menu')), ordered: true }],
      order: menuOrder.value,
      update: items => store.dispatch('updatePlayerMenuControls', items),
    },
    {
      id: 'hidden',
      label: t('Settings.Control Bar.Hidden'),
      idAttribute: 'data-hidden-control-id',
      lists: [{
        id: 'unordered',
        items: [
          ...menuOrder.value.filter(id => isInMenu(id) && !isShownInMenu(id)),
          ...[...barDefinitions.keys()].filter(id => !menuDefinitions.has(id) && !barButtons.value.includes(id)),
        ].map(id => createItem(id, 'hidden')),
        ordered: false,
      }],
    },
  ]
})

/**
 * @param {string} id
 * @param {boolean} shown
 */
function setShownInMenu(id, shown) {
  const hidden = hiddenControls.value.filter(hiddenId => hiddenId !== id)
  return store.dispatch('updateHiddenPlayerMenuControls', shown ? hidden : [...hidden, id])
}

/**
 * @param {{ id: string }} item
 * @param {'bar' | 'menu' | 'hidden'} placement
 */
async function place({ id }, placement) {
  const onBar = barButtons.value.includes(id)
  if (placement === 'bar') {
    await updateBarButtons([...barButtons.value, id])
  } else if (onBar) {
    await updateBarButtons(barButtons.value.filter(barId => barId !== id))
  }
  // A control leaving the control bar returns to the menu.
  const shown = placement !== 'hidden'
  if (menuDefinitions.has(id) && isShownInMenu(id) !== shown) await setShownInMenu(id, shown)
}

function lowerTitle(item) {
  return item.lower === 'menu'
    ? t('Settings.Control Bar.Move to Player Menu', { control: item.label })
    : t('Settings.Control Bar.Hide', { control: item.label })
}

function higherTitle(item) {
  return item.higher === 'bar'
    ? t('Settings.Control Bar.Move to Control Bar', { control: item.label })
    : t('Settings.Control Bar.Move to Player Menu', { control: item.label })
}

const isDefault = computed(() => placementKeys.every(key => (
  JSON.stringify(store.state.settings[key]) === JSON.stringify(DEFAULT_SETTINGS[key])
)))

async function resetPlacement() {
  for (const key of placementKeys) {
    await store.dispatch('resetSettingToDefault', key)
  }
}
</script>

<style scoped src="../../../ActionListCustomizer/reorderEditor.css" />

<style scoped>
.controlPlacementCustomizer {
  display: flex;
  flex-direction: column;
  gap: 20px;
  inline-size: 100%;
  margin-inline: auto;
  max-inline-size: 720px;
}

.placementControls {
  display: flex;
  justify-content: center;
}

.placementSection h3 {
  color: var(--secondary-text-color);
  font-size: 14px;
  font-weight: 600;
  margin-block: 0 8px;
  text-transform: uppercase;
}

.placementLists,
.placementList {
  display: grid;
  gap: 2px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.placementList:first-child > .placementItem:first-child {
  border-start-start-radius: var(--shape-corner-large-increased);
  border-start-end-radius: var(--shape-corner-large-increased);
}

.placementList:last-child > .placementItem:last-child {
  border-end-start-radius: var(--shape-corner-large-increased);
  border-end-end-radius: var(--shape-corner-large-increased);
}

.placementItem.reorderDragged {
  border-radius: var(--shape-corner-large-increased);
}

.placementItem.unordered {
  grid-template-columns: 24px minmax(0, 1fr) auto;
  padding-inline-start: 16px;
}

.emptyState {
  margin-block: 8px;
}
</style>
