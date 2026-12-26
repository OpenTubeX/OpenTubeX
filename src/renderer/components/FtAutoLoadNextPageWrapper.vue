<template>
  <div
    ref="root"
    class="ft-auto-load-next-page-wrapper"
  >
    <div
      v-visibility="observeVisibilityOptions"
    >
      <!--
        Dummy element to be observed by Intersection Observer
      -->
    </div>
    <FtLoader
      v-if="loading || (generalAutoLoadMorePaginatedItemsEnabled && !paused)"
      :label="$t('Global.Loading More')"
      compact
      :tab-loading-indicator="false"
    />
    <slot v-else>
      <button
        type="button"
        class="getNextPage"
        @click="emit('load-next-page')"
      >
        <FtIcon :icon="['fas', 'magnifying-glass']" /> {{ $t('Search Filters.Fetch more results') }}
      </button>
    </slot>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { vVisibility } from '../directives/vVisibility.js'

import FtLoader from './FtLoader/FtLoader.vue'
import store from '../store/index'

const props = defineProps({
  loading: {
    type: Boolean,
    default: false
  },
  /** Shows the slot and waits for it to request the next page, even with automatic loading enabled */
  paused: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['load-next-page'])

const root = useTemplateRef('root')
/** Whether the slot had the focus when the loader replaced it */
let hadFocus = false

// Runs before the loader replaces the slot, and gives the focus back to the slot once it is back
watch(() => props.loading, async (loading) => {
  if (loading) {
    hadFocus = root.value?.contains(document.activeElement) ?? false
    return
  }
  if (!hadFocus) return
  hadFocus = false
  await nextTick()
  if (document.activeElement && document.activeElement !== document.body) return
  root.value?.querySelector('button, [href], [tabindex]:not([tabindex="-1"])')?.focus()
})

/** @type {import('vue').ComputedRef<boolean>} */
const generalAutoLoadMorePaginatedItemsEnabled = computed(() => {
  return store.getters.getGeneralAutoLoadMorePaginatedItemsEnabled
})

const observeVisibilityOptions = computed(() => {
  if (generalAutoLoadMorePaginatedItemsEnabled.value && !props.paused) {
    return {
      callback: (isVisible, _entry) => {
        // This is also fired when **hidden**
        // No point doing anything if not visible
        if (isVisible) {
          emit('load-next-page')
        }
      },
      intersection: {
        // Only when it intersects with N% above bottom
        rootMargin: '0% 0% 0% 0%',
      },
    }
  } else {
    return false
  }
})
</script>

<style scoped>
/* The radius is half the minimum height rather than full, so the press morph is
   smooth. */
.getNextPage {
  box-sizing: border-box;
  inline-size: 100%;
  min-block-size: 48px;
  margin-block-start: 16px;
  padding: 12px;
  border: 0;
  border-radius: calc(24px * var(--ui-roundness));
  background-color: var(--search-bar-color);
  backdrop-filter: var(--search-bar-blur, none);
  color: inherit;
  font: inherit;
  line-height: 1.5;
  text-align: center;
  cursor: pointer;
  transition: background-color var(--motion-fast-effects), border-radius var(--motion-fast-spatial);
}

.getNextPage:hover,
.getNextPage:focus {
  background-color: var(--side-nav-hover-color);
  color: var(--side-nav-hover-text-color);
}

.getNextPage:active {
  border-radius: var(--shape-corner-medium);
}
</style>
