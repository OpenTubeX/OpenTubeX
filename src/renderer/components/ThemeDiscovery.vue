<template>
  <FtSettingsSubpage
    :open="open"
    :title="t('Theme Discovery.Discover Themes')"
    :icon="['fas', 'magnifying-glass']"
    flush
    @close="emit('close')"
  >
    <div class="themeDiscovery">
      <div class="discoveryToolbar">
        <FtIconButton
          :title="t('Theme Discovery.Refresh')"
          :icon="['fas', 'arrows-rotate']"
          :disabled="loading"
          @click="load(true)"
        />
      </div>
      <div
        ref="scroller"
        v-overlay-scrollbars
        class="discoveryScroller"
        :aria-busy="loading"
      >
        <div ref="content">
          <!-- After a failed later page, the load more button below tries again -->
          <FtStatusMessage
            v-if="loadFailed"
            role="alert"
            :compact="entries.length > 0"
            :message="t('Theme Discovery.Load Error')"
          >
            <FtRetryButton
              v-if="refreshFailed"
              @click="load(true)"
            />
          </FtStatusMessage>
          <FtStatusMessage
            v-if="!loading && !loadFailed && entries.length === 0"
            tone="neutral"
            :icon="['fas', 'palette']"
            :message="t('Theme Discovery.No Themes')"
          />
          <div class="themeGallery">
            <article
              v-for="entry in entries"
              :key="entry.theme.id"
              class="themeCard"
            >
              <div class="themePreview">
                <button
                  v-if="entry.screenshots.length && !failedImages.has(currentScreenshot(entry))"
                  type="button"
                  :aria-label="entry.title"
                  @click="preview = entry"
                >
                  <Transition
                    name="themeScreenshot"
                    mode="out-in"
                  >
                    <span
                      :key="currentScreenshot(entry)"
                      class="themeScreenshotImage"
                    >
                      <FtRetryImage
                        :fallback-icon="['fas', 'file-image']"
                        :src="currentScreenshot(entry)"
                        :alt="entry.title"
                        loading="lazy"
                        referrerpolicy="no-referrer"
                        @error="failedImages.add(currentScreenshot(entry))"
                      />
                    </span>
                  </Transition>
                </button>
                <span v-else>{{ t('Theme Discovery.No Preview') }}</span>
              </div>
              <div
                v-if="entry.screenshots.length > 1"
                class="screenshotChoices"
              >
                <button
                  v-for="(screenshot, index) in entry.screenshots"
                  :key="screenshot"
                  :aria-label="`${entry.title} (${index + 1})`"
                  :aria-pressed="currentScreenshot(entry) === screenshot"
                  @click="selectedScreenshots[entry.theme.id] = screenshot"
                >
                  {{ index + 1 }}
                </button>
              </div>
              <div class="themeDetails">
                <h2>{{ entry.title }}</h2>
                <a
                  v-if="entry.author"
                  :href="`https://github.com/${encodeURIComponent(entry.author)}`"
                >{{ `@${entry.author}` }}</a>
                <p v-if="entry.description">
                  {{ entry.description }}
                </p>
                <div class="themeActions">
                  <FtButton
                    :label="installLabel(entry)"
                    :icon="['fas', hasUpdate(entry) ? 'arrows-rotate' : installed(entry) ? 'check' : 'download']"
                    :disabled="installing !== null || (active(entry) && !hasUpdate(entry))"
                    theme="primary"
                    @click="install(entry)"
                  />
                  <FtButton
                    :label="t('Theme Discovery.View on GitHub')"
                    :icon="['fab', 'github']"
                    @click="openExternalLink(entry.url)"
                  />
                </div>
              </div>
            </article>
          </div>
          <FtLoader
            v-if="loading"
            :label="t('Theme Discovery.Loading')"
            compact
            :tab-loading-indicator="false"
          />
          <FtButton
            v-if="!loading && hasMore && (!autoLoad || loadFailed) && !refreshFailed"
            class="loadMore"
            :label="t('Theme Discovery.Load More')"
            :icon="['fas', 'plus']"
            :disabled="loading"
            @click="load(false)"
          />
          <div
            v-if="autoLoad && hasMore && !loading && !loadFailed"
            v-visibility="autoLoadOptions"
            class="themeAutoLoadSentinel"
          />
        </div>
      </div>
    </div>
  </FtSettingsSubpage>
  <FtPrompt
    v-if="preview && open"
    :label="preview.title"
    fixed-layout
    @click="preview = null"
  >
    <template #label="{ labelId }">
      <div class="screenshotHeader">
        <h2 :id="labelId">
          {{ preview.title }}
        </h2>
        <FtIconButton
          :title="t('Close')"
          :icon="['fas', 'xmark']"
          @click="preview = null"
        />
      </div>
    </template>
    <!-- FtPrompt stops touchend before Swiper's document listener receives it. -->
    <div
      class="fullScreenshotStage"
      @touchend="screenshotSwiper?.onTouchEnd?.($event)"
    >
      <Transition
        name="themeScreenshot"
        mode="out-in"
      >
        <Swiper
          v-if="!failedImages.has(currentScreenshot(preview))"
          :key="currentScreenshot(preview)"
          class="screenshotZoom"
          :modules="[Zoom]"
          :zoom="{ maxRatio: 5 }"
          @swiper="screenshotSwiper = $event"
        >
          <SwiperSlide>
            <div class="swiper-zoom-container">
              <FtRetryImage
                :fallback-icon="['fas', 'file-image']"
                class="fullThemeScreenshot"
                :src="currentScreenshot(preview)"
                :alt="preview.title"
                referrerpolicy="no-referrer"
                @error="failedImages.add(currentScreenshot(preview))"
              />
            </div>
          </SwiperSlide>
        </Swiper>
        <p v-else>
          {{ t('Theme Discovery.No Preview') }}
        </p>
      </Transition>
    </div>
    <template #footer>
      <div
        v-if="preview.screenshots.length > 1"
        class="screenshotNavigation"
      >
        <FtIconButton
          :title="t('Video.Previous')"
          :icon="['fas', 'angle-left']"
          @click="switchPreview(-1)"
        />
        <span aria-live="polite">{{ `${preview.screenshots.indexOf(currentScreenshot(preview)) + 1} / ${preview.screenshots.length}` }}</span>
        <FtIconButton
          :title="t('Video.Next')"
          :icon="['fas', 'angle-right']"
          @click="switchPreview(1)"
        />
      </div>
    </template>
  </FtPrompt>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { vVisibility } from '../directives/vVisibility.js'
import { useI18n } from 'vue-i18n'
import { Swiper, SwiperSlide } from 'swiper/vue'
import { Zoom } from 'swiper/modules'
import 'swiper/css'
import 'swiper/css/zoom'
import FtButton from './FtButton/FtButton.vue'
import FtRetryButton from './FtRetryButton.vue'
import FtStatusMessage from './FtStatusMessage/FtStatusMessage.vue'
import FtRetryImage from './FtRetryImage.vue'
import FtPrompt from './FtPrompt/FtPrompt.vue'
import FtIconButton from './FtIconButton/FtIconButton.vue'
import FtLoader from './FtLoader/FtLoader.vue'
import FtSettingsSubpage from './FtSettingsSubpage/FtSettingsSubpage.vue'
import store from '../store/index'
import { customThemeValue } from '../../customTheme'
import { saveCustomTheme } from '../helpers/customTheme'
import { loadThemeFeed } from '../helpers/themeDiscovery'
import { restoreOverlayScrollTop } from '../helpers/overlayScrollbars'
import { useScrollClamp } from '../composables/useScrollClamp'
import { openExternalLink, showToast } from '../helpers/utils'

const props = defineProps({ open: Boolean })
const emit = defineEmits(['close'])
const { t } = useI18n()
const entries = ref([])
const loading = ref(false)
const loadFailed = ref(false)
/** Whether the failed request loaded the first page, which Retry loads again, rather than the next one */
const refreshFailed = ref(false)
const hasMore = ref(false)
const installing = ref(null)
const preview = ref(null)
/** @type {import('vue').ShallowRef<import('swiper').Swiper | null>} */
const screenshotSwiper = shallowRef(null)
const scroller = useTemplateRef('scroller')
const content = useTemplateRef('content')
const clampScroll = useScrollClamp(scroller, content)
const selectedScreenshots = reactive({})
const failedImages = reactive(new Set())
const autoLoad = computed(() => store.getters.getGeneralAutoLoadMorePaginatedItemsEnabled)
const autoLoadOptions = computed(() => ({
  callback: loadNextIfVisible,
  intersection: { root: scroller.value },
}))
const installedThemes = computed(() => store.getters.getCustomThemes)
let page = 1
let controller

watch(() => props.open, async (open) => {
  controller?.abort()
  if (!open) {
    preview.value = null
    return
  }
  loading.value = true
  await nextTick()
  if (!props.open) return
  restoreOverlayScrollTop(scroller.value, 0)
  await load(true)
}, { immediate: true })

onBeforeUnmount(() => controller?.abort())

function loadNextIfVisible(visible) {
  if (visible && props.open && autoLoad.value && hasMore.value && !loading.value && !loadFailed.value) {
    load(false)
  }
}

async function load(refresh) {
  controller?.abort()
  const request = new AbortController()
  controller = request
  loading.value = true
  loadFailed.value = false
  refreshFailed.value = false
  try {
    const result = await loadThemeFeed(refresh ? 1 : page, AbortSignal.any([
      request.signal, AbortSignal.timeout(20_000)
    ]))
    if (request.signal.aborted) return
    if (refresh) {
      entries.value = result.themes
      page = 2
      failedImages.clear()
      for (const key of Object.keys(selectedScreenshots)) delete selectedScreenshots[key]
    } else {
      const ids = new Set(entries.value.map(entry => entry.theme.id))
      entries.value.push(...result.themes.filter(entry => !ids.has(entry.theme.id)))
      page++
    }
    hasMore.value = result.hasMore
  } catch (error) {
    if (!request.signal.aborted) {
      console.error('Failed to load the theme gallery', error)
      loadFailed.value = true
      refreshFailed.value = refresh
    }
  } finally {
    if (controller === request) {
      loading.value = false
      await nextTick()
      clampScroll()
    }
  }
}

function currentScreenshot(entry) {
  return selectedScreenshots[entry.theme.id] ?? entry.screenshots[0]
}

function switchPreview(direction) {
  const entry = preview.value
  const index = entry.screenshots.indexOf(currentScreenshot(entry))
  selectedScreenshots[entry.theme.id] = entry.screenshots[
    (index + direction + entry.screenshots.length) % entry.screenshots.length
  ]
}

function installed(entry) {
  return installedThemes.value.some(theme => theme.id === entry.theme.id)
}

function hasUpdate(entry) {
  const saved = installedThemes.value.find(theme => theme.id === entry.theme.id)
  return saved && saved.discussionThemeHash !== entry.theme.discussionThemeHash
}

function active(entry) {
  return store.getters.getBaseTheme === customThemeValue(entry.theme.id)
}

function installLabel(entry) {
  if (installing.value === entry.theme.id) return t('Theme Discovery.Loading')
  if (hasUpdate(entry)) return t('Theme Discovery.Update and Apply')
  if (active(entry)) return t('Theme Discovery.Applied')
  return installed(entry) ? t('Theme Discovery.Apply Theme') : t('Theme Discovery.Install and Apply')
}

async function install(entry) {
  if (installing.value !== null) return
  installing.value = entry.theme.id
  const settingsProfile = store.getters.getProfileSettingsTarget
  try {
    if (!installed(entry) || hasUpdate(entry)) {
      await store.dispatch('updateCustomThemes', () => saveCustomTheme(entry.theme))
    }
    // Another profile can be active by now, which keeps its theme.
    if (settingsProfile === store.getters.getProfileSettingsTarget &&
      !await store.dispatch('updateBaseTheme', customThemeValue(entry.theme.id))) throw new Error('The base theme was not saved')
    showToast({ message: t('Settings.Theme Settings.Custom Theme.Theme Saved'), icon: ['fas', 'check'] })
  } catch (error) {
    console.error('Failed to install the theme', error)
    showToast({ message: t('Settings.Theme Settings.Custom Theme.Unable to Save'), icon: ['fas', 'triangle-exclamation'] })
  } finally {
    installing.value = null
  }
}
</script>

<style scoped>
.themeDiscovery {
  display: flex;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
}

.discoveryToolbar {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
  padding: 16px;
}

.discoveryScroller {
  flex: 1;
  min-block-size: 0;
  overflow-y: auto;
  padding-block: 0 16px;
  padding-inline: 16px;
}

.themeGallery {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
  gap: 20px;
}

.themeCard {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  border-radius: var(--shape-corner-large);
  background: var(--secondary-card-bg-color);
}

.themePreview {
  flex-shrink: 0;
  aspect-ratio: 16 / 9;
  display: grid;
  place-items: center;
  background: var(--bg-color);
  border-radius: inherit;
}

.themePreview button,
.themeScreenshotImage,
.themePreview img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  border-radius: inherit;
}

.themeScreenshotImage {
  position: relative;
}

.themeScreenshotImage .retryImagePlaceholder,
.fullThemeScreenshot.retryImagePlaceholder {
  display: grid;
  place-items: center;
  inline-size: 100%;
  block-size: 100%;
  color: var(--secondary-text-color);
}

.themeScreenshotImage .retryImagePlaceholder :deep(.ft-icon__glyph),
.fullThemeScreenshot.retryImagePlaceholder :deep(.ft-icon__glyph) {
  block-size: 48px;
  inline-size: 48px;
}

.themePreview button {
  padding: 0;
  border: 0;
  background: transparent;
  cursor: zoom-in;
}

.screenshotHeader {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 16px;

  /* The prompt card pads its top by only 3px; match its 16px side inset. */
  margin-block: 13px 16px;
}

@media (width <= 600px), (height <= 600px) {
  /* Phone prompts already pad the card's top by its 12px side inset. */
  .screenshotHeader {
    margin-block-start: 0;
  }
}

.screenshotHeader h2 {
  flex: 1;
  min-inline-size: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.fullScreenshotStage {
  display: grid;
  place-items: center;
  block-size: max(120px, calc(90dvb - 150px));
}

.screenshotZoom {
  inline-size: 100%;
  block-size: 100%;
  min-inline-size: 0;
  min-block-size: 0;
}

.fullThemeScreenshot {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  min-block-size: 0;
  object-fit: contain;
}

.screenshotNavigation {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
}

.themeScreenshot-enter-active,
.themeScreenshot-leave-active {
  transition: opacity var(--motion-fast-effects);
}

.themeScreenshot-enter-from,
.themeScreenshot-leave-to {
  opacity: 0;
}

.themePreview img {
  aspect-ratio: 16 / 9;
  object-fit: contain;
}

.screenshotChoices {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  padding: 8px;
}

.screenshotChoices button {
  transition: background-color var(--motion-fast-effects), color var(--motion-fast-effects), border-radius var(--motion-fast-spatial);
  min-inline-size: 36px;
  min-block-size: 36px;
  border: 1px solid var(--border-color);
  border-radius: var(--shape-corner-small);
  background: var(--card-bg-color);
  color: var(--primary-text-color);
  cursor: pointer;
}

.screenshotChoices button[aria-pressed='true'] {
  background: var(--selected-container-color);
  color: var(--on-selected-container-color);
}

.screenshotChoices button:hover {
  background: var(--side-nav-hover-color);
  color: var(--side-nav-hover-text-color);
}

.screenshotChoices button[aria-pressed='true']:hover {
  background: var(--selected-container-hover-color);
  color: var(--on-selected-container-color);
}

.screenshotChoices button:active {
  border-radius: var(--shape-corner-extra-small);
}

.screenshotChoices button:focus-visible,
.themePreview button:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 2px;
}

.themeDetails {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 16px;
  overflow-wrap: anywhere;
}

.themeDetails > a {
  align-self: flex-start;
}

.themeDetails h2 {
  margin-block: 0 8px;
  font-size: 1.2em;
  letter-spacing: -0.01em;
}

.themeDetails p {
  white-space: pre-line;
}

.themeActions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-block-start: auto;
  padding-block-start: 16px;
}

.themeActions .btn {
  min-inline-size: 0;
  block-size: auto;
  margin: 0;
  padding-inline: 10px;
  white-space: normal;
}

.loadMore {
  margin-block-start: 20px;
  margin-inline: auto;
}

.themeAutoLoadSentinel {
  block-size: 1px;
}
</style>
