<template>
  <Transition name="phone-tab-menu">
    <div
      v-if="props.open"
      class="phoneTabMenuLayer"
    >
      <!-- Escape on the menu closes it from the keyboard. -->
      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
      <div
        class="phoneTabMenuBackdrop"
        @click="emit('close')"
      />
      <!-- Back closes the menu before the organizer because of the escape scope. -->
      <div
        :id="props.id"
        ref="menuRef"
        v-overlay-scrollbars
        class="phoneTabMenu"
        role="menu"
        tabindex="-1"
        data-settings-escape-scope
        :aria-label="t('More')"
        @keydown.esc.prevent.stop="emit('close')"
        @keydown.tab="trapTabKey($event, menuRef)"
        @keydown.up.prevent="moveFocus(-1)"
        @keydown.down.prevent="moveFocus(1)"
      >
        <button
          v-for="item in props.items"
          :key="item.label"
          type="button"
          role="menuitem"
          class="menuAction phoneTabMenuAction"
          :class="{ dangerAction: item.danger }"
          :disabled="item.disabled"
          @click="run(item)"
        >
          <FtIcon :icon="item.icon" />
          <span>{{ item.label }}</span>
        </button>
      </div>
    </div>
  </Transition>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { trapTabKey } from '../../helpers/focusTrap'

const props = defineProps({
  id: { type: String, required: true },
  open: { type: Boolean, default: false },
  // Objects with label, icon, run, and optionally danger and disabled
  items: { type: Array, required: true },
})
const emit = defineEmits(['close'])
const { t } = useI18n()
const menuRef = useTemplateRef('menuRef')

/** @param {{ run: () => void }} item */
function run(item) {
  emit('close')
  item.run()
}

/** @param {1 | -1} step */
function moveFocus(step) {
  const buttons = [...menuRef.value.querySelectorAll('button:enabled')]
  const index = buttons.indexOf(document.activeElement)
  const next = index === -1 && step === -1 ? -1 : index + step
  buttons.at(next % buttons.length).focus()
}

watch(() => props.open, async open => {
  if (!open) return
  await nextTick()
  menuRef.value?.focus({ preventScroll: true })
})
</script>

<style scoped src="../menuAction.css" />
<style scoped>
.phoneTabMenuLayer {
  position: absolute;
  inset: 0;
  z-index: 3;
}

.phoneTabMenuBackdrop {
  position: absolute;
  inset: 0;
}

/* Covers its button in the corner, like the menus of mobile browsers. */
.phoneTabMenu {
  position: absolute;
  inset-block-start: 8px;
  inset-inline-end: 8px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  min-inline-size: 240px;
  max-inline-size: calc(100% - 16px);
  max-block-size: calc(100% - 16px);
  padding: 8px;
  overflow: hidden auto;
  overscroll-behavior: contain;
  border: 1px solid color-mix(in srgb, var(--border-color) 55%, transparent);
  border-radius: var(--shape-corner-extra-large);
  outline: 0;
  color: var(--primary-text-color);
  background-color: color-mix(in srgb, var(--card-bg-color) 96%, var(--bg-color));
  box-shadow: 0 12px 32px rgb(0 0 0 / 34%);
}

.phoneTabMenuAction {
  flex: 0 0 auto;
  gap: 16px;
  min-block-size: 48px;
  font-size: 16px;
}

.phoneTabMenuAction > .ft-icon {
  inline-size: 24px;
  font-size: 22px;
}

.phoneTabMenuAction:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.phoneTabMenuAction.dangerAction,
.phoneTabMenuAction.dangerAction > .ft-icon {
  color: var(--error-text-color);
}

.phone-tab-menu-enter-from .phoneTabMenu {
  opacity: 0;
  transform: scale(0.92);
}

.phone-tab-menu-enter-active .phoneTabMenu {
  transform-origin: top right;
  transition: opacity var(--motion-default-effects), transform var(--motion-default-spatial);
}

.phone-tab-menu-enter-active .phoneTabMenu:dir(rtl) {
  transform-origin: top left;
}

/* Taps during the exit already reach the organizer. */
.phone-tab-menu-leave-active {
  pointer-events: none;
  transition: opacity var(--motion-fast-effects);
}

.phone-tab-menu-leave-to {
  opacity: 0;
}
</style>
