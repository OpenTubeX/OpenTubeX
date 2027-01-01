<template>
  <RefreshErrors
    :rows="rows"
    :summary="t('Subscriptions.Channel Errors.Summary', { count: rows.length }, rows.length)"
    :refreshing="refreshInProgress"
    hideable
    @retry="channels => retrySubscriptionChannels(channels, t)"
    @hide="row => setChannelErrorsShown(row, false)"
    @dismiss="dismiss"
  >
    <template #unavailable="{ row }">
      <FtSubscribeButton
        :channel-id="row.id"
        :channel-name="row.name"
        :channel-thumbnail="row.thumbnail"
        hide-profile-dropdown-toggle
        :open-dropdown-on-subscribe="false"
      />
    </template>
  </RefreshErrors>
</template>

<script setup>
import { computed, onActivated, onDeactivated, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSubscribeButton from '../FtSubscribeButton/FtSubscribeButton.vue'
import RefreshErrors from '../RefreshErrors/RefreshErrors.vue'

import store from '../../store/index'
import {
  clearSubscriptionChannelErrors,
  registerShownSubscriptionErrorBox,
  subscriptionChannelErrors
} from '../../helpers/subscriptionRefreshErrors'
import { sortErrorRows } from '../../helpers/followedFeedErrors'
import { listsSubscriptionChannelError } from '../../helpers/subscription-channels'
import { retrySubscriptionChannels } from '../../helpers/subscriptions'
import { showToast } from '../../helpers/utils'
import { useTabContext } from '../../tabs/TabContext'

const props = defineProps({
  /** @type {import('vue').PropType<import('../../helpers/subscriptionRefreshErrors').SubscriptionFeed[]>} */
  feeds: {
    type: Array,
    required: true
  }
})

const { t } = useI18n()
const { isTabPresented } = useTabContext()

const refreshInProgress = computed(() => store.getters.getSubscriptionFeedRefreshInProgress)

const shownChannelsById = computed(() => {
  return new Map(store.getters.getActiveFeedSubscriptions.map(channel => [channel.id, channel]))
})

// Refreshes cover the whole profile, so only the shown channels are listed
const rows = computed(() => {
  const rows = []
  for (const [channelId, errors] of subscriptionChannelErrors) {
    const channel = shownChannelsById.value.get(channelId)
    if (channel === undefined) continue
    const feeds = props.feeds.filter(feed => errors[feed] !== undefined && listsSubscriptionChannelError(channel, feed))
    if (feeds.length === 0) continue

    const feedErrors = feeds.map(feed => errors[feed])
    const unavailable = feedErrors.some(error => error.unavailable)
    const name = channel.name || channelId
    rows.push({
      id: channelId,
      name,
      thumbnail: channel.thumbnail || null,
      link: { to: `/channel/${channelId}`, 'data-tab-title': name },
      feeds,
      // The technical reasons of a missing channel don't help to decide, they stay in the copied details
      reasons: unavailable ? [t('Channel.This channel does not exist')] : [...new Set(feedErrors.flatMap(error => error.reasons))],
      trace: feedErrors.map(error => error.trace).join('\n'),
      unavailable
    })
  }
  return sortErrorRows(rows)
})

/**
 * @param {{ id: string, name: string }} row
 * @param {boolean} show
 */
async function setChannelErrorsShown({ id, name }, show) {
  const saved = await store.dispatch('updateChannelSettings', { channelId: id, settings: { showRefreshErrors: show } })
  if (!saved) {
    showToast({ message: t('Channel.Failed to save subscription settings'), icon: ['fas', 'circle-exclamation'] })
  } else if (!show) {
    showToast({
      message: t('Subscriptions.Channel Errors.Channel Hidden', { channel: name }),
      icon: ['fas', 'eye-slash'],
      action: () => setChannelErrorsShown({ id, name }, true)
    })
  }
}

function dismiss() {
  for (const row of rows.value) {
    clearSubscriptionChannelErrors(row.id, props.feeds)
  }
}

const isActive = ref(true)
onActivated(() => { isActive.value = true })
onDeactivated(() => { isActive.value = false })

// Refreshes only point to errors the user can't see here
watch(() => isActive.value && isTabPresented?.value !== false, (shown, _, onCleanup) => {
  if (shown) {
    onCleanup(registerShownSubscriptionErrorBox((feed, channelId) => (
      props.feeds.includes(feed) && shownChannelsById.value.has(channelId)
    )))
  }
}, { immediate: true })
</script>
