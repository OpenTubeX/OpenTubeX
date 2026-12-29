<template>
  <FtPrompt
    autosize
    :label="t('Downloads.Saved Twitch VOD.Add')"
    @click="emit('close')"
  >
    <div class="localVod">
      <p class="localVodDescription">
        {{ t('Downloads.Saved Twitch VOD.Description') }}
      </p>
      <div class="localVodFiles">
        <div
          v-for="row in rows"
          :key="row.kind"
          class="localVodFile"
        >
          <FtButton
            class="localVodButton"
            variant="tonal"
            :label="row.label"
            :icon="row.icon"
            :disabled="busy"
            @click="chooseFile(row.kind)"
          />
          <span
            v-if="row.state.file"
            class="localVodFileName"
            :title="row.state.file.name"
            dir="auto"
          >{{ row.state.file.name }}</span>
          <p
            v-if="row.state.error"
            class="localVodError"
            role="alert"
          >
            {{ row.error }}
          </p>
        </div>
      </div>
      <p
        v-if="summary"
        class="localVodSummary"
        dir="auto"
      >
        {{ summary }}
      </p>
      <FtFlexBox>
        <FtButton
          :label="t('Downloads.Saved Twitch VOD.Add')"
          :icon="['fas', 'plus']"
          :disabled="busy || !ready"
          theme="primary"
          @click="add"
        />
        <FtButton
          :label="t('Cancel')"
          :icon="['fas', 'xmark']"
          :text-color="null"
          :background-color="null"
          @click="emit('close')"
        />
      </FtFlexBox>
    </div>
  </FtPrompt>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, shallowReactive } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../components/FtButton/FtButton.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import store from '../../store/index'
import { formatDate } from '../../helpers/dateFormat'
import { describeLocalTwitchVod, readLocalChat, readLocalMedia } from '../../helpers/localTwitchVod'
import { showToast } from '../../helpers/utils'
import { ytDlp } from '../../helpers/ytDlp'

const emit = defineEmits(['added', 'close'])
const { t, locale } = useI18n()

/** Each picked file with what was read from it, null while that failed or hasn't finished */
const media = shallowReactive({ file: null, info: null, error: false })
const chat = shallowReactive({ file: null, info: null, error: false })
/** How many files are being picked, read or added */
const pending = ref(0)
const busy = computed(() => pending.value > 0)
const ready = computed(() => media.info !== null && chat.info !== null)
/** Whether the chat came with the video, instead of from the user, so that it goes with it too */
let chatIsCompanion = false
let closed = false
onBeforeUnmount(() => { closed = true })

const rows = computed(() => [
  { kind: 'media', state: media, icon: ['fas', 'film'], label: t('Downloads.Saved Twitch VOD.Video File'), error: t('Downloads.Saved Twitch VOD.Invalid Video') },
  { kind: 'chat', state: chat, icon: ['fas', 'message'], label: t('Downloads.Saved Twitch VOD.Chat File'), error: t('Downloads.Saved Twitch VOD.Invalid Chat') }
])
const summary = computed(() => chat.info === null
  ? ''
  : [
      chat.info.title,
      chat.info.channelName,
      chat.info.createdAt === null ? null : formatDate(new Date(chat.info.createdAt), locale.value, store.getters.getDateFormat, { dateStyle: 'medium' })
    ].filter(Boolean).join(' • '))

/**
 * @param {typeof media} state
 * @param {import('../../helpers/localTwitchVod').PickedFile} file
 * @param {(file: import('../../helpers/localTwitchVod').PickedFile) => Promise<object>} read
 */
async function readFile(state, file, read) {
  Object.assign(state, { file, info: null, error: false })
  try {
    state.info = await read(file)
  } catch (error) {
    console.warn('Could not read the picked file', error)
    state.error = true
  }
}

/** @param {'media' | 'chat'} kind */
async function chooseFile(kind) {
  pending.value++
  try {
    const file = await ytDlp.chooseLocalTwitchVodFile(kind)
    if (!file || closed) return
    if (kind === 'chat') {
      chatIsCompanion = false
      await readFile(chat, file, readLocalChat)
      return
    }
    if (chatIsCompanion) Object.assign(chat, { file: null, info: null, error: false })
    chatIsCompanion = Boolean(file.chat) && chat.file === null
    await Promise.all([
      readFile(media, file, readLocalMedia),
      chatIsCompanion ? readFile(chat, file.chat, readLocalChat) : null
    ])
  } catch (error) {
    console.error('Could not open the picked file', error)
    showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] })
  } finally {
    pending.value--
  }
}

async function add() {
  if (busy.value || !ready.value) return
  pending.value++
  try {
    const vod = describeLocalTwitchVod({ media: media.file, mediaInfo: media.info, chat: chat.file, video: chat.info })
    const result = await ytDlp.addLocalTwitchVod(vod)
    if (!result || !('id' in result)) throw new Error(result?.error)
    showToast({ message: t('Downloads.Saved Twitch VOD.Added', { title: vod.title }), icon: ['fas', 'download'] })
    emit('added')
  } catch (error) {
    console.error('Could not add the Twitch VOD', error)
    showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] })
  } finally {
    pending.value--
  }
}
</script>

<style scoped>
.localVod {
  display: grid;
  gap: 16px;
  inline-size: min(460px, 75vi);
  margin-inline: auto;
  text-align: center;
}

.localVodDescription,
.localVodSummary,
.localVodError {
  margin: 0;
}

.localVodDescription {
  color: var(--secondary-text-color);
}

.localVodFiles {
  display: grid;
  gap: 12px;
}

.localVodFile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-inline-size: 0;
}

.localVodButton {
  margin: 0;
}

.localVodFileName {
  max-inline-size: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.localVodError {
  color: var(--error-text-color);
}

.localVodSummary {
  font-weight: 500;
  overflow-wrap: anywhere;
}
</style>
