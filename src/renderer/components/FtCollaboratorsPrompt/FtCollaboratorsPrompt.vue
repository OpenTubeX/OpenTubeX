<template>
  <FtPrompt
    v-if="isTabPresented !== false"
    :autosize="true"
    theme="collaboratorsPrompt"
    @click="emit('close')"
  >
    <template #label="{ labelId }">
      <h2
        :id="labelId"
        class="collaboratorsTitle"
      >
        {{ title || t('Video.Collaborators') }}
      </h2>
      <p
        v-if="summary"
        class="collaboratorsSummary"
      >
        <FtIcon
          :icon="['fas', 'users']"
          aria-hidden="true"
        />
        {{ summary }}
      </p>
    </template>
    <div class="collaboratorsList">
      <div
        v-for="collaborator in collaborators"
        :key="collaborator.id"
        class="collaboratorRow"
      >
        <component
          :is="enableChannelLinks ? 'RouterLink' : 'div'"
          :to="platform ? getPlatformChannelRoute(platform, collaborator.id) : `/channel/${collaborator.id}`"
          class="collaboratorLink"
          :class="{ initialCursor: !enableChannelLinks }"
          :data-tab-title="collaborator.name"
          @click="emit('close')"
        >
          <FtRetryImage
            :fallback-icon="['fas', 'circle-user']"
            :src="collaborator.thumbnail"
            class="collaboratorModalThumbnail"
            alt=""
          />
          <span class="collaboratorText">
            <span
              class="collaboratorName"
              dir="auto"
            >
              {{ collaborator.name }}
            </span>
            <span
              v-if="collaborator.subtitle"
              class="collaboratorSubtitle"
              dir="auto"
            >
              <template
                v-for="(part, index) in splitSubtitle(collaborator.subtitle)"
                :key="index"
              >
                <span class="collaboratorSubtitlePart">{{ part }}</span>{{ ' ' }}
              </template>
            </span>
          </span>
        </component>
        <PlatformFollowButton
          v-if="platform && !hideUnsubscribeButton"
          :platform="platform"
          :channel-id="collaborator.id"
        />
        <FtSubscribeButton
          v-else-if="!hideUnsubscribeButton"
          :channel-id="collaborator.id"
          :channel-name="collaborator.name"
          :channel-thumbnail="collaborator.thumbnail"
          :subscription-count-text="''"
        />
      </div>
    </div>
  </FtPrompt>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtSubscribeButton from '../FtSubscribeButton/FtSubscribeButton.vue'
import PlatformFollowButton from '../PlatformFollowButton/PlatformFollowButton.vue'

import store from '../../store'
import { useTabContext } from '../../tabs/TabContext'
import { getPlatformChannelRoute } from '../../../platforms/routes'

defineProps({
  /** @type {import('vue').PropType<{ id: string, name: string, thumbnail: string, subtitle?: string }[]>} */
  collaborators: {
    type: Array,
    required: true
  },
  /** The platform of the channels, which link to its channel pages and follow there. YouTube's otherwise. */
  platform: {
    type: String,
    default: ''
  },
  title: {
    type: String,
    default: ''
  },
  /** A line below the title, such as the viewers of all of them */
  summary: {
    type: String,
    default: ''
  }
})

const emit = defineEmits(['close'])

const { t } = useI18n()
const { isTabPresented } = useTabContext()

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

const hideUnsubscribeButton = computed(() => store.getters.getHideUnsubscribeButton)

/**
 * Splits a subtitle such as `@handle • 10 subscribers` into parts that keep
 * their separator, so lines break only after it, not inside a part.
 * @param {string} subtitle
 * @returns {string[]}
 */
function splitSubtitle(subtitle) {
  const parts = subtitle.split(/\s+•\s+/)
  return parts.map((part, index) => index < parts.length - 1 ? `${part}\u00A0•` : part)
}
</script>

<style scoped src="./FtCollaboratorsPrompt.css" />
