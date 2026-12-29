<template>
  <FtListVideo
    :data="data"
    appearance="result"
    can-hide-video
    @display-title-change="displayTitle = $event"
    @click.capture="recordClick"
    @auxclick.capture="recordClick"
  />
  <div
    v-if="!store.getters.getHideRecommendationDetails"
    class="recommendationDetails"
  >
    <p class="recommendationReason">
      {{ reason }}
    </p>
    <div class="recommendationActions">
      <FtIconButton
        v-for="action in actions"
        :key="action.type"
        :title="t('Display Label', { label: action.label, value: action.type === 'blockChannel' ? data.author : (displayTitle ?? data.title) })"
        :icon="selectedFeedback === action.type ? (action.selectedIcon ?? action.icon) : action.icon"
        :aria-pressed="action.selectedIcon ? selectedFeedback === action.type : null"
        theme="base-no-default"
        @click="toggleFeedback(action.type)"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtListVideo from '../../components/FtListVideo/FtListVideo.vue'

import { getDataScope } from '../../../datastores/handlers/dataScope.js'
import store from '../../store/index'
import { showToast } from '../../helpers/utils'

// A card of the built-in recommendations, with its reason and feedback.
const props = defineProps({
  data: { type: Object, required: true },
  /** Records feedback; resolves to whether it was saved. */
  feedback: { type: Function, required: true },
})

const { t } = useI18n()
// The card's resolved text, including original and DeArrow titles.
const displayTitle = ref(null)
const selectedFeedback = computed(() => store.state.recommendations.recommendationRecords[props.data.videoId]?.feedback)

const actions = computed(() => [
  { type: 'positive', label: t('Home Page.More like this'), icon: ['fas', 'thumbs-up'], selectedIcon: ['fas', 'thumbs-up-filled'] },
  { type: 'dismiss', label: t('Home Page.Not interested'), icon: ['fas', 'thumbs-down'], selectedIcon: ['fas', 'thumbs-down-filled'] },
  { type: 'blockChannel', label: t('Home Page.Hide this channel'), icon: ['fas', 'eye-slash'] },
])

const reason = computed(() => {
  const reason = props.data.recommendationReason
  if (reason?.type === 'related') return t('Home Page.Related to', { title: reason.text })
  if (reason?.type === 'channel') return t('Home Page.More from', { channel: reason.text })
  if (reason?.type === 'topic') return t('Home Page.Matches interest', { topic: reason.text })
  return t('Subscriptions.Subscriptions')
})

function feedbackFor(videoId) {
  return store.state.recommendations.recommendationRecords[videoId]?.feedback
}

// Clicking the selected feedback again clears it. Hiding a channel removes
// its cards, so it offers Undo instead, restoring the earlier feedback.
async function toggleFeedback(type) {
  const video = props.data
  const previous = feedbackFor(video.videoId)
  const scope = getDataScope()
  if (previous === type) {
    props.feedback(video, 'clearFeedback')
    return
  }
  if (!await props.feedback(video, type) || type !== 'blockChannel') return
  const feedback = props.feedback
  showToast({
    message: t('Home Page.Channel hidden', { channel: video.author }),
    time: 5000,
    icon: ['fas', 'eye-slash'],
    buttons: [{
      label: t('Undo'),
      icon: ['fas', 'arrow-rotate-left'],
      primary: true,
      // Skip in another profile, or if a reset or history removal cleared the record meanwhile.
      action: () => {
        if (getDataScope() === scope && feedbackFor(video.videoId) === 'blockChannel') feedback(video, previous ?? 'clearFeedback')
      },
    }],
  })
}

function recordClick(event) {
  if (event.button > 1) return
  const link = event.target.closest('a[href]')
  if (link?.getAttribute('href')?.startsWith(`#/watch/${props.data.videoId}`)) {
    props.feedback(props.data, 'click')
  }
}
</script>

<style scoped>
.recommendationDetails,
.recommendationActions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.recommendationDetails {
  flex-wrap: wrap;
  justify-content: space-between;
  margin-block-end: 12px;
}

.recommendationReason {
  flex: 1 1 180px;
  margin-block: 8px;
  color: var(--secondary-text-color);
  font-size: 0.85em;
  overflow-wrap: anywhere;
}
</style>
