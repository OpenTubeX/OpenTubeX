<template>
  <div
    class="commentFilterMenuAnchor"
    @mousedown.prevent="focusPressedButton"
    @focusout="handleFocusout"
    @keydown.esc.stop.prevent="closeAndFocusTrigger"
  >
    <!-- WebKit takes the focus away on a press instead of moving it to the
         button, which would close the menu before the click. -->
    <button
      ref="trigger"
      type="button"
      class="commentFilterTrigger"
      :class="[
        fullscreen ? 'fullscreenCommentAction' : 'commentHeaderIconAction',
        { active: hasActiveFilters }
      ]"
      :aria-label="$t('Comments.Filter loaded comments')"
      :title="$t('Comments.Filter loaded comments')"
      aria-haspopup="dialog"
      :aria-expanded="String(open)"
      @click="emit('update:open', !open)"
    >
      <FtIcon
        :icon="['fas', 'filter']"
      />
    </button>
    <!-- Phones show the filters in a bottom sheet. -->
    <component
      :is="phoneLayout ? FtMobileSheet : 'div'"
      v-if="open"
      v-bind="phoneLayout
        ? { title: $t('Comments.Comment filters'), bottom: true }
        : { class: ['commentFilterMenu panelMenu', { fullscreenCommentFilterMenu: fullscreen }], role: 'dialog', 'aria-label': $t('Comments.Comment filters') }"
      @close="emit('update:open', false)"
    >
      <div
        ref="menu"
        v-overlay-scrollbars="phoneLayout"
        data-scrollbar-always-visible
        class="commentFilterOptions"
        :class="{ commentFilterSheet: phoneLayout }"
      >
        <div
          ref="menuContent"
          class="commentFilterOptionsContent"
        >
          <button
            v-for="filter in filters"
            :key="filter.key"
            type="button"
            class="panelMenuItem"
            role="checkbox"
            :aria-checked="filter.active"
            @click="filter.toggle()"
          >
            <span
              class="panelMenuIcon"
              aria-hidden="true"
            >
              <FtRetryImage
                v-if="filter.thumbnail"
                :fallback-icon="['fas', filter.icon]"
                :src="filter.thumbnail"
                class="commentCreatorFilterAvatar"
              />
              <FtIcon
                v-else
                :icon="['fas', filter.icon]"
              />
            </span>
            <span>{{ filter.label }}</span>
            <FtIcon
              v-if="filter.active"
              :icon="['fas', 'check']"
            />
          </button>
        </div>
      </div>
    </component>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, useTemplateRef, watch } from 'vue'

import FtRetryImage from '../FtRetryImage.vue'
import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useScrollClamp } from '../../composables/useScrollClamp'

const props = defineProps({
  open: {
    type: Boolean,
    required: true
  },
  fullscreen: {
    type: Boolean,
    default: false
  },
  /** @type {import('vue').PropType<{ key: string, label: string, icon: string, thumbnail?: string, active: boolean, toggle: () => void }[]>} */
  filters: {
    type: Array,
    required: true
  }
})

const phoneLayout = usePhoneLayout()
const trigger = useTemplateRef('trigger')
const menu = useTemplateRef('menu')
const menuContent = useTemplateRef('menuContent')
const hasActiveFilters = computed(() => props.filters.some(filter => filter.active))
const emit = defineEmits(['update:open'])

// Short phone layouts scroll the filters; keep the offset valid when the sheet grows
useScrollClamp(menu, menuContent, { enabled: phoneLayout })

watch(() => props.open, (open) => {
  if (open) {
    nextTick(() => menu.value?.querySelector('button')?.focus())
  }
})

function handleFocusout(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) {
    emit('update:open', false)
  }
}

function closeAndFocusTrigger() {
  emit('update:open', false)
  nextTick(() => trigger.value?.focus())
}

function focusTrigger() {
  trigger.value?.focus()
}

/** @param {MouseEvent} event */
function focusPressedButton(event) {
  event.target.closest('button')?.focus()
}

defineExpose({ focusTrigger })
</script>

<style scoped src="./CommentHeaderAction.css" />
<style scoped src="./CommentFilterMenu.css" />
