<template>
  <div
    class="ft-input-tags-component"
    role="group"
    :aria-labelledby="`${id}-heading`"
  >
    <h3
      :id="`${id}-heading`"
      class="tagInputHeading"
    >
      {{ label }}
    </h3>
    <div
      v-if="disabled"
      class="disabledMsg"
    >
      {{ disabledMsg }}
    </div>
    <FtInput
      v-if="addable"
      ref="tagNameInput"
      :disabled="disabled || isUpdating"
      :placeholder="tagNamePlaceholder"
      :icon="areChannelTags ? ['fas', 'users'] : ['fas', 'hashtag']"
      :label="entryLabel || (areChannelTags ? t('Form Inputs.Enter Channels') : t('Form Inputs.Enter Text'))"
      :setting-key="settingKey"
      :min-input-length="minInputLength"
      :show-label="true"
      :tooltip="tooltip"
      :show-action-button="true"
      :select-on-focus="true"
      :action-button-label="t('Settings.Distraction Free Settings.Add')"
      :force-action-button-icon-name="['fas', 'arrow-right']"
      @click="updateTags"
    />
    <p
      v-else
      class="tagListDescription"
    >
      {{ tooltip }}
    </p>
    <FtCheckboxList
      v-if="tagList.length >= 1"
      :labels="[t('Settings.Distraction Free Settings.Show Added Items')]"
      :values="['show']"
      :model-value="showTags ? ['show'] : []"
      @update:model-value="toggleShowTags"
    />
    <div
      v-if="showTags"
      class="ft-tag-box"
    >
      <ul>
        <li
          v-for="tag in tagList"
          :key="areChannelTags ? tag.name : tag"
        >
          <template v-if="areChannelTags">
            <RouterLink
              v-if="tag.icon"
              :to="tag.iconHref ?? ''"
              :data-tab-title="tag.preferredName || tag.name"
              class="tag-icon-link"
            >
              <FtRetryImage
                :fallback-icon="['fas', 'circle-user']"
                :src="tag.icon"
                alt=""
                class="tag-icon"
                height="24"
                width="24"
                loading="lazy"
              />
            </RouterLink>
            <bdi
              class="name"
            >
              {{ (tag.preferredName) ? tag.preferredName : tag.name }}
            </bdi>
          </template>
          <bdi
            v-else
            class="name"
          >
            {{ tag }}
          </bdi>
          <button
            v-if="!disabled"
            class="removeTagButton"
            :title="t('Settings.Distraction Free Settings.Remove')"
            :aria-label="t('Settings.Distraction Free Settings.Remove')"
            @click="removeTag(tag)"
          >
            <FtIcon
              :icon="['fas', 'xmark']"
            />
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup>
import FtCheckboxList from '../FtCheckboxList/FtCheckboxList.vue'
import FtRetryImage from '../FtRetryImage.vue'
import { FtIcon } from '@opentubex/icons'
import { useId, useTemplateRef, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtInput from '../FtInput/FtInput.vue'

import { showToast } from '../../helpers/utils'

const props = defineProps({
  areChannelTags: {
    type: Boolean,
    default: false
  },
  disabled: {
    type: Boolean,
    default: false
  },
  disabledMsg: {
    type: String,
    default: ''
  },
  // Lists filled elsewhere, such as from a video's menu, only show and remove their items.
  addable: {
    type: Boolean,
    default: true
  },
  tagNamePlaceholder: {
    type: String,
    default: ''
  },
  label: {
    type: String,
    required: true
  },
  entryLabel: {
    type: String,
    default: ''
  },
  minInputLength: {
    type: Number,
    default: 1
  },
  showTags: {
    type: Boolean,
    default: true
  },
  tagList: {
    type: Array,
    default: () => []
  },
  tooltip: {
    type: String,
    default: ''
  },
  validateTagName: {
    type: Function,
    default: (_) => true
  },
  findTagInfo: {
    type: Function,
    default: (_) => ({ preferredName: '', icon: '' }),
  },
  /**
   * For channel tags, the tag of an address that the list takes whole, such
   * as that of a channel on another site, and how to find its details like
   * `findTagInfo`, or null for other text
   * @type {import('vue').PropType<((text: string) => { name: string, findTagInfo: () => Promise<{ name?: string, preferredName?: string, icon?: string, iconHref?: string, err?: unknown }> } | null) | null>}
   */
  resolveTagAddress: {
    type: Function,
    default: null,
  },
  settingKey: {
    type: String,
    default: ''
  }
})

const emit = defineEmits(['already-exists', 'change', 'error-find-tag-info', 'invalid-name', 'toggle-show-tags'])

const { t } = useI18n()

const id = useId()

const tagNameInput = useTemplateRef('tagNameInput')

const isUpdating = ref(false)

/**
 * @param {string} text
 */
async function updateTags(text) {
  if (isUpdating.value) return

  isUpdating.value = true

  try {
    if (props.areChannelTags) {
      await updateChannelTags(text)
      return
    }

    // add tag and update tag list
    const trimmedText = text.trim()

    if (props.minInputLength > trimmedText.length) {
      showToast({
        message: t('Trimmed input must be at least N characters long', { length: props.minInputLength }, props.minInputLength),
        icon: ['fas', 'circle-exclamation'],
      })
      return
    }

    if (props.tagList.includes(trimmedText)) {
      showToast({ message: t('Tag already exists', { tagName: trimmedText }), icon: ['fas', 'circle-exclamation'] })
      return
    }

    const newList = props.tagList.slice()
    newList.push(trimmedText)
    emit('change', newList)
    // clear input box
    tagNameInput.value.clear()
  } finally {
    isUpdating.value = false
  }
}

/**
 * @param {string} text
 */
async function updateChannelTags(text) {
  const address = props.resolveTagAddress?.(text.trim()) ?? null
  // get text without spaces after last '/' in url, if any
  const name = address?.name ?? text.split('/').at(-1).trim()

  if (address === null && !props.validateTagName(name)) {
    emit('invalid-name')
    return
  }

  if (!props.tagList.some((tag) => tag.name === name)) {
    // tag info searching allow api calls to be used
    const { name: foundName, preferredName, icon, iconHref, err } = await (address ? address.findTagInfo() : props.findTagInfo(name))

    if (err) {
      emit('error-find-tag-info')
      return
    }

    // The address can name the channel with another of its IDs
    const newTag = { name: foundName ?? name, preferredName, icon, iconHref }
    if (props.tagList.some((tag) => tag.name === newTag.name)) {
      emit('already-exists')
    } else {
      emit('change', [...props.tagList, newTag])
    }
  } else {
    emit('already-exists')
  }

  // clear input box
  tagNameInput.value.clear()
}

function removeTag(tag) {
  if (props.areChannelTags) {
    removeChannelTag(tag)
    return
  }

  // Remove tag from list
  const tagName = tag.trim()
  const index = props.tagList.indexOf(tagName)

  if (index !== -1) {
    const newList = props.tagList.slice(0)
    newList.splice(index, 1)
    emit('change', newList)
  }
}

function removeChannelTag(tag) {
  // Remove tag from list
  if (props.tagList.some((tmpTag) => tmpTag.name === tag.name)) {
    const newList = props.tagList.filter((tmpTag) => tmpTag.name !== tag.name)
    emit('change', newList)
  }
}

function toggleShowTags() {
  emit('toggle-show-tags')
}
</script>

<style scoped src="./FtInputTags.css" />
