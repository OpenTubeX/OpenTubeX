<template>
  <FtPrompt
    ref="prompt"
    :label="t('Downloads.Log.Title')"
    fixed-layout
    @click="emit('close')"
  >
    <p
      v-if="lines === null"
      class="downloadLogUnavailable"
    >
      {{ loaded ? t('Downloads.Log.Unavailable') : t('Downloads.Log.Loading') }}
    </p>
    <p
      v-else-if="lines.length === 0"
      class="downloadLogUnavailable"
    >
      {{ t('Downloads.Log.Empty') }}
    </p>
    <!-- One block per line, so a wrapped line indents its continuation -->
    <pre
      v-else
      ref="logContent"
      class="downloadLog"
      dir="ltr"
    ><span
      v-for="(line, index) in lines"
      :key="index"
      class="downloadLogLine"
    >{{ line }}</span></pre>
    <template #footer>
      <FtFlexBox>
        <FtButton
          :label="t('Copy')"
          :icon="['fas', 'copy']"
          :disabled="text === ''"
          @click="copyLog"
        />
        <FtButton
          :label="t('Close')"
          :icon="['fas', 'xmark']"
          @click="emit('close')"
        />
      </FtFlexBox>
    </template>
  </FtPrompt>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import { ytDlp } from '../../helpers/ytDlp'
import { copyToClipboard } from '../../helpers/utils'
import { scrollOverlayToEnd } from '../../helpers/overlayScrollbars'
import { isAppHidden } from '../../helpers/appVisibility'

// yt-dlp prints a few lines per second at most, which this keeps up with
const REFRESH_INTERVAL_MS = 1000
// How close to the end counts as following the log
const FOLLOW_THRESHOLD_PX = 8

const props = defineProps({
  download: { type: Object, required: true }
})
const emit = defineEmits(['close'])
const { t } = useI18n()

const prompt = useTemplateRef('prompt')
const logContent = useTemplateRef('logContent')
/** @type {import('vue').ShallowRef<string[] | null>} */
const lines = shallowRef(null)
const loaded = ref(false)
const text = computed(() => lines.value?.join('\n') ?? '')
const running = computed(() => ['preparing', 'downloading', 'processing', 'pausing'].includes(props.download.status))

let refreshTimer = null
let refreshing = false
// A read requested during another one, which can predate the last lines
let refreshPending = false
let closed = false

async function refresh() {
  if (refreshing) {
    refreshPending = true
    return
  }
  refreshing = true
  try {
    const scroller = prompt.value?.contentScroller
    // A reader who scrolled up keeps their place, one at the end follows the new lines
    const following = !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= FOLLOW_THRESHOLD_PX
    const result = await ytDlp.ytDlpGetDownloadLog(props.download.id)
    if (closed) return
    const unchanged = Array.isArray(result) && Array.isArray(lines.value) && result.length === lines.value.length &&
      result.at(-1) === lines.value.at(-1) && result[0] === lines.value[0]
    loaded.value = true
    if (unchanged) return
    lines.value = Array.isArray(result) ? result : null
    if (following) {
      await nextTick()
      const element = prompt.value?.contentScroller
      if (element && logContent.value) scrollOverlayToEnd(element, logContent.value)
    }
  } catch (error) {
    console.error('Could not read the download log', error)
    loaded.value = true
  } finally {
    refreshing = false
    if (refreshPending && !closed) {
      refreshPending = false
      refresh()
    }
  }
}

function scheduleRefresh() {
  clearTimeout(refreshTimer)
  refreshTimer = null
  if (closed || !running.value) return
  refreshTimer = setTimeout(async () => {
    refreshTimer = null
    // A hidden app reads the log again once it is shown
    if (!isAppHidden()) await refresh()
    scheduleRefresh()
  }, REFRESH_INTERVAL_MS)
}

// The last lines arrive when the download ends
watch(running, async (isRunning) => {
  if (!isRunning) await refresh()
  scheduleRefresh()
})

onMounted(async () => {
  await refresh()
  scheduleRefresh()
})
onBeforeUnmount(() => {
  closed = true
  clearTimeout(refreshTimer)
})

function copyLog() {
  copyToClipboard(text.value, { messageOnSuccess: t('Downloads.Log.Copied') })
}
</script>

<style scoped>
.downloadLog {
  margin: 0;
  font-family: monospace;
  font-size: 0.8rem;
  line-height: 1.4;
  text-align: start;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}

.downloadLogLine {
  display: block;
  padding-inline-start: 2ch;
  text-indent: -2ch;
}

.downloadLogUnavailable {
  color: var(--secondary-text-color);
  text-align: center;
}
</style>
