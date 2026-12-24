<template>
  <FtCard
    v-if="shownDescription.length > 0 || hasMetadata || $slots.stats"
    ref="descriptionCard"
    :class="{
      videoDescription: true,
      short: !isExpanded,
      alwaysExpanded
    }"
    @click="expandDescriptionWithClick"
  >
    <div
      v-if="shownDescription.length > 0"
      class="descriptionActions"
    >
      <FtIconButton
        v-if="translationAvailable"
        class="descriptionTranslationButton"
        :title="translationButtonTitle"
        :icon="['fas', translationLoading ? 'arrows-rotate' : 'language']"
        :spin="translationLoading"
        :disabled="translationLoading"
        :theme="translatedText === null ? 'base' : 'primary'"
        @click="toggleTranslation"
      />
      <FtIconButton
        class="descriptionCopyButton"
        :title="t('Description.Copy Description')"
        :icon="['fas', 'copy']"
        theme="base"
        @click="copyDescription"
      />
    </div>
    <div
      ref="descriptionScroll"
      v-overlay-scrollbars="!alwaysExpanded"
      class="descriptionScroll"
      :class="{ descriptionFadeTop, descriptionFadeBottom }"
      @scroll="updateDescriptionFadeState"
    >
      <div
        v-if="$slots.stats"
        class="descriptionStats"
      >
        <slot name="stats" />
      </div>
      <FtTimestampCatcher
        ref="descriptionContainer"
        class="description"
        :input-html="processedShownDescription"
        :link-tab-index="linkTabIndex"
        @timestamp-event="onTimestamp"
      />
      <div
        v-if="(contentDisclosures?.length ?? 0) > 0"
        class="contentDisclosureSection"
      >
        <h3 class="contentDisclosureTitle">
          {{ t('Video.How this was made') }}
        </h3>
        <div
          v-for="(item, index) in contentDisclosures"
          :key="index"
          class="contentDisclosureItem"
        >
          <div class="contentDisclosureHeader">
            {{ item.label }}
          </div>
          <div
            v-if="item.description"
            class="contentDisclosureBody"
          >
            {{ item.description }}
          </div>
          <div
            v-if="item.attribution"
            class="contentDisclosureAttribution"
          >
            {{ item.attribution }}
          </div>
        </div>
      </div>
      <bdi
        v-if="license"
        class="license"
      >
        {{ license }}
      </bdi>
      <template v-if="games.length > 0">
        <h3 class="gamesHeading">
          {{ $t("Description.Games") }}
        </h3>
        <ul class="gameList">
          <li
            v-for="(game, index) in shownGames"
            :key="game.channelId ?? index"
          >
            <component
              :is="game.channelId ? 'RouterLink' : 'div'"
              :to="`/channel/${game.channelId}`"
              :data-tab-title="game.title"
              :tabindex="game.channelId ? linkTabIndex : null"
              class="game"
            >
              <FtRetryImage
                v-if="game.thumbnail"
                :fallback-icon="['fas', 'gamepad']"
                :src="game.thumbnail"
                class="gameBoxArt"
                alt=""
                loading="lazy"
              />
              <span class="gameText">
                <bdi class="gameTitle">{{ game.title }}</bdi>
                <bdi
                  v-if="game.subtitle"
                  class="gameSubtitle"
                >{{ game.subtitle }}</bdi>
              </span>
            </component>
          </li>
        </ul>
      </template>
      <template v-if="musicTracks.length > 0">
        <h3 class="musicHeading">
          {{ t('Description.Music') }}
        </h3>
        <ul class="musicTrackList">
          <li
            v-for="(track, index) in shownMusicTracks"
            :key="index"
            class="musicTrack"
          >
            <FtRetryImage
              v-if="track.thumbnail"
              :fallback-icon="['fas', 'music']"
              :src="track.thumbnail"
              class="musicTrackArt"
              alt=""
              loading="lazy"
            />
            <span class="musicTrackText">
              <component
                :is="track.videoId || track.playlistId ? 'RouterLink' : 'bdi'"
                :to="track.videoId ? `/watch/${track.videoId}` : track.playlistId && `/playlist/${track.playlistId}`"
                :data-tab-title="track.title"
                :tabindex="track.videoId || track.playlistId ? linkTabIndex : null"
                class="musicTrackTitle"
              >{{ track.title }}</component>
              <component
                :is="track.channelId ? 'RouterLink' : 'bdi'"
                v-if="track.artist"
                :to="track.channelId && `/channel/${track.channelId}`"
                :data-tab-title="track.artist"
                :tabindex="track.channelId ? linkTabIndex : null"
                class="musicTrackArtist"
              >{{ track.artist }}</component>
              <bdi
                v-if="track.album"
                class="musicTrackDetail"
              >{{ track.album }}</bdi>
              <bdi
                v-if="track.label"
                class="musicTrackDetail"
              >{{ track.label }}</bdi>
              <bdi
                v-if="track.license"
                class="musicTrackDetail"
              >{{ track.license }}</bdi>
            </span>
          </li>
        </ul>
      </template>
      <template
        v-for="(section, sectionIndex) in sections"
        :key="sectionIndex"
      >
        <h3 class="descriptionSectionHeading">
          {{ section.title }}
        </h3>
        <ul class="descriptionSectionList">
          <li
            v-for="(item, index) in section.items"
            :key="index"
            class="descriptionSectionItem"
          >
            <FtRetryImage
              v-if="item.thumbnail"
              :fallback-icon="['fas', item.playlistId ? 'podcast' : 'circle-user']"
              :src="item.thumbnail"
              class="descriptionSectionImage"
              alt=""
              loading="lazy"
            />
            <span class="descriptionSectionText">
              <component
                :is="item.playlistId ? 'RouterLink' : 'bdi'"
                :to="item.playlistId && `/playlist/${item.playlistId}`"
                :data-tab-title="item.title"
                :tabindex="item.playlistId ? linkTabIndex : null"
                class="descriptionSectionTitle"
              >{{ item.title }}</component>
              <bdi
                v-for="detail in item.details"
                :key="detail"
                class="descriptionSectionDetail"
              >{{ detail }}</bdi>
            </span>
          </li>
        </ul>
      </template>
      <div
        v-if="tags.length > 0"
        class="videoTags"
      >
        <strong>{{ t('Description.Video Tags') }}</strong>
        <ul class="videoTagList">
          <li
            v-for="tag in tags"
            :key="tag"
            class="videoTag"
            dir="auto"
          >
            <router-link
              v-if="!hideSearchBar"
              class="videoTagLink"
              :title="$t('Channel.About.Tags.Search for', { tag })"
              :to="{
                path: `/search/${encodeURIComponent(tag)}`,
                query: searchSettings
              }"
              :tabindex="linkTabIndex"
            >
              {{ tag }}
            </router-link>
            <span
              v-else
              class="videoTagLink"
            >
              {{ tag }}
            </span>
          </li>
        </ul>
      </div>
      <span
        ref="descriptionContentEnd"
        class="descriptionContentEnd"
        aria-hidden="true"
      />
    </div>
    <button
      v-if="showControls && !alwaysExpanded"
      type="button"
      class="descriptionStatus"
      :aria-expanded="isExpanded"
      @click="isExpanded ? collapseDescription() : expandDescription()"
      @keydown.space.stop
      @keyup.space.stop
    >
      <span>{{ isExpanded ? t('Description.Collapse Description') : t('Description.Expand Description') }}</span>
      <FtIcon
        :icon="['fas', isExpanded ? 'angle-up' : 'angle-down']"
        aria-hidden="true"
      />
    </button>
  </FtCard>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import { onBeforeUnmount, onMounted, ref, computed, nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import FtCard from '../ft-card/ft-card.vue'
import { FtIcon } from '@opentubex/icons'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtTimestampCatcher from '../FtTimestampCatcher.vue'

import { getDescriptionText, linkifyDescription, linkifyHashtagsAndHandles } from '../../helpers/descriptionLinks'
import { copyToClipboard } from '../../helpers/utils'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { getDescriptionLinkIconHtml } from '../../helpers/descriptionLinkIcons'
import { escapeHTML } from '../../helpers/feed-metadata'
import { useTabContext } from '../../tabs/TabContext'
import { useTextTranslation } from '../../composables/useTextTranslation'

import store from '../../store/index'
import { isRendered } from '../../helpers/rendered'
import { fitSearchSettings, getSearchRouteQuery } from '../../../searchSettings.js'

const props = defineProps({
  /** HTML, e.g. parsed text runs from the local API. Plain text has to be escaped. */
  description: {
    type: String,
    default: ''
  },
  descriptionHtml: {
    type: String,
    default: ''
  },
  tags: {
    type: Array,
    default: () => [],
  },
  /** The platform that the tags search, or null for the one the tab searches */
  tagPlatform: {
    type: String,
    default: 'youtube'
  },
  license: {
    type: String,
    default: null,
  },
  /** @type {import('vue').PropType<import('../../helpers/video-games').LocalVideoGame[]>} */
  games: {
    type: Array,
    default: () => [],
  },
  /** @type {import('vue').PropType<import('../../helpers/video-music').VideoMusicTrack[]>} */
  /** @type {import('vue').PropType<import('../../helpers/video-description-sections').VideoDescriptionSection[]>} */
  sections: {
    type: Array,
    default: () => [],
  },
  musicTracks: {
    type: Array,
    default: () => [],
  },
  contentDisclosures: {
    type: Array,
    default: () => [],
  },
  /** Starts expanded, while still letting the user collapse it. */
  expanded: { type: Boolean, default: false },
  alwaysExpanded: {
    type: Boolean,
    default: false,
  }
})

const emit = defineEmits(['timestamp-event'])
const { t } = useI18n()

const descriptionScroll = useTemplateRef('descriptionScroll')
const descriptionContentEnd = useTemplateRef('descriptionContentEnd')
const descriptionContainer = useTemplateRef('descriptionContainer')
const descriptionCard = useTemplateRef('descriptionCard')
const showFullDescription = ref(props.expanded)
const showControls = ref(false)
let userWantsExpandedDescription = props.expanded
const descriptionFadeTop = ref(false)
const descriptionFadeBottom = ref(false)
const isExpanded = computed(() => props.alwaysExpanded || showFullDescription.value)

const originalDescriptionContent = computed(() => {
  let shownDescription = ''
  let descriptionText = props.description
  if (props.descriptionHtml !== '') {
    const parsed = parseDescriptionHtml(props.descriptionHtml)

    // Invidious can return empty HTML elements such as `<p></p>`.
    // Template contents stay inert while extracting text from remote HTML.
    const template = document.createElement('template')
    template.innerHTML = parsed
    const plainText = template.content.textContent ?? ''

    if (!/^\s*$/.test(plainText)) {
      descriptionText ||= plainText
      shownDescription = linkifyHashtagsAndHandles(parsed)
    }
  } else if (!/^\s*$/.test(props.description)) {
    shownDescription = linkifyDescription(props.description)
    descriptionText = getDescriptionText(props.description)
  }
  return { html: shownDescription, text: descriptionText }
})
const {
  available: translationAvailable,
  loading: translationLoading,
  translatedText,
  targetLanguageName: translationLanguageName,
  toggleTranslation
} = useTextTranslation(() => originalDescriptionContent.value.text, 'getEnableDescriptionTranslations', 'getAutoTranslateDescriptions')
const translationButtonTitle = computed(() => {
  if (translationLoading.value) return t('Text Translation.Translating, please wait')
  if (translatedText.value !== null) return t('Comments.Show original')
  return t('Comments.Translate to {language}', { language: translationLanguageName.value })
})
const descriptionContent = computed(() => {
  if (translatedText.value === null) return originalDescriptionContent.value
  return { html: linkifyDescription(escapeHTML(translatedText.value)), text: translatedText.value }
})
const shownDescription = computed(() => descriptionContent.value.html)

const processedShownDescription = computed(() => {
  if (shownDescription.value === '') { return '' }

  return processDescriptionHtml(shownDescription.value, linkTabIndex.value)
})

const linkTabIndex = computed(() => {
  return isExpanded.value ? '0' : '-1'
})

// drop the channel ids when channel links are disabled, so that the games render as plain text
const shownGames = computed(() => {
  if (!store.getters.getDisableChannelLinks) {
    return props.games
  }

  return props.games.map(game => ({ ...game, channelId: undefined }))
})

const shownMusicTracks = computed(() => {
  if (!store.getters.getDisableChannelLinks) {
    return props.musicTracks
  }

  return props.musicTracks.map(track => ({ ...track, channelId: undefined }))
})

/**
 * @param {number} timestamp
 */
function onTimestamp(timestamp) {
  emit('timestamp-event', timestamp)
}

async function copyDescription() {
  await copyToClipboard(descriptionContent.value.text, {
    messageOnSuccess: t('Description.Description Copied')
  })
}

/**
 @param {PointerEvent} e
 */
function expandDescriptionWithClick(e) {
  // Links and controls handle their own clicks, including clicks on their children.
  if (props.alwaysExpanded || isExpanded.value || e.target.closest('a, button, [role="button"]')) { return }

  expandDescription()
}

/**
 * Enables user to view entire contents of description
 */
function expandDescription() {
  if (isExpanded.value) { return }
  userWantsExpandedDescription = true
  showFullDescription.value = true
}

/**
 * Enables user to collapse contents of description
 */
function collapseDescription() {
  restoreOverlayScrollTop(descriptionScroll.value, 0)
  userWantsExpandedDescription = false
  showFullDescription.value = false
}

const { tabId: injectedTabId, isTabPresented } = useTabContext()
const tabId = injectedTabId ?? 'web'

const hideSearchBar = computed(() => store.getters.getHideSearchBar)
// Tags search the platform of the video, whichever the tab searches
const searchSettings = computed(() => {
  const settings = store.getters.getSearchSettings(tabId)
  return getSearchRouteQuery(fitSearchSettings(settings, props.tagPlatform ?? settings.platform))
})

let hasMeasured = false

const hasMetadata = computed(() => props.tags.length > 0 || props.games.length > 0 || props.musicTracks.length > 0 || props.sections.length > 0 || Boolean(props.license) || (props.contentDisclosures?.length ?? 0) > 0)

/**
 * Returns true when description content does not overflow description container
 * Useful for hiding description expansion/contraction controls
 */
function isShortDescription() {
  const descriptionElem = descriptionContainer.value?.$el
  if (!descriptionElem) { return false }

  // Preserve the original four-line expansion threshold with the taller preview.
  const collapsedHeight = 4 * Number.parseFloat(getComputedStyle(descriptionElem).lineHeight)
  if (!hasMetadata.value) {
    return descriptionElem.scrollHeight <= collapsedHeight + 1
  }

  // Metadata sections render below the text, so measure every rendered block up to the content end.
  let top = Infinity
  let bottom = -Infinity
  for (let element = descriptionElem; element && element !== descriptionContentEnd.value; element = element.nextElementSibling) {
    const bounds = element.getBoundingClientRect()
    if (bounds.height === 0) { continue }
    top = Math.min(top, bounds.top)
    bottom = Math.max(bottom, bounds.bottom)
  }
  return bottom - top <= collapsedHeight + 1
}

// To verify whether or not the description is too short for displaying
// description controls, we need to check the description's dimensions.
// A tab can mount while it isn't the one on screen (background preload, session
// restore). A hidden description reads 0 for every dimension, which would
// misdetect it as short and leave it permanently expanded with no collapse
// control, and measuring one in a background tab would lay out the hidden tab.
// Only measure once the element is shown, retrying when the tab is first
// presented.
function measureDescription() {
  if (hasMeasured || props.alwaysExpanded) {
    return
  }

  const descriptionElem = descriptionContainer.value?.$el
  if (!descriptionElem || !isRendered(descriptionElem) || (
    descriptionElem.clientHeight === 0 && descriptionElem.scrollHeight === 0 &&
    (!hasMetadata.value || !descriptionCard.value?.$el?.clientHeight)
  )) {
    return
  }

  const shortDescription = isShortDescription()
  showFullDescription.value = shortDescription || userWantsExpandedDescription
  showControls.value = !shortDescription
  hasMeasured = true

  nextTick(updateDescriptionLayout)
}

function updateDescriptionLayout(knownVisible = false) {
  // A background tab updates it once presented.
  const card = descriptionCard.value?.$el
  if (!knownVisible && card && !isRendered(card)) return
  if (isExpanded.value && descriptionScroll.value && descriptionContentEnd.value) {
    clampOverlayScrollTop(descriptionScroll.value, descriptionContentEnd.value)
  }
  updateDescriptionFadeState()
}

let descriptionResizeObserver = null
let cardInlineSize = 0
let remeasureFrame = 0

/**
 * A narrower or wider card rewraps the text, which can cross the four-line threshold.
 * Only its inline size counts, so the card's own height changes cannot retrigger it.
 * The next frame applies the result, outside of the ResizeObserver delivery.
 * @param {ResizeObserverEntry[]} entries
 */
function onDescriptionResize(entries) {
  const cardEntry = entries.find(entry => entry.target === descriptionCard.value?.$el)
  const inlineSize = cardEntry?.contentBoxSize[0]?.inlineSize
  // A hidden card, such as in a closed panel, reports 0×0. Its text has not
  // rewrapped, so it keeps its measurement until it shows again.
  const hidden = cardEntry !== undefined && cardEntry.contentRect.width === 0 && cardEntry.contentRect.height === 0
  if (inlineSize !== undefined && !hidden && inlineSize !== cardInlineSize) {
    const isInitialMeasurement = cardInlineSize === 0 && !hasMeasured
    cardInlineSize = inlineSize
    if (isInitialMeasurement) {
      // Initial observation runs right after natural layout, before first paint.
      measureDescription()
    } else {
      cancelAnimationFrame(remeasureFrame)
      remeasureFrame = requestAnimationFrame(() => {
        hasMeasured = false
        measureDescription()
      })
    }
  }
  updateDescriptionLayout(cardEntry !== undefined && !hidden)
}

function observeDescriptionElements() {
  descriptionResizeObserver?.disconnect()
  if (descriptionScroll.value) {
    descriptionResizeObserver?.observe(descriptionScroll.value)
  }
  const descriptionCardElement = descriptionCard.value?.$el
  if (descriptionCardElement) {
    descriptionResizeObserver?.observe(descriptionCardElement)
  }
}

onMounted(() => {
  if (typeof ResizeObserver === 'function') {
    descriptionResizeObserver = new ResizeObserver(onDescriptionResize)
    observeDescriptionElements()
  }
  if (!descriptionResizeObserver || !descriptionCard.value?.$el) {
    measureDescription()
    nextTick(() => updateDescriptionLayout())
  }
})

onBeforeUnmount(() => {
  descriptionResizeObserver?.disconnect()
  cancelAnimationFrame(remeasureFrame)
})

watch(isExpanded, () => nextTick(updateDescriptionLayout))
watch([shownDescription, translationAvailable, () => props.tags, () => props.games, () => props.musicTracks, () => props.sections, () => props.license, () => props.contentDisclosures], async () => {
  // Metadata can arrive or disappear after the card has mounted, and the translate
  // button narrows the text once language detection offers it.
  // Control visibility follows the content, independently of the user's expansion choice.
  hasMeasured = false
  await nextTick()
  observeDescriptionElements()
  measureDescription()
  updateDescriptionLayout()
}, { deep: true })

watch(() => props.expanded, (expanded) => {
  // The card is not rendered without description content or metadata.
  if (!expanded && descriptionScroll.value) restoreOverlayScrollTop(descriptionScroll.value, 0)
  userWantsExpandedDescription = expanded
  // Short descriptions stay fully shown; unmeasured ones apply the choice when measured.
  if (showControls.value) showFullDescription.value = expanded
})

watch(() => props.alwaysExpanded, (alwaysExpanded, wasAlwaysExpanded) => {
  if (!alwaysExpanded && wasAlwaysExpanded) {
    nextTick(measureDescription)
  }
})

if (isTabPresented) {
  watch(isTabPresented, (presented) => {
    if (presented) {
      nextTick(() => {
        measureDescription()
        updateDescriptionLayout()
      })
    }
  })
}

function updateDescriptionFadeState() {
  const element = descriptionScroll.value
  descriptionFadeTop.value = (element?.scrollTop ?? 0) > 1
  descriptionFadeBottom.value = element != null &&
    element.scrollHeight - element.clientHeight - element.scrollTop > 1
}

/**
 * @param {string} descriptionText
 * @returns {string}
 */
function parseDescriptionHtml(descriptionText) {
  // Attributes match through their closing quote, so remote text can't take quadratic time
  return descriptionText
    .replaceAll(/href="([^"]*)"/g, (attribute, href) => {
      // Unwrap YouTube's redirect links, leaving other links and their parameters alone
      const redirect = /^(?:https:\/\/www\.youtube\.com)?\/redirect\?(.*)$/.exec(href)
      const target = redirect && new URLSearchParams(redirect[1].replaceAll('&amp;', '&')).get('q')
      return target ? `href="${target.replaceAll('"', '%22')}"` : attribute
    })
    .replaceAll('target="_blank"', '')
    .replaceAll(/rel="nofollow\snoopener"/g, '')
    .replaceAll(/class="[^"\n]*"/g, '')
    .replaceAll(/id="[^"\n]*"/g, '')
    .replaceAll(/data-target-new-window="[^"\n]*"/g, '')
    .replaceAll(/data-url="[^"\n]*"/g, '')
    .replaceAll(/data-sessionlink="[^"\n]*"/g, '')
    .replaceAll('&amp;', '&')
    .replaceAll('href="/', 'href="https://www.youtube.com/')
    .replaceAll('yt.www.watch.player.seekTo', 'changeDuration')
}

/**
 * @param {string} descriptionText
 * @param {string} tabIndex
 * @returns {string}
 */
function processDescriptionHtml(descriptionText, tabIndex) {
  return descriptionText
    .replaceAll('<a', `<a tabindex="${tabIndex}"`)
    // Reruns when the icon pack changes, as the icons come from it
    // `FtTimestampCatcher` needs the marker to leave times in their label alone
    .replaceAll(/ data-link-icon="([a-z\d]+)">/g, (marker, name) => `${marker}${getDescriptionLinkIconHtml(name)}`)
}
</script>

<style scoped src="./WatchVideoDescription.css" />
