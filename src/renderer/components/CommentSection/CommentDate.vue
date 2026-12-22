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
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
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
const relativeTimeNow = useRelativeTimeClock()
let shownNow = relativeTimeNow.value

const time = computed(() => {
  const published = props.comment.published
  if (!published) return props.comment.time
  // Far from the viewport, the time keeps the clock it was last shown with.
  if (near?.value !== false) shownNow = relativeTimeNow.value
  // A comment posted since the clock last ticked would read "in a few seconds".
  return getRelativeTimeFromDate(published, false, true, Math.max(shownNow, published))
})
</script>
