import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref } from 'vue'

import { mountComponent, setUpComponent } from '../helpers/mount-component.mjs'
import { loadWatch } from '../helpers/watch.mjs'

test('offline reloadCommentData preserves loaded comments without starting a request', async () => {
  const commentData = ref([{ id: 'loaded-comment' }])
  const sortOrder = ref('top')
  let requests = 0
  const { reloadCommentData: run } = await setUpComponent('src/renderer/components/CommentSection/CommentSection.vue', {
    props: { offline: true },
    stand: {
      store: { getters: { getActiveProfile: {} } },
      loadCommentPins: async () => [],
      commentData,
      sortOrder,
      getCommentData() { requests++ },
    },
  })
  run('newest')
  assert.equal(commentData.value[0]?.id, 'loaded-comment')
  assert.equal(sortOrder.value, 'top')
  assert.equal(requests, 0)
})

test('changing videos clears the previous video SponsorBlock segments', async () => {
  const { methods: { resetVideoState: reset } } = await loadWatch({ MANIFEST_TYPE_DASH: 'dash', MUSIC_MEDIA_TYPE: { UNKNOWN: 'unknown' } })
  const watch = {
    sponsorBlockInfo: { segments: [{ uuid: 'previous-video' }] },
    playlistScrollPositions: {},
    tabRoute: { query: {} },
    clearLiveReminderStartTimer() {},
    forgetPlayerHandoffState() {},
    updateTitle() {},
  }
  reset.call(watch)
  assert.equal(watch.sponsorBlockInfo.segments.length, 0)
})

test('offline replay seeks preserve messages and resume at the latest position on reconnect', async () => {
  let clears = 0
  const seeks = []
  const { props } = await mountComponent('src/renderer/components/WatchVideoLiveChat/WatchVideoLiveChat.vue', {
    props: { offline: true, currentTime: 60, seekRequest: null, videoId: 'video', channelId: 'channel' },
    stand: {
      store: { getters: {} },
      isReplay: ref(true),
      liveChatInstance: { seekTo(position) { seeks.push(position) } },
      clearChat() { clears++ },
      releaseReplayComments() {},
      requestMoreReplayComments() {},
      onMounted() {},
    },
    load: { shallow: true },
  })
  const seek = { seconds: 120 }
  Object.assign(props, { currentTime: 120, seekRequest: seek })
  await nextTick()
  props.currentTime = 150
  await nextTick()
  assert.equal(clears, 0)
  assert.deepEqual(seeks, [])
  props.offline = false
  await nextTick()
  assert.equal(clears, 1)
  assert.deepEqual(seeks, [150_000])
})

async function mountTranscript() {
  const { props, bindings: { selectedCaptionIndex } } = await mountComponent('src/renderer/components/WatchVideoTranscript/WatchVideoTranscript.vue', {
    props: { offline: false, captions: [{ url: 'first' }, { url: 'second' }], preferredCaptionIndex: 0 },
    stand: { ResizeObserver: class {}, document: { fonts: { addEventListener() {} } }, store: { getters: {} } },
    load: { shallow: true },
  })
  return { props, selectedCaptionIndex }
}

test('offline caption preference changes preserve the selection and apply after reconnect', async () => {
  const { props, selectedCaptionIndex } = await mountTranscript()
  Object.assign(props, { offline: true, preferredCaptionIndex: 1 })
  await nextTick()
  assert.equal(selectedCaptionIndex.value, '0')
  props.offline = false
  await nextTick()
  assert.equal(selectedCaptionIndex.value, '1')
})

test('reconnecting preserves a manually selected caption when the preference did not change', async () => {
  const { props, selectedCaptionIndex } = await mountTranscript()
  selectedCaptionIndex.value = '1'
  props.offline = true
  await nextTick()
  props.offline = false
  await nextTick()
  assert.equal(selectedCaptionIndex.value, '1')
})
