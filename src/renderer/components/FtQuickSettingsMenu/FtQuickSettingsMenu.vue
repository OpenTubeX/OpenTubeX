<template>
  <div
    class="quickSettings"
    :class="{ quickSettingsPreview: preview }"
  >
    <span
      v-if="preview"
      class="previewProfileTrigger"
      aria-hidden="true"
      :style="{ background: activeProfile.bgColor, color: getProfileTextColor(activeProfile) }"
    >
      <FtProfileIcon
        class="profileInitial"
        :profile="activeProfile"
        :fallback="activeProfileInitial"
      />
    </span>
    <button
      v-else
      ref="triggerRef"
      type="button"
      class="profileTrigger"
      data-tutorial="quick-settings"
      data-hold-menu
      :aria-label="triggerLabel"
      :title="triggerLabel"
      :aria-expanded="menuOpen"
      :aria-controls="id"
      :style="{ background: activeProfile.bgColor, color: getProfileTextColor(activeProfile) }"
      @click="toggleMenu"
      @contextmenu.stop.prevent="openAlternateMenu"
      @mousedown="handleTriggerMouseDown"
      @keydown.esc.stop="closeMenu"
    >
      <FtProfileIcon
        class="profileInitial"
        :profile="activeProfile"
        :fallback="activeProfileInitial"
      />
      <FtIcon
        v-if="musicMode"
        class="musicModeIndicator"
        :icon="['fas', 'headphones']"
        aria-hidden="true"
      />
    </button>

    <FtQuickSettingsMenuPanel
      v-if="menuRendered || preview"
      :id="id"
      :open="menuOpen"
      :profile-panel-open="profilePanelOpen"
      :focus-request="focusRequest"
      :compact-header="compactHeader"
      :header-actions-overflow="headerActionsOverflow"
      :preview="preview"
      :consume-mouse-down-on-trigger="consumeMouseDownOnTrigger"
      @close="closeMenu"
      @close-for-action="closeMenuForAction"
      @closed="handlePanelClosed"
      @update:profile-panel-open="profilePanelOpen = $event"
    >
      <template #overflow-actions="slotProps">
        <slot
          name="overflow-actions"
          v-bind="slotProps"
        />
      </template>
    </FtQuickSettingsMenuPanel>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, defineAsyncComponent, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtProfileIcon from '../FtProfileIcon/FtProfileIcon.vue'
import store from '../../store/index'
import { getProfileTextColor } from '../../helpers/colors'
import { translateProfileName } from '../../helpers/profileSwitching'
import { getFirstCharacter } from '../../helpers/strings'
import { whenStartupSplashHidden } from '../../helpers/startupSplash'

const loadQuickSettingsMenuPanel = () => import('./FtQuickSettingsMenuPanel.vue')
const FtQuickSettingsMenuPanel = defineAsyncComponent(loadQuickSettingsMenuPanel)

const props = defineProps({
  compactHeader: { type: Boolean, default: false },
  headerActionsOverflow: { type: Boolean, default: false },
  // Renders the open menu inline for the interface customizer.
  preview: { type: Boolean, default: false }
})

if (!props.preview) {
  whenStartupSplashHidden(() => {
    loadQuickSettingsMenuPanel().catch(() => {})
  })
}

const { locale, t } = useI18n()
const id = useId()
const triggerRef = useTemplateRef('triggerRef')

const menuOpen = ref(false)
const menuRendered = ref(false)
const profilePanelOpen = ref(false)
const focusRequest = ref(0)
let mouseDownOnTrigger = false

const activeProfile = computed(() => store.getters.getActiveProfile)
const musicModeTabId = computed(() => store.getters.getActiveTabId ?? 'web')
const musicMode = computed(() => store.getters.getTabMusicMode(musicModeTabId.value))
const openProfileListFirst = computed(() => store.getters.getOpenProfileListFirst)
const triggerLabel = computed(() => {
  const label = openProfileListFirst.value ? t('Profile.Profile Select') : t('Settings.Quick Settings.Quick Settings')
  return musicMode.value ? `${label} — ${t('Video.Player.Music Mode')}` : label
})

const activeProfileInitial = computed(() => activeProfile.value?.name
  ? getFirstCharacter(translateProfileName(activeProfile.value, t), locale.value)
  : '')

function toggleMenu() {
  menuOpen.value = !menuOpen.value
  if (menuOpen.value) {
    profilePanelOpen.value = openProfileListFirst.value
    menuRendered.value = true
  }
}

function openAlternateMenu() {
  profilePanelOpen.value = !openProfileListFirst.value
  menuOpen.value = true
  menuRendered.value = true
  focusRequest.value++
}

function handleTriggerMouseDown(event) {
  if (event.button === 0 && menuOpen.value) {
    mouseDownOnTrigger = true
  }
}

function consumeMouseDownOnTrigger() {
  if (!mouseDownOnTrigger) return false
  mouseDownOnTrigger = false
  return true
}

function closeMenu() {
  menuOpen.value = false
  triggerRef.value?.focus()
}

function closeMenuForAction() {
  menuOpen.value = false
}

function handlePanelClosed() {
  menuOpen.value = false
  menuRendered.value = false
  profilePanelOpen.value = false
}
</script>

<style scoped src="./FtQuickSettingsMenu.css" />
