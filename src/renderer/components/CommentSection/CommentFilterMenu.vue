<template>
  <div
    class="commentFilterMenuAnchor"
    @focusout="handleFocusout"
    @keydown.esc.stop.prevent="closeAndFocusTrigger"
  >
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
        aria-hidden="true"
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
            type="button"
            class="panelMenuItem"
            role="checkbox"
            :aria-checked="searchOpen"
            @click="emit('toggle-search')"
          >
            <span
              class="panelMenuIcon"
              aria-hidden="true"
            >
              <FtIcon :icon="['fas', 'magnifying-glass']" />
            </span>
            <span>{{ $t('Comments.Search loaded comments') }}</span>
            <FtIcon
              v-if="searchOpen"
              :icon="['fas', 'check']"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="panelMenuItem"
            role="checkbox"
            :aria-checked="creatorCommentsOnly"
            @click="emit('toggle-creator')"
          >
            <span
              class="panelMenuIcon"
              aria-hidden="true"
            >
              <FtRetryImage
                v-if="channelThumbnail"
                :fallback-icon="['fas', 'circle-user']"
                :src="channelThumbnail"
                class="commentCreatorFilterAvatar"
              />
              <FtIcon
                v-else
                :icon="['fas', 'circle-user']"
              />
            </span>
            <span>{{ $t('Comments.From creator') }}</span>
            <FtIcon
              v-if="creatorCommentsOnly"
              :icon="['fas', 'check']"
              aria-hidden="true"
            />
          </button>
          <button
            v-if="canFilterOwnComments"
            type="button"
            class="panelMenuItem"
            role="checkbox"
            :aria-checked="ownCommentsOnly"
            @click="emit('toggle-own')"
          >
            <span
              class="panelMenuIcon"
              aria-hidden="true"
            >
              <FtRetryImage
                v-if="accountThumbnail"
                :fallback-icon="['fas', 'circle-user']"
                :src="accountThumbnail"
                class="commentCreatorFilterAvatar"
              />
              <FtIcon
                v-else
                :icon="['fas', 'circle-user']"
              />
            </span>
            <span>{{ $t('Comments.From you') }}</span>
            <FtIcon
              v-if="ownCommentsOnly"
              :icon="['fas', 'check']"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="panelMenuItem"
            role="checkbox"
            :aria-checked="timestampCommentsOnly"
            @click="emit('toggle-timestamps')"
          >
            <span
              class="panelMenuIcon"
              aria-hidden="true"
            >
              <FtIcon :icon="['fas', 'clock']" />
            </span>
            <span>{{ $t('Comments.Contains timestamps') }}</span>
            <FtIcon
              v-if="timestampCommentsOnly"
              :icon="['fas', 'check']"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
    </component>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, useTemplateRef, watch } from 'vue'

import FtRetryImage from '../FtRetryImage.vue'
import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'

const props = defineProps({
  open: {
    type: Boolean,
    required: true
  },
  fullscreen: {
    type: Boolean,
    default: false
  },
  channelThumbnail: {
    type: String,
    default: ''
  },
  creatorCommentsOnly: {
    type: Boolean,
    required: true
  },
  // Shown when signed in to YouTube.
  canFilterOwnComments: {
    type: Boolean,
    default: false
  },
  accountThumbnail: {
    type: String,
    default: ''
  },
  ownCommentsOnly: {
    type: Boolean,
    default: false
  },
  timestampCommentsOnly: {
    type: Boolean,
    required: true
  },
  searchOpen: {
    type: Boolean,
    required: true
  }
})

const phoneLayout = usePhoneLayout()
const trigger = useTemplateRef('trigger')
const menu = useTemplateRef('menu')
const menuContent = useTemplateRef('menuContent')
const hasActiveFilters = computed(() => {
  return props.searchOpen || props.creatorCommentsOnly || props.ownCommentsOnly || props.timestampCommentsOnly
})
const emit = defineEmits([
  'update:open',
  'toggle-search',
  'toggle-creator',
  'toggle-own',
  'toggle-timestamps'
])

// Short phone layouts scroll the filters; keep the offset valid when the sheet grows
const menuResizeObserver = new ResizeObserver(() => {
  if (phoneLayout.value) clampOverlayScrollTop(menu.value, menuContent.value)
})

watch(menu, (element) => {
  menuResizeObserver.disconnect()
  if (element) {
    menuResizeObserver.observe(element)
    menuResizeObserver.observe(menuContent.value)
  }
})

onBeforeUnmount(() => menuResizeObserver.disconnect())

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

defineExpose({ focusTrigger })
</script>

<style scoped src="./CommentSection.css" />
