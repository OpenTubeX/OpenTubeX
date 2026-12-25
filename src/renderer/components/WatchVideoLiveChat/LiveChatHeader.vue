<template>
  <!-- A phone sheet shows the header in its own title bar. -->
  <Teleport
    :to="phonePanelHeader || 'body'"
    :disabled="fullscreen || !phonePanelHeader"
  >
    <header
      :key="fullscreen ? 'dock' : 'card'"
      :class="fullscreen ? 'fullscreenDockHeader liveChatDockHeader' : 'titleContainer'"
    >
      <component
        :is="fullscreen ? 'h3' : 'h4'"
        :class="{ title: !fullscreen }"
      >
        <FtIcon
          v-if="fullscreen || phonePanelHeader"
          :class="fullscreen ? 'liveChatDockTitleIcon' : 'phonePanelTitleIcon'"
          :icon="['fas', 'message']"
          aria-hidden="true"
        />{{ title }}
        <slot name="title" />
      </component>
      <div
        ref="actions"
        :class="fullscreen ? 'liveChatDockActions' : 'liveChatActions'"
        @keydown.esc="closeSettingsMenu"
      >
        <button
          type="button"
          :class="[actionClass, { active: settingsMenuOpen }]"
          :aria-label="t('Video.Live Chat Settings')"
          :title="t('Video.Live Chat Settings')"
          :aria-expanded="String(settingsMenuOpen)"
          @click="settingsMenuOpen = !settingsMenuOpen"
        >
          <FtIcon :icon="['fas', 'sliders']" />
        </button>
        <a
          v-if="popoutUrl"
          :href="popoutUrl"
          :aria-label="t('Video.Popout Live Chat')"
          :title="t('Video.Popout Live Chat')"
          target="_blank"
          :class="actionClass"
        >
          <FtIcon :icon="['fas', 'arrow-up-right-from-square']" />
        </a>
        <button
          v-if="fullscreen || !phonePanelHeader"
          type="button"
          :class="actionClass"
          :aria-label="closeTitle"
          :title="closeTitle"
          @click="emit('close')"
        >
          <FtIcon :icon="['fas', 'xmark']" />
        </button>
        <div
          v-if="settingsMenuOpen"
          class="liveChatSettingsMenu panelMenu"
        >
          <slot />
        </div>
      </div>
    </header>
  </Teleport>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, inject, onBeforeUnmount, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { listenForOutsidePress } from '../../helpers/outsidePress'

const props = defineProps({
  title: { type: String, required: true },
  closeTitle: { type: String, required: true },
  popoutUrl: { type: String, default: '' },
  /** Whether the chat is docked over a fullscreen player */
  fullscreen: { type: Boolean, default: false }
})

const emit = defineEmits(['close'])

const { t } = useI18n()
const phonePanelHeader = inject('phonePanelHeader', null)
const actionClass = computed(() => props.fullscreen ? 'fullscreenDockClose' : 'liveChatActionButton')
const settingsMenuOpen = ref(false)

/**
 * Escape closes an open settings menu without also closing the sheet or
 * leaving fullscreen. Otherwise it keeps its usual meaning.
 * @param {KeyboardEvent} event
 */
function closeSettingsMenu(event) {
  if (!settingsMenuOpen.value) return
  event.stopPropagation()
  event.preventDefault()
  settingsMenuOpen.value = false
}

const actions = useTemplateRef('actions')
// Fullscreen docks stop pointer events from bubbling, so capture them first.
onBeforeUnmount(listenForOutsidePress(event => {
  if (!actions.value?.contains(event.target)) settingsMenuOpen.value = false
}, true))
</script>

<style scoped src="./chatActionButton.css" />
<style scoped src="./LiveChatHeader.css" />
