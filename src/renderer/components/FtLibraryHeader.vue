<template>
  <div class="libraryHeader">
    <div class="headingRow">
      <slot name="title" />
      <div
        v-if="canSearch || (count > 0 && $slots.filters)"
        v-overlay-scrollbars
        class="libraryControls"
      >
        <FtButton
          v-if="canSearch"
          ref="searchButton"
          :aria-label="searchLabel"
          :title="expanded ? $t('Close') : searchLabel"
          :aria-expanded="expanded"
          :aria-controls="expanded ? searchId : null"
          :selected="expanded"
          :icon="['fas', expanded ? 'xmark' : 'magnifying-glass']"
          @click="expanded ? closeSearch() : openSearch()"
        />
        <slot name="filters" />
        <div
          v-if="count > 1"
          ref="sortControl"
          class="sortControl"
          @focusout="restoreSortFocus"
        >
          <FtSelect
            class="headerSortSelect"
            :placeholder="$t('Global.Sort By')"
            :value="sortBy"
            :select-names="sortNames"
            :select-values="sortValues"
            :icon="sortIcon"
            @change="emit('sort', $event)"
          />
          <FtIconButton
            ref="sortButton"
            class="sortButton"
            dropdown-class="librarySortMenu"
            :title="$t('Global.Sort By')"
            :icon="sortIcon"
            theme="secondary"
            dropdown-portal
            :dropdown-options="options"
            :mobile-actions="mobileActions"
            @click="emit('sort', $event)"
          />
        </div>
      </div>
      <slot name="actions" />
    </div>
    <div
      v-if="expanded"
      :id="searchId"
      class="librarySearch"
      @keydown.esc="handleEscape"
    >
      <div class="librarySearchField">
        <FtInput
          ref="searchBar"
          input-type="search"
          variant="rounded"
          :label="searchLabel"
          :placeholder="searchLabel"
          :icon="['fas', 'magnifying-glass']"
          :value="query"
          :maxlength="maxlength"
          :show-action-button="false"
          v-bind="searchInputProps"
          @input="emit('input', $event)"
          @click="emit('submit', $event)"
        />
        <slot name="searchStatus" />
      </div>
      <slot name="searchOptions" />
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, useId, useTemplateRef, watch } from 'vue'
import store from '../store'
import { useLocalSearch } from '../composables/useLocalSearch'
import { useSortMenu } from '../composables/useSortMenu'
import { getIconForSortPreference } from '../helpers/utils'
import FtButton from './FtButton/FtButton.vue'
import FtIconButton from './FtIconButton/FtIconButton.vue'
import FtSelect from './FtSelect/FtSelect.vue'
import FtInput from './FtInput/FtInput.vue'

const props = defineProps({
  count: { type: Number, required: true },
  searchLabel: { type: String, required: true },
  query: { type: String, required: true },
  maxlength: { type: Number, default: null },
  // Offers search however few items there are, such as when it also adds them
  searchable: { type: Boolean, default: false },
  // More FtInput props, such as an action button for what search can't find
  searchInputProps: { type: Object, default: () => ({}) },
  sortBy: { type: String, required: true },
  sortNames: { type: Array, required: true },
  sortValues: { type: Array, required: true }
})
const emit = defineEmits(['input', 'sort', 'submit'])
const sortIcon = computed(() => getIconForSortPreference(props.sortBy))
const { options, mobileActions } = useSortMenu(
  () => props.sortValues, () => props.sortNames, () => props.sortBy, value => emit('sort', value)
)

const sortControl = useTemplateRef('sortControl')
const sortButton = useTemplateRef('sortButton')

// A container query can hide the focused trigger without moving focus elsewhere.
function restoreSortFocus(event) {
  if (event.relatedTarget || event.target.getClientRects().length) return
  const replacement = event.target.matches('[role="combobox"]') ? '.iconButton' : '[role="combobox"]'
  sortControl.value?.querySelector(replacement)?.focus({ preventScroll: true })
}

// The portaled menu and the phone sheet own focus outside the header.
// Hiding their trigger won't blur them, so watch it while either is open.
let focusAfterSheet = false
watch([() => sortButton.value?.dropdownShown, () => store.getters.isAnyPromptOpen], ([menuOpen, promptOpen], _, onCleanup) => {
  const control = sortControl.value
  if (focusAfterSheet && !promptOpen) {
    focusAfterSheet = false
    if (document.activeElement === document.body) {
      control?.querySelector('[role="combobox"]')?.focus({ preventScroll: true })
    }
  }
  if (!menuOpen && !promptOpen) return
  const trigger = control?.querySelector('.iconButton[aria-expanded="true"]')
  if (!trigger) return
  const observer = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width || !trigger.matches('[aria-expanded="true"]')) return
    const select = control.querySelector('[role="combobox"]')
    if (!select.getClientRects().length) return
    // The sheet keeps the page inert until its exit transition finishes.
    focusAfterSheet = !menuOpen
    if (document.activeElement?.closest('.librarySortMenu')) select.focus({ preventScroll: true })
    sortButton.value.hideDropdown()
  })
  observer.observe(trigger)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

const searchId = useId()
const searchButton = useTemplateRef('searchButton')
const searchBar = useTemplateRef('searchBar')
const expanded = defineModel('expanded', { type: Boolean, default: false })
const offersSearch = computed(() => props.count > 1 || props.searchable)
// A restored search must remain visible and clearable even if the list shrinks.
const canSearch = computed(() => offersSearch.value || expanded.value)
watch(() => props.query, query => {
  if (query !== '') expanded.value = true
}, { immediate: true })

function openSearch() {
  expanded.value = true
  nextTick(() => searchBar.value?.focus())
}

function closeSearch() {
  expanded.value = false
  if (props.query !== '') emit('input', '')
  const button = searchButton.value.$el
  const target = offersSearch.value ? button : button.closest('.headingRow').querySelector('.pageTitle')
  target.focus({ preventScroll: true })
}

function handleEscape(event) {
  if (event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  closeSearch()
}

// Find in page stays available while the field is disabled
useLocalSearch(computed(() => props.searchInputProps.disabled ? null : searchButton.value), openSearch)
</script>

<style scoped src="./FtSelect/headerSelect.css" />
<style scoped>
.headingRow,
.librarySearch {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
}

.headingRow {
  gap: 12px 20px;
  padding-block-start: var(--page-title-offset);
}

.headingRow :deep(.pageTitle) {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.libraryControls {
  display: flex;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
  overflow-x: auto;
}

.sortButton {
  inline-size: var(--library-touch-target, 40px);
}

.sortControl {
  container: library-sort / inline-size;
  flex: none;
  inline-size: var(--library-touch-target, 40px);
}

.headerSortSelect {
  display: none;
  inline-size: 100%;
  margin: 0;
}

/* Let the sort control use the space left by the title and actions.
   Its contents never change the width needed to keep the row together. */
@container route (inline-size > 800px) {
  .libraryControls {
    flex-grow: 1;
  }

  .sortControl {
    flex-grow: 1;
    max-inline-size: 320px;
  }
}

@container library-sort (inline-size >= 15.5rem) {
  .headerSortSelect {
    display: block;
  }

  .sortButton {
    display: none;
  }
}

/* Keep the selected order visible before making room for the Sort By caption. */
@container library-sort (inline-size < 18.5rem) {
  .headerSortSelect :deep(.select-text) {
    padding-inline-start: 36px;
  }

  .select.headerSortSelect :deep(.select-label) {
    max-inline-size: 16px;
  }
}

.libraryControls :deep(.btn) {
  flex: none;
}

.libraryControls :deep(.btn),
.libraryControls :deep(.iconButton) {
  --button-padding-inline: 0;

  min-inline-size: 0;
  inline-size: var(--library-touch-target, 40px);
  block-size: var(--library-touch-target, 40px);
  margin: 0;
}

.libraryControls :deep(.btn .ft-icon) {
  font-size: 20px;
}

.librarySearch {
  --input-bottom-spacing: 0;

  gap: 8px 20px;
  margin-block-start: 16px;
}

.librarySearchField {
  position: relative;
  flex: 1 1 280px;
  min-inline-size: 0;
}

@media (any-pointer: coarse) {
  .headingRow {
    --library-touch-target: var(--phone-touch-target, 48px);
  }
}

@container route (inline-size <= 800px) {
  .headingRow {
    --library-touch-target: var(--phone-touch-target, 48px);

    justify-content: space-between;
    gap: 8px;
  }

  .libraryControls {
    gap: 6px;
  }
}
</style>
