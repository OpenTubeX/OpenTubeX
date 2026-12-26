<template>
  <div
    v-if="floating"
    ref="controlsRoot"
    class="phoneTabActionBar capacitorTabSelectionFloating"
    @keydown.esc="onEscape"
  >
    <div
      v-if="showActions"
      v-overlay-scrollbars
      class="capacitorTabSelectionMenu floatingMenu"
      role="group"
      :aria-label="t('More')"
    >
      <button
        v-for="action in menuActions"
        :key="action.name"
        type="button"
        :disabled="busy"
        @click="run(action.name)"
      >
        <FtIcon
          :icon="action.icon"
          aria-hidden="true"
        />
        {{ action.label }}
      </button>
    </div>
    <div
      v-if="count > 0"
      ref="toolbar"
      class="phoneTabActionGroup"
      role="toolbar"
    >
      <button
        v-for="action in toolbarActions"
        :key="action.name"
        type="button"
        class="phoneTabAction"
        :disabled="busy"
        :aria-label="action.label"
        :title="action.label"
        @click="runToolbarAction($event, action.name)"
      >
        <FtIcon
          :icon="action.icon"
          aria-hidden="true"
        />
        <span class="phoneTabActionLabel">{{ action.shortLabel }}</span>
      </button>
      <button
        ref="moreButton"
        type="button"
        class="phoneTabAction"
        :disabled="busy"
        :aria-expanded="showActions"
        @click="showActions ? closeActions() : showActions = true"
      >
        <FtIcon
          :icon="['fas', 'ellipsis-vertical']"
          aria-hidden="true"
        />
        <span class="phoneTabActionLabel">{{ t('More') }}</span>
      </button>
    </div>
    <button
      type="button"
      class="phoneTabAction phoneTabPrimaryAction capacitorTabSelectionFab"
      :disabled="busy || count === 0"
      :aria-label="closeLabel"
      :title="closeLabel"
      @click="actions.closeSelectedTabs()"
    >
      <FtIcon
        :icon="['fas', 'rectangle-xmark']"
        aria-hidden="true"
      />
      <span class="phoneTabActionLabel">{{ t('Close') }}</span>
    </button>
  </div>
  <div
    v-else
    ref="controlsRoot"
    class="capacitorTabSelectionControls"
    tabindex="-1"
    @keydown.esc="onEscape"
  >
    <button
      ref="moreButton"
      type="button"
      :disabled="busy || (count === 0 && !canSelectAll)"
      :aria-expanded="showActions"
      @click="showActions ? closeActions() : showActions = true"
    >
      <FtIcon
        :icon="['fas', 'ellipsis']"
        aria-hidden="true"
      />
      {{ t('More') }}
    </button>
    <button
      type="button"
      :disabled="busy || count === 0"
      @click="actions.closeSelectedTabs()"
    >
      <FtIcon
        :icon="['fas', 'rectangle-xmark']"
        aria-hidden="true"
      />
      {{ closeLabel }}
    </button>
    <button
      type="button"
      :disabled="busy"
      @click="actions.clearSelection()"
    >
      <FtIcon
        :icon="['fas', 'xmark']"
        aria-hidden="true"
      />
      {{ t('Cancel') }}
    </button>
    <div
      v-if="showActions"
      v-overlay-scrollbars
      class="capacitorTabSelectionMenu"
      role="group"
      :aria-label="t('More')"
    >
      <button
        v-if="canSelectAll"
        type="button"
        :disabled="busy"
        @click="selectAll"
      >
        <FtIcon
          :icon="['fas', 'check-double']"
          aria-hidden="true"
        />
        {{ t('Tab Organizer.Select All') }}
      </button>
      <button
        v-for="action in [...primaryActions, ...secondaryActions]"
        :key="action.name"
        type="button"
        :disabled="busy"
        @click="run(action.name)"
      >
        <FtIcon
          :icon="action.icon"
          aria-hidden="true"
        />
        {{ action.label }}
      </button>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePhoneLayout } from '../../composables/usePhoneLayout'

const props = defineProps({
  // The result of `useCapacitorTabActions()`, made reactive
  actions: { type: Object, required: true },
  // The phone header offers Select All, the tablet strip has no room for it.
  canSelectAll: { type: Boolean, default: false },
  // Phones show the actions in a floating toolbar; the tablet tab strip keeps the compact row.
  floating: { type: Boolean, default: false },
})
const emit = defineEmits(['select-all'])
const { t } = useI18n()
const count = computed(() => props.actions.selectedTabIds.size)
const busy = computed(() => props.actions.closingTabs || props.actions.runningSelectionAction)
const showActions = ref(false)
const moreButton = useTemplateRef('moreButton')
const controlsRoot = useTemplateRef('controlsRoot')
const primaryActions = computed(() => [
  { name: 'pin', label: t('Context Menu.Pin Tabs'), shortLabel: t('Tab Organizer.Pin'), icon: ['fas', 'thumbtack'], enabled: props.actions.canPinSelectedTabs },
  { name: 'unpin', label: t('Context Menu.Unpin Tabs'), shortLabel: t('Tab Organizer.Unpin'), icon: ['fas', 'thumbtack-slash'], enabled: props.actions.canUnpinSelectedTabs },
  { name: 'load', label: t('Context Menu.Load Tabs'), shortLabel: t('Tab Organizer.Load'), icon: ['fas', 'download'], enabled: props.actions.canLoadSelectedTabs },
  { name: 'unload', label: t('Context Menu.Unload Tabs'), shortLabel: t('Tab Organizer.Unload'), icon: ['fas', 'right-from-bracket'], enabled: props.actions.canUnloadSelectedTabs },
  { name: 'reload', label: t('Context Menu.Reload Tabs'), shortLabel: t('Tab Organizer.Reload'), icon: ['fas', 'arrows-rotate'], enabled: count.value > 0 },
].filter(action => action.enabled))
const allYoutubeLinks = computed(() => props.actions.selectedTabLinks.every(link => link?.isYouTube))
const secondaryActions = computed(() => [
  {
    name: 'duplicate',
    label: count.value === 1 ? t('Context Menu.Duplicate Tab') : t('Context Menu.Duplicate Multiple Tabs', { count: count.value }, count.value),
    icon: ['fas', 'clone'],
    enabled: count.value > 0,
  },
  {
    name: 'copy-links',
    label: allYoutubeLinks.value
      ? count.value === 1 ? t('Context Menu.Copy YouTube Link') : t('Context Menu.Copy YouTube Links')
      : count.value === 1 ? t('Context Menu.Copy Link') : t('Context Menu.Copy Links'),
    icon: allYoutubeLinks.value ? ['fab', 'youtube'] : ['fas', 'link'],
    enabled: props.actions.canCopySelectedTabLinks,
  },
].filter(action => action.enabled))
// More labeled actions than these don't fit beside More and Close. A large UI scale narrows phones too.
const narrowToolbar = usePhoneLayout('(max-width: 339px)')
const maxToolbarActions = computed(() => narrowToolbar.value ? 2 : 3)
const toolbarActions = computed(() => primaryActions.value.slice(0, maxToolbarActions.value))
const menuActions = computed(() => [...primaryActions.value.slice(maxToolbarActions.value), ...secondaryActions.value])
const toolbar = useTemplateRef('toolbar')
let refocusToolbar = false

function runToolbarAction(event, action) {
  refocusToolbar = event.currentTarget.matches(':focus')
  props.actions.runSelectedTabAction(action)
}

// The running action disables the focused button, and pinning or loading then swaps it
// for its opposite, so return focus to the toolbar once the buttons settle.
watch([primaryActions, busy], async () => {
  await nextTick()
  if (!refocusToolbar || busy.value) return
  refocusToolbar = false
  if (document.activeElement === document.body) {
    toolbar.value?.querySelector('button:enabled')?.focus({ preventScroll: true })
  }
})

// A focused button also goes away when its action moves between the toolbar and More, or no
// longer applies. This runs before the render, while that button still has focus.
watch([toolbarActions, menuActions], async () => {
  if (refocusToolbar || !controlsRoot.value?.contains(document.activeElement)) return
  await nextTick()
  if (document.activeElement === document.body) {
    moreButton.value?.focus({ preventScroll: true })
  }
})

const closeLabel = computed(() => count.value === 1 ? t('Close Tab') : t('Context Menu.Close Multiple Tabs', { count: count.value }, count.value))

async function closeActions() {
  showActions.value = false
  await nextTick()
  if (props.floating && moreButton.value?.disabled) {
    refocusToolbar = true
    return
  }
  const target = moreButton.value?.disabled ? controlsRoot.value : moreButton.value
  target?.focus({ preventScroll: true })
}

function onEscape(event) {
  if (!showActions.value) return
  event.stopPropagation()
  event.preventDefault()
  closeActions()
}

async function run(action) {
  props.actions.runSelectedTabAction(action)
  await closeActions()
}

async function selectAll() {
  emit('select-all')
  await closeActions()
}

watch(count, count => {
  if (props.floating && count === 0) showActions.value = false
})
</script>

<style scoped src="./CapacitorPhoneTabActionBar.css" />
<style scoped>
.capacitorTabSelectionControls {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-inline: 8px;
  background-color: var(--card-bg-color);
}

.capacitorTabSelectionMenu {
  position: absolute;
  z-index: 10;
  inset-block-start: 100%;
  inset-inline-start: 8px;
  display: flex;
  flex-direction: column;
  inline-size: min(280px, calc(100vi - 16px));
  max-block-size: min(360px, 60vb);
  overflow-y: auto;
  padding: 8px;
  border-radius: var(--shape-corner-large);
  background-color: var(--card-bg-color);
  box-shadow: 0 4px 16px var(--primary-shadow-color);
}

button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-block-size: 48px;
  padding-inline: 8px;
  border: 0;
  border-radius: var(--shape-corner-small);
  color: var(--primary-text-color);
  background-color: transparent;
  font: inherit;
  cursor: pointer;
  transition: background-color var(--motion-fast-effects), border-radius var(--motion-fast-spatial);
}

.capacitorTabSelectionMenu.floatingMenu {
  inset-block: auto calc(100% + 8px);
  inset-inline: auto 0;
  box-sizing: border-box;
  max-inline-size: 100%;
  pointer-events: auto;
}

.capacitorTabSelectionMenu button {
  justify-content: flex-start;
  flex: 0 0 auto;
}

button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

button:not(:disabled):is(:hover, :active, :focus-visible) {
  background-color: var(--side-nav-hover-color);
}

button:not(:disabled):active {
  border-radius: var(--shape-corner-extra-small);
}

.capacitorTabSelectionFloating {
  animation: capacitor-tab-selection-enter var(--motion-default-spatial) both;
}

@keyframes capacitor-tab-selection-enter {
  from {
    opacity: 0;
    transform: translateY(24px) scale(0.9);
  }
}

:root[data-reduced-motion='reduce'] .capacitorTabSelectionFloating {
  animation: none;
}
</style>
