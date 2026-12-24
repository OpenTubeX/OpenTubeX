<template>
  {{ nameParts.head }}<span
    v-if="hasBadge"
    class="verifiedBadgeGlue"
  >{{ nameParts.tail }}<FtIcon
    v-if="verified || artist"
    v-bind="$attrs"
    :icon="['fas', artist ? 'verified-artist' : 'verified']"
    class="verifiedBadge"
    role="img"
    :aria-label="label"
    :title="label"
  /><FtIcon
    v-if="subscribed"
    :icon="['fas', 'user-check-filled']"
    class="subscribedBadge"
    role="img"
    :aria-label="subscribedText"
    :title="subscribedText"
  /></span>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'
import { getLastCharacter } from '../../helpers/strings'

defineOptions({ inheritAttrs: false })

const props = defineProps({
  verified: {
    type: Boolean,
    default: false
  },
  artist: {
    type: Boolean,
    default: false
  },
  /** Whether the user subscribes to or follows the channel */
  subscribed: {
    type: Boolean,
    default: false
  },
  /** Replaces "Subscribed", such as with "Following" for channels on other platforms */
  subscribedLabel: {
    type: String,
    default: ''
  },
  /** Name the badges follow inline. Its last character wraps together with them. */
  name: {
    type: String,
    default: ''
  }
})

const { t } = useI18n()

const label = computed(() => props.artist ? t('Channel.Official Artist Channel') : t('Channel.Verified'))
const subscribedText = computed(() => props.subscribedLabel || t('Comments.Subscribed'))

const hasBadge = computed(() => props.verified || props.artist || props.subscribed)

const nameParts = computed(() => {
  const name = props.name ?? ''
  if (!hasBadge.value) {
    return { head: name, tail: '' }
  }
  const tail = getLastCharacter(name)
  return { head: name.slice(0, name.length - tail.length), tail }
})
</script>

<style scoped>
.verifiedBadgeGlue {
  flex-shrink: 0;

  /* Collapses the glue's own line box to the badge when a flex container blockifies it. */
  line-height: 0;
  white-space: nowrap;
}

.verifiedBadge,
.subscribedBadge {
  margin-inline-start: 0.4em;

  /* The scaled glyph fills 1em, so the badge spans from the baseline to the
     cap height. WebViews before Chrome 118 lack cap units. */
  font-size: 0.7em;
  font-size: 1cap;
  vertical-align: baseline;
  opacity: 0.75;
}
</style>
