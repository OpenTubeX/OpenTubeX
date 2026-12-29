<template>
  <span class="commentDate">
    {{ time }}
    <template v-if="comment.isEdited">
      {{ $t("Comments.Edited") }}
    </template>
  </span>
</template>

<script setup>
import { computed, inject } from 'vue'

import { commentThreadNearKey } from './commentThreads'
import { useRelativeTimeNow } from '../../composables/useRelativeTimeClock'
import { getRelativeTimeFromDate } from '../../helpers/utils'

// The time of a comment or reply. Only this renders again as the clock ticks,
// and only while its thread is near the viewport.
const props = defineProps({
  comment: {
    type: Object,
    required: true
  }
})

const near = inject(commentThreadNearKey, null)
const getNow = useRelativeTimeNow(() => props.comment.published)
let shownNow = Date.now()

const time = computed(() => {
  const published = props.comment.published
  if (!published) return props.comment.time
  // Far from the viewport, the time keeps the clock it was last shown with.
  if (near?.value !== false) shownNow = getNow()
  // A server clock ahead of this one would make a new comment read "in a few seconds".
  return getRelativeTimeFromDate(published, false, true, Math.max(shownNow, published))
})
</script>
