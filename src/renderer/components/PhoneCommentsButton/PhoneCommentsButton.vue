<template>
  <div
    class="phonePanelButton phonePanelCard phoneCommentsButton"
  >
    <button
      type="button"
      class="phoneCommentsOpen"
      aria-haspopup="dialog"
      :aria-expanded="panelOpen"
      :aria-label="$t('Comments.Comments')"
      :aria-describedby="currentComment ? previewId : null"
      @click="emit('open')"
      @keydown.space.stop
      @keyup.space.stop
    >
      <span
        v-if="currentComment"
        :id="previewId"
        hidden
      >{{ currentComment.author }} {{ currentComment.text }}</span>
      <span class="phoneCommentsHeading">
        <FtIcon
          :icon="['fas', 'comment']"
          aria-hidden="true"
        />
        <span class="phoneCommentsTitle">{{ $t('Comments.Comments') }}</span>
        <FtIcon
          :icon="['fas', 'angle-down']"
          aria-hidden="true"
        />
      </span>
      <span
        v-if="currentComment"
        class="phoneCommentPreview"
        aria-hidden="true"
      >
        <Transition name="commentPreview">
          <span
            :key="currentComment.id"
            class="phoneCommentRow"
          >
            <span
              class="phoneCommentAvatar"
              aria-hidden="true"
            >
              <FtRetryImage
                v-if="currentComment.authorThumb && (!hideCommentPhotos || currentComment.isOwner)"
                :src="currentComment.authorThumb"
                :fallback-icon="['fas', 'circle-user']"
                class="phoneCommentAvatarImage"
                alt=""
              />
              <span
                v-else
                class="phoneCommentAvatarInitial"
                dir="auto"
              >{{ currentComment.author.replace(/^@/, '').substring(0, 1) }}</span>
            </span>
            <span
              class="phoneCommentExcerpt"
              dir="auto"
            >
              <bdi class="phoneCommentAuthor">{{ currentComment.author }}</bdi>
              {{ currentComment.text }}
            </span>
          </span>
        </Transition>
      </span>
      <!-- Reserve the preview while comments load, so their arrival keeps the cards below in place -->
      <span
        v-if="loading && !currentComment"
        class="phoneCommentPreview"
        aria-hidden="true"
      >
        <span class="phoneCommentRow">
          <span class="phoneCommentAvatar ft-shimmer" />
          <span class="phoneCommentExcerptSkeleton">
            <span class="phoneCommentLineSkeleton ft-shimmer" />
            <span class="phoneCommentLineSkeleton short ft-shimmer" />
          </span>
        </span>
      </span>
      <!-- A single comment or the placeholder keeps the dots row's room, so the card keeps one height -->
      <span
        v-if="currentComment || loading"
        class="phoneCommentDots"
        :class="{ phoneCommentDotsReserved: previews.length < 2 }"
        aria-hidden="true"
      >
        <template v-if="previews.length > 1">
          <span
            v-for="(comment, index) in previews"
            :key="comment.id"
            class="phoneCommentDot"
            :class="{ active: index === currentIndex }"
          />
        </template>
        <span
          v-else
          class="phoneCommentDot"
        />
      </span>
    </button>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import store from '../../store'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { isAppHidden } from '../../helpers/appVisibility'
import { useTabContext } from '../../tabs/TabContext'
import FtRetryImage from '../FtRetryImage.vue'

const props = defineProps({
  comments: { type: Array, default: () => [] },
  panelOpen: { type: Boolean, default: false },
  // Comments are loading automatically and will fill in the preview
  loading: { type: Boolean, default: false },
  videoPlaying: { type: Boolean, default: false }
})
const emit = defineEmits(['open'])
const previewId = useId()
const previews = computed(() => props.comments.slice(0, 5))
const currentIndex = ref(0)
const currentComment = computed(() => previews.value[currentIndex.value])
const hideCommentPhotos = computed(() => store.getters.getHideCommentPhotos)
const documentVisible = ref(!isAppHidden())
const { isTabPresented } = useTabContext()
const systemReducedMotion = usePhoneLayout('(prefers-reduced-motion: reduce)')
const reducedMotion = computed(() => store.getters.getReducedMotion === 'on' ||
  (store.getters.getReducedMotion === 'system' && systemReducedMotion.value))

function updateDocumentVisibility() {
  documentVisible.value = !isAppHidden()
}
document.addEventListener('visibilitychange', updateDocumentVisibility)

const previewIds = computed(() => previews.value.map(comment => comment.id).join('\n'))
watch(previewIds, () => {
  currentIndex.value = 0
})

// Each rotation redraws the page while the video already redraws it for every
// frame, so the preview holds still during playback.
watch([previewIds, () => previews.value.length > 1 && !reducedMotion.value && !props.videoPlaying &&
  documentVisible.value && isTabPresented?.value !== false],
([, rotate], _, onCleanup) => {
  if (!rotate) return
  const timer = setInterval(() => {
    currentIndex.value = (currentIndex.value + 1) % previews.value.length
  }, 5000)
  onCleanup(() => clearInterval(timer))
}, { immediate: true })

onBeforeUnmount(() => document.removeEventListener('visibilitychange', updateDocumentVisibility))
</script>

<style scoped src="./PhoneCommentsButton.css" />
<style scoped src="../phonePanelCard.css" />
