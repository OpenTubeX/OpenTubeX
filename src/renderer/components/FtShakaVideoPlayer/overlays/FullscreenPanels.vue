<!-- The chapters, comments, transcript and other panels that dock next to the video in full screen and full window. -->
<template>
  <!-- Scrolling the docks by touch must not reveal the player controls either. -->
  <FtMobileSheet
    class="fullscreenDockSheet fullscreenDockTheme"
    :enabled="portraitFullscreenDocks"
    :open="fullscreenDockOpen"
    :title="fullscreenDockTitle"
    :header-selector="fullscreenDockHeaderSelector"
    :anchor-selector="fullscreenDockAnchorSelector"
    fullscreen
    @mousemove="handleFullscreenDockMouseMove"
    @touchmove.passive.stop
    @close="closePortraitFullscreenDock"
  >
    <button
      v-if="fullscreenDockOpen && !portraitFullscreenDocks"
      type="button"
      class="fullscreenDockWidthHandle shaka-no-propagation"
      :aria-label="$t('Video.Player.Resize dock width', 'Resize dock width')"
      :title="$t('Video.Player.Resize dock width', 'Resize dock width')"
      @pointerdown="handleFullscreenDockWidthPointerDown"
      @keydown="handleFullscreenDockWidthKeydown"
      @dblclick.stop.prevent="resetFullscreenDockWidth"
    />
    <Transition
      name="chapter-slide"
      @enter="finishTransition"
      @leave="finishTransition"
    >
      <aside
        v-if="showChaptersOverlay && fullscreenOrFullWindow && chapters.length > 0"
        ref="chapterOverlay"
        class="chapterOverlay fullscreenDockTheme shaka-no-propagation"
        :class="{ fullscreenDockReorderable: fullscreenDockCanReorder('chapters') }"
        :style="fullscreenDockStyle('chapters')"
        :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
        tabindex="-1"
        :aria-label="$t('Chapters.Chapters')"
        @click.stop="handleDocumentClick"
        @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, 'chapters')"
        @dblclick.stop
        @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, 'chapters')"
        @pointerdown.stop
        @wheel.stop
        @keydown.esc.stop="closeOnEscape($event, closeChaptersOverlay)"
      >
        <button
          v-if="fullscreenDockCanResize('chapters')"
          type="button"
          class="fullscreenDockResizeHandle"
          :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
          :title="$t('Video.Player.Resize dock', 'Resize dock')"
          @pointerdown="handleFullscreenDockResizePointerDown($event, 'chapters')"
          @keydown="handleFullscreenDockResizeKeydown($event, 'chapters')"
          @dblclick.stop.prevent="resetFullscreenDockHeights"
        />
        <header class="chapterOverlayHeader">
          <h2 class="chapterOverlayTitle">
            <svg
              class="chapterOverlayTitleIcon"
              viewBox="0 -960 960 960"
              aria-hidden="true"
            >
              <path d="m400-200-182 91q-20 10-39-1.5T160-145v-495q0-33 23.5-56.5T240-720h320q33 0 56.5 23.5T640-640v495q0 23-19 34.5t-39 1.5l-182-91Zm360-40q-17 0-28.5-11.5T720-280v-520H320q-17 0-28.5-11.5T280-840q0-17 11.5-28.5T320-880h400q33 0 56.5 23.5T800-800v520q0 17-11.5 28.5T760-240Z" />
            </svg>
            {{ chaptersKind === 'keyMoments' ? $t('Chapters.Key Moments') : $t('Chapters.Chapters') }}
          </h2>
          <button
            type="button"
            class="chapterOverlayClose"
            :aria-label="$t('Chapters.Close Chapters')"
            :title="$t('Chapters.Close Chapters')"
            @click="closeChaptersOverlay"
          >
            <FtIcon :icon="['fas', 'xmark']" />
          </button>
        </header>
        <p
          v-if="chaptersKind === 'autoChapters'"
          class="chapterOverlayNote"
        >
          <FtIcon
            :icon="['fas', 'circle-info']"
            aria-hidden="true"
          />
          {{ $t('Chapters.Auto-generated') }}
        </p>
        <WatchVideoChapters
          :chapters="chapters"
          :chapter-thumbnails="chapterThumbnails"
          :current-chapter-index="currentChapterIndex"
          :fallback-thumbnail="thumbnail"
          :looped-chapter-index="loopedChapterIndex"
          @copy-timestamp="copyChapterTimestamp"
          @loop-chapter="toggleChapterLoop"
          @timestamp-event="selectOverlayChapter"
        />
      </aside>
    </Transition>
    <aside
      v-for="(panel, name) in dockedPanels"
      :key="name"
      :ref="name === 'comments' ? dockedPanelTargetRefs.comments : undefined"
      class="fullscreenDockTheme shaka-no-propagation"
      :class="[`${DOCKED_PANELS[name].className}Overlay`, {
        open: panel.shown,
        fullscreenDockReorderable: fullscreenDockCanReorder(name)
      }]"
      :style="fullscreenDockStyle(name)"
      tabindex="-1"
      :role="portraitFullscreenDocks ? 'presentation' : 'dialog'"
      :aria-label="DOCKED_PANELS[name].title($t)"
      :aria-hidden="String(!panel.shown)"
      :inert="!panel.shown"
      @click.stop="handleDocumentClick"
      @dblclick.capture="handleFullscreenDockHeaderDoubleClick($event, name)"
      @dblclick.stop
      @pointerdown.capture="handleFullscreenDockReorderPointerDown($event, name)"
      @pointerdown.stop
      @wheel.stop
      @keydown.esc.stop="closeOnEscape($event, () => closeDockedPanel(name))"
    >
      <button
        v-if="fullscreenDockCanResize(name)"
        type="button"
        class="fullscreenDockResizeHandle"
        :aria-label="$t('Video.Player.Resize dock', 'Resize dock')"
        :title="$t('Video.Player.Resize dock', 'Resize dock')"
        @pointerdown="handleFullscreenDockResizePointerDown($event, name)"
        @keydown="handleFullscreenDockResizeKeydown($event, name)"
        @dblclick.stop.prevent="resetFullscreenDockHeights"
      />
      <template v-if="name === 'metadata'">
        <header class="fullscreenMetadataHeader">
          <h2 class="fullscreenDockHeading">
            <FtIcon
              class="fullscreenDockHeadingIcon"
              :icon="['fas', 'circle-info']"
            />
            {{ $t('Video.Metadata', 'Video information') }}
          </h2>
          <button
            type="button"
            class="fullscreenMetadataClose"
            :aria-label="$t('Video.Close Metadata', 'Close video information')"
            :title="$t('Video.Close Metadata', 'Close video information')"
            @click="closeDockedPanel('metadata')"
          >
            <FtIcon :icon="['fas', 'xmark']" />
          </button>
        </header>
        <div
          :ref="dockedPanelTargetRefs.metadata"
          v-overlay-scrollbars
          class="fullscreenMetadataTarget"
        />
      </template>
      <!-- The page teleports the comments into the dock itself. -->
      <div
        v-else-if="name !== 'comments'"
        :ref="dockedPanelTargetRefs[name]"
        :class="`${DOCKED_PANELS[name].className}Target`"
      />
    </aside>
  </FtMobileSheet>
</template>

<script setup>
import { inject } from 'vue'
import FtMobileSheet from '../../FtMobileSheet/FtMobileSheet.vue'
import { finishTransition } from '../../../helpers/animationSpeed'
import { DOCKED_PANELS } from '../opentubex/dockedPanels'
import { FULLSCREEN_DOCK_ANCHOR_SELECTOR, FULLSCREEN_DOCK_HEADER_SELECTOR } from '../opentubex/useFullscreenDocks'
import WatchVideoChapters from '../../WatchVideoChapters/WatchVideoChapters.vue'
import { closeOnEscape } from '../opentubex/useFullscreenPanels'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useChapterLoop').ChapterLoop>} */
  chapterLoop: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useChaptersOverlay').ChaptersOverlay>} */
  chaptersOverlay: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useFullscreenPanels').FullscreenPanels>} */
  fullscreenPanels: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useControlsKeptForNavigation').ControlsKeptForNavigation>} */
  keptControls: { type: Object, required: true },
  /** @type {import('vue').PropType<ReturnType<typeof import('../opentubex/usePlayerPresentation').usePlayerPresentation>>} */
  presentation: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useChapterThumbnails').ChapterThumbnails>} */
  thumbnails: { type: Object, required: true },
  chapters: {
    type: Array,
    default: () => ([])
  },
  chaptersKind: {
    type: String,
    default: 'chapters'
  },
  currentChapterIndex: {
    type: Number,
    default: 0
  },
  thumbnail: {
    type: String,
    default: ''
  },
})

const { loopedChapterIndex, toggleChapterLoop } = props.chapterLoop

const {
  showChaptersOverlay,
  closeChaptersOverlay,
  copyChapterTimestamp,
  selectOverlayChapter,
  chapterOverlay,
} = props.chaptersOverlay

const {
  portraitFullscreenDocks,
  fullscreenDockOpen,
  fullscreenDockTitle,
  closePortraitFullscreenDock,
  handleFullscreenDockWidthPointerDown,
  handleFullscreenDockWidthKeydown,
  resetFullscreenDockWidth,
  fullscreenDockCanReorder,
  fullscreenDockStyle,
  handleFullscreenDockHeaderDoubleClick,
  handleFullscreenDockReorderPointerDown,
  fullscreenDockCanResize,
  handleFullscreenDockResizePointerDown,
  handleFullscreenDockResizeKeydown,
  resetFullscreenDockHeights,
  dockedPanels,
  dockedPanelTargetRefs,
  closeDockedPanel,
} = props.fullscreenPanels

const { handleFullscreenDockMouseMove } = props.keptControls

const { fullscreenOrFullWindow } = props.presentation

const { chapterThumbnails } = props.thumbnails

const handleDocumentClick = inject('handleDocumentClick')

const fullscreenDockHeaderSelector = FULLSCREEN_DOCK_HEADER_SELECTOR

const fullscreenDockAnchorSelector = FULLSCREEN_DOCK_ANCHOR_SELECTOR
</script>

<style scoped src="./FullscreenPanels.css" />
