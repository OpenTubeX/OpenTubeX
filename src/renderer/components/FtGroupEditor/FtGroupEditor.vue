<template>
  <FtPrompt
    theme="flex-column"
    fixed-layout
    card-class="groupEditor"
    :label="title"
    :inert="showDeletePrompt"
    :busy="saving"
    @click="close"
  >
    <template #label="{ labelId }">
      <h2
        :id="labelId"
        class="editorHeading"
      >
        {{ title }}
      </h2>
      <!-- Short landscape windows put these in one row to leave the list most of the height -->
      <div class="editorControls">
        <FtInput
          ref="nameInput"
          class="groupNameInput"
          :label="t('Subscription Groups.Group Name')"
          :placeholder="t('Form Inputs.Example', { example: namePlaceholder })"
          :show-action-button="false"
          :value="name"
          :maxlength="255"
          @input="name = $event"
          @click="save"
        />
        <FtInput
          v-if="items.length > 1"
          class="itemSearchInput"
          input-type="search"
          :label="searchLabel"
          :icon="['fas', 'magnifying-glass']"
          :placeholder="t('Form Inputs.Search Text Hint')"
          :show-action-button="false"
          :value="query"
          :maxlength="255"
          @input="query = $event"
        />
        <div class="selectionRow">
          <p class="selectedCount">
            {{ t('Profile.{number} selected', { number: selectedCount }) }}
          </p>
          <!-- With a search, these change only the matching items -->
          <FtButtonGroup
            v-if="displayedItems.length > 1"
            class="selectionActions"
          >
            <FtButton
              :label="t('Profile.Select All')"
              :icon="['fas', 'check']"
              :disabled="displayedItems.every(item => selected.has(item.id))"
              @click="setDisplayedItemsSelected(true)"
            />
            <FtButton
              :label="t('Profile.Select None')"
              :icon="['fas', 'xmark']"
              :disabled="!displayedItems.some(item => selected.has(item.id))"
              @click="setDisplayedItemsSelected(false)"
            />
          </FtButtonGroup>
          <Teleport
            v-if="$slots.options"
            defer
            :to="phoneOptionsRef"
            :disabled="!isCompactLayout || phoneOptionsRef === null"
          >
            <slot name="options" />
          </Teleport>
        </div>
      </div>
    </template>
    <div
      v-show="isCompactLayout && $slots.options"
      ref="phoneOptionsRef"
      class="phoneGroupOptions"
    />
    <details class="iconPickerDisclosure">
      <summary class="iconPickerSummary">
        <FtIcon
          :icon="getGroupIconProp(icon) ?? ['fas', 'ban']"
          aria-hidden="true"
        />
        <span>{{ t('Subscription Groups.Group Icon') }}</span>
        <FtIcon
          class="iconPickerChevron"
          :icon="['fas', 'angle-down']"
          aria-hidden="true"
        />
      </summary>
      <div
        class="iconPicker"
        role="group"
        :aria-label="t('Subscription Groups.Group Icon')"
      >
        <button
          v-for="option in iconOptions"
          :key="option.icon ?? ''"
          type="button"
          class="iconOption"
          :aria-pressed="icon === option.icon"
          :aria-label="option.label"
          :title="option.label"
          @click="icon = option.icon"
        >
          <FtIcon
            :icon="['fas', option.icon ?? 'ban']"
            aria-hidden="true"
          />
        </button>
      </div>
      <!-- eslint-disable-next-line vuejs-accessibility/label-has-for -- FtInput renders the nested input control. -->
      <label class="customEmojiLabel">
        <span>{{ t('User Playlists.Custom Emoji') }}</span>
        <FtInput
          class="customEmojiInput"
          :placeholder="CUSTOM_EMOJI_PLACEHOLDER"
          :label="t('User Playlists.Custom Emoji')"
          :show-label="false"
          :value="customEmoji"
          :show-action-button="false"
          :input-filter="filterCustomEmoji"
          @input="selectCustomEmoji"
        >
          <template #extraAction>
            <span
              v-if="!customEmoji"
              class="customEmojiPlaceholder"
              aria-hidden="true"
            >{{ CUSTOM_EMOJI_PLACEHOLDER }}</span>
          </template>
        </FtInput>
      </label>
    </details>
    <FtStatusMessage
      v-if="items.length === 0"
      compact
      tone="neutral"
      :icon="emptyIcon"
      :message="emptyMessage"
    />
    <template v-else>
      <div
        ref="picker"
        class="itemPicker"
      >
        <slot
          name="picker"
          :items="pagedItems"
          :is-selected="isSelected"
          :toggle="toggleItem"
        />
      </div>
      <!-- Mounting every item at once takes seconds on slower devices -->
      <FtAutoLoadNextPageWrapper
        v-if="hasMoreItems"
        :key="itemPage"
        @load-next-page="itemPage++"
      >
        <FtFlexBox>
          <FtButton
            :label="loadMoreLabel"
            :icon="['fas', 'arrow-down']"
            @click="loadMoreItems"
          />
        </FtFlexBox>
      </FtAutoLoadNextPageWrapper>
    </template>
    <template #footer>
      <FtButtonGroup class="editorFooterActions">
        <FtButton
          v-if="group !== null"
          ref="deleteButton"
          theme="destructive"
          variant="tonal"
          :label="t('Subscription Groups.Delete Group')"
          :icon="['fas', 'trash']"
          @click="showDeletePrompt = true"
        />
        <FtButton
          theme="primary"
          :label="group === null ? t('Subscription Groups.Create') : t('Subscription Groups.Save')"
          :icon="group === null ? ['fas', 'plus'] : ['fas', 'floppy-disk']"
          :disabled="name.trim() === ''"
          @click="save"
        />
        <FtButton
          :label="t('Cancel')"
          :icon="['fas', 'xmark']"
          :text-color="null"
          :background-color="null"
          @click="close"
        />
      </FtButtonGroup>
    </template>
  </FtPrompt>
  <FtPrompt
    v-if="showDeletePrompt"
    :label="t('Subscription Groups.Delete Group')"
    :extra-labels="[deletePrompt]"
    :option-names="[t('Yes, Delete'), t('Cancel')]"
    :option-values="['delete', 'cancel']"
    :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
    is-first-option-destructive
    autosize
    @click="handleDeletePrompt"
  />
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAutoLoadNextPageWrapper from '../FtAutoLoadNextPageWrapper.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtButtonGroup from '../FtButtonGroup/FtButtonGroup.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'

import { useListPagination } from '../../composables/useListPagination'
import { pickEmoji } from '../../helpers/strings'
import { GROUP_ICONS, MAX_EMOJI_LENGTH, getGroupIconProp } from '../../helpers/groups'
import { getTabGroupIconLabels } from '../../helpers/tabGroupIconLabels'
import { defineSearchFields, filterBySearch } from '../../helpers/localSearch'
import { showToast } from '../../helpers/utils'

const props = defineProps({
  /** The group to edit, or `null` to create one */
  group: {
    type: Object,
    default: null
  },
  /** The IDs of the group's members, or of the items a new group starts with */
  initialItemIds: {
    type: Array,
    default: () => []
  },
  /**
   * The items that can be members, in their order before the members move first
   * @type {import('vue').PropType<{ id: string, name: string, searchText?: string }[]>}
   */
  items: {
    type: Array,
    required: true
  },
  namePlaceholder: {
    type: String,
    required: true
  },
  searchLabel: {
    type: String,
    required: true
  },
  loadMoreLabel: {
    type: String,
    required: true
  },
  emptyMessage: {
    type: String,
    required: true
  },
  emptyIcon: {
    type: Array,
    required: true
  },
  deletePrompt: {
    type: String,
    default: ''
  },
  /**
   * Saves the group, and resolves to whether that worked. `addedIds` and
   * `removedIds` are the membership changes made in the editor.
   * @type {import('vue').PropType<(fields: { name: string, icon?: import('../../helpers/groups').GroupIcon, itemIds: string[], addedIds: string[], removedIds: string[] }) => Promise<boolean>>}
   */
  saveGroup: {
    type: Function,
    required: true
  },
  /**
   * Deletes the edited group, and resolves to whether that worked
   * @type {import('vue').PropType<() => Promise<boolean>>}
   */
  deleteGroup: {
    type: Function,
    default: null
  }
})

const emit = defineEmits(['close'])

const { locale, t } = useI18n()

const title = computed(() => {
  return props.group === null ? t('Subscription Groups.New Group') : t('Subscription Groups.Edit Group')
})

const name = ref(props.group?.name ?? '')
/** @type {import('vue').Ref<import('../../helpers/groups').GroupIcon | null>} */
const icon = ref(props.group?.icon ?? null)

const iconOptions = computed(() => {
  const labels = getTabGroupIconLabels(t)
  return [
    { icon: null, label: t('Subscription Groups.No Icon') },
    ...GROUP_ICONS.map(icon => ({ icon, label: labels[icon] }))
  ]
})

const CUSTOM_EMOJI_PLACEHOLDER = '🙂'

const customEmoji = computed(() => {
  return typeof icon.value === 'object' && icon.value?.type === 'emoji' ? icon.value.value : ''
})

/**
 * Ignores emojis too long to survive the normalization when the group is read again
 * @param {string} value
 */
function filterCustomEmoji(value) {
  return pickEmoji(value, customEmoji.value, locale.value, MAX_EMOJI_LENGTH)
}

/** @param {string} candidate */
function selectCustomEmoji(candidate) {
  if (candidate === customEmoji.value) return
  icon.value = candidate ? { type: 'emoji', value: candidate } : null
}

const query = ref('')
const saving = ref(false)
const showDeletePrompt = ref(false)

// Members missing from `items` stay in the group, as they may exist on
// other devices.
/** @type {import('vue').Reactive<Set<string>>} */
const selected = reactive(new Set(props.initialItemIds))

// Members are listed first, ordered once so that toggling doesn't move items.
const initialMembers = new Set(selected)
const sortedItems = computed(() => {
  return props.items.toSorted((a, b) => Number(initialMembers.has(b.id)) - Number(initialMembers.has(a.id)))
})

const ITEM_SEARCH_FIELDS = defineSearchFields([item => item.searchText ?? item.name])
const displayedItems = computed(() => filterBySearch(sortedItems.value, query.value, ITEM_SEARCH_FIELDS, { locale: locale.value }))

const picker = useTemplateRef('picker')

const { page: itemPage, displayedItems: pagedItems, hasMore: hasMoreItems, loadMore: loadMoreItems } = useListPagination(displayedItems, {
  pageSize: 100,
  append: true,
  resetOn: query,
  focusItem: index => picker.value?.querySelectorAll('[role="checkbox"], input[type="checkbox"]')[index]?.focus()
})

const selectedCount = computed(() => {
  return props.items.reduce((count, item) => count + Number(selected.has(item.id)), 0)
})

/** @param {string} id */
function isSelected(id) {
  return selected.has(id)
}

/** @param {string} id */
function toggleItem(id) {
  if (selected.has(id)) {
    selected.delete(id)
  } else {
    selected.add(id)
  }
}

/** @param {boolean} included */
function setDisplayedItemsSelected(included) {
  for (const item of displayedItems.value) {
    if (included) {
      selected.add(item.id)
    } else {
      selected.delete(item.id)
    }
  }
}

const nameInput = useTemplateRef('nameInput')
const deleteButton = useTemplateRef('deleteButton')
const phoneOptionsRef = useTemplateRef('phoneOptionsRef')

// Phones, also when turned sideways, move the options into the scroller.
const compactLayoutQuery = window.matchMedia('(max-width: 680px), (orientation: landscape) and (max-height: 600px)')
const isCompactLayout = ref(compactLayoutQuery.matches)
function updateCompactLayout(event) {
  isCompactLayout.value = event.matches
}

onMounted(() => {
  compactLayoutQuery.addEventListener('change', updateCompactLayout)
  nextTick(() => nameInput.value?.focus())
})

onBeforeUnmount(() => {
  compactLayoutQuery.removeEventListener('change', updateCompactLayout)
})

async function save() {
  const trimmedName = name.value.trim()
  if (trimmedName === '' || saving.value) return

  saving.value = true
  let saved
  try {
    saved = await props.saveGroup({
      name: trimmedName,
      ...(icon.value === null ? {} : { icon: icon.value }),
      itemIds: [...selected],
      addedIds: [...selected].filter(id => !initialMembers.has(id)),
      removedIds: [...initialMembers].filter(id => !selected.has(id)),
    })
  } finally {
    saving.value = false
  }

  // Keep the edits open to retry, as the failed write was rolled back
  if (saved) {
    close()
  } else {
    showToast({ message: t('Subscription Groups.Save Failed'), icon: ['fas', 'circle-exclamation'] })
  }
}

/** @param {'delete' | 'cancel' | null} option */
async function handleDeletePrompt(option) {
  showDeletePrompt.value = false
  if (option !== 'delete') return

  // Keeps Save from restoring the group while the deletion saves
  saving.value = true
  let deleted
  try {
    deleted = await props.deleteGroup()
  } finally {
    saving.value = false
  }
  if (deleted) {
    close()
  } else {
    showToast({ message: t('Subscription Groups.Delete Failed'), icon: ['fas', 'circle-exclamation'] })
    // The busy editor was inert, so the confirmation couldn't return focus to the button.
    await nextTick()
    deleteButton.value?.$el.focus()
  }
}

function close() {
  emit('close')
}
</script>

<style scoped src="./FtGroupEditor.css" />
