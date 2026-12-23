<!-- Skipped and upcoming SponsorBlock segments, and the prompt for the next video. -->
<template>
  <div
    v-if="upNextPromptVisible || (sponsorBlockShowSkippedToast && (promptSponsorBlockSegments.length > 0 || skippedSponsorBlockSegments.length > 0))"
    ref="sponsorBlockNoticesElement"
    class="skippedSegmentsWrapper shaka-no-propagation"
    @pointerdown.stop
    @touchstart.stop
    @touchmove.stop
    @touchend.stop
    @mousemove.stop
    @focusin.stop
    @click.stop
  >
    <template v-if="sponsorBlockShowSkippedToast">
      <div
        v-for="{ uuid, translatedCategory, color } in promptSponsorBlockSegments"
        :key="uuid"
        class="skippedSegment"
      >
        <div class="skippedSegmentHeader">
          <div class="skippedSegmentTitle">
            <ft-icon
              class="skippedSegmentShield"
              :icon="['fas', 'shield-halved']"
              :style="{ color }"
            />
            <span class="skippedSegmentText">
              {{ getSponsorBlockPromptLabel(translatedCategory, uuid) }}
            </span>
          </div>
          <div class="skippedSegmentHeaderActions">
            <span class="skippedSegmentTimer">
              <LiveText :text="() => getSponsorBlockPromptTimeLabel(uuid)" />
            </span>
            <button
              class="closeSkippedSegmentButton"
              :title="$t('Close')"
              @click.stop.prevent="dismissPromptSponsorBlockSegment(uuid)"
            >
              <ft-icon :icon="['fas', 'xmark']" />
            </button>
          </div>
        </div>
        <div class="skippedSegmentActions">
          <button
            class="unskipButton"
            :title="getSponsorBlockPromptActionLabel(uuid)"
            @click.stop.prevent="skipPromptSponsorBlockSegment(uuid)"
          >
            <ft-icon
              :icon="getSponsorBlockActionIcon('prompt', uuid)"
              aria-hidden="true"
            />
            {{ getSponsorBlockPromptActionLabel(uuid) }}
          </button>
        </div>
      </div>
      <div
        v-for="{ uuid, translatedCategory, colors, unskipped, isHighlight } in skippedSponsorBlockSegments"
        :key="uuid"
        class="skippedSegment"
        :class="{ editing: sponsorBlockToastEditingUuid === uuid }"
        @click.stop
        @mouseenter="pauseSponsorBlockToastCountdown(uuid)"
        @mouseleave="resumeSponsorBlockToastCountdown(uuid)"
        @focusin="pauseSponsorBlockToastCountdown(uuid)"
        @focusout="resumeSponsorBlockToastCountdown(uuid)"
      >
        <div class="skippedSegmentHeader">
          <div class="skippedSegmentTitle">
            <span class="skippedSegmentShields">
              <ft-icon
                v-for="(color, index) in colors"
                :key="index"
                class="skippedSegmentShield"
                :icon="['fas', 'shield-halved']"
                :style="{ color }"
              />
            </span>
            <span class="skippedSegmentText">
              {{ getSponsorBlockToastLabel(uuid, translatedCategory, isHighlight) }}
            </span>
          </div>
          <div class="skippedSegmentHeaderActions">
            <span class="skippedSegmentTimer">
              <ft-icon
                v-if="isSponsorBlockToastCountdownPaused(uuid)"
                :icon="['fas', 'pause']"
              />
              <LiveText
                v-else
                :text="() => getSponsorBlockToastTimeLabel(uuid)"
              />
            </span>
            <button
              v-if="sponsorBlockEnableSubmission"
              class="editSkippedSegmentButton"
              :title="$t('Edit')"
              :aria-expanded="sponsorBlockToastEditingUuid === uuid"
              :disabled="sponsorBlockVotePending !== null"
              @click.stop.prevent="toggleSponsorBlockToastEditing(uuid)"
            >
              <ft-icon :icon="['fas', 'pencil']" />
            </button>
            <button
              class="closeSkippedSegmentButton"
              :title="$t('Close')"
              @click.stop.prevent="removeSponsorBlockToast(uuid)"
            >
              <ft-icon :icon="['fas', 'xmark']" />
            </button>
          </div>
        </div>
        <div
          v-if="sponsorBlockToastEditingSegment?.uuid === uuid"
          v-overlay-scrollbars
          class="sponsorBlockToastEditor"
        >
          <SponsorBlockSegmentEditor
            :segment="sponsorBlockToastEditingSegment"
            :pending="sponsorBlockVotePending !== null"
            center-wrapped-cancel
            @category-vote="changeSponsorBlockInfoSegmentCategory"
            @copy-and-downvote="copyAndDownvoteSponsorBlockInfoSegment"
            @resize="clampSponsorBlockToastEditorScroll"
          />
        </div>
        <div
          v-else
          class="skippedSegmentActions"
        >
          <button
            v-if="unskipped"
            class="unskipButton"
            :title="getSponsorBlockToastActionLabel(true, uuid)"
            @click.stop.prevent="redoSkipSponsorBlockSegment(uuid)"
          >
            <ft-icon
              :icon="getSponsorBlockActionIcon('unskipped', uuid)"
              aria-hidden="true"
            />
            {{ getSponsorBlockToastActionLabel(true, uuid) }}
          </button>
          <button
            v-else
            class="unskipButton"
            :title="getSponsorBlockToastActionLabel(false, uuid)"
            @click.stop.prevent="unskipSponsorBlockSegment(uuid)"
          >
            <ft-icon
              :icon="getSponsorBlockActionIcon('skipped', uuid)"
              aria-hidden="true"
            />
            {{ getSponsorBlockToastActionLabel(false, uuid) }}
          </button>
        </div>
      </div>
    </template>
    <div
      v-if="upNextPromptVisible"
      class="skippedSegment upNextPrompt"
      role="group"
      :aria-label="$t('Up Next')"
    >
      <div class="skippedSegmentHeader">
        <div class="skippedSegmentTitle">
          <ft-icon
            class="skippedSegmentShield"
            :icon="['fas', 'forward-step']"
            aria-hidden="true"
          />
          <span class="skippedSegmentText">
            {{ $t('Up Next') }}
          </span>
        </div>
        <div class="skippedSegmentHeaderActions">
          <button
            class="closeSkippedSegmentButton"
            :title="$t('Close')"
            @click.stop.prevent="dismissUpNextPrompt"
          >
            <ft-icon :icon="['fas', 'xmark']" />
          </button>
        </div>
      </div>
      <div
        class="upNextPromptTitle"
        dir="auto"
      >
        {{ upNextPromptTitle }}
      </div>
      <div class="skippedSegmentActions">
        <!-- Hiding the card first keeps a second click from skipping another queued video. -->
        <button
          class="unskipButton"
          @click.stop.prevent="dismissUpNextPrompt(); $emit('up-next-play')"
        >
          <ft-icon
            :icon="['fas', 'play']"
            aria-hidden="true"
          />
          {{ $t('Video.Player.Play now') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import SponsorBlockSegmentEditor from '../../WatchVideoSponsorBlock/SponsorBlockSegmentEditor.vue'
import LiveText from '../opentubex/LiveText'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useSponsorBlockSegments').SponsorBlockSegments>} */
  sponsorBlock: { type: Object, required: true },
  /** @type {import('vue').PropType<ReturnType<typeof import('../opentubex/useUpNextPrompt').useUpNextPrompt>>} */
  upNextPrompt: { type: Object, required: true },
})

defineEmits(['up-next-play'])

const {
  sponsorBlockShowSkippedToast,
  promptSponsorBlockSegments,
  skippedSponsorBlockSegments,
  getSponsorBlockPromptLabel,
  getSponsorBlockPromptTimeLabel,
  dismissPromptSponsorBlockSegment,
  getSponsorBlockPromptActionLabel,
  skipPromptSponsorBlockSegment,
  getSponsorBlockActionIcon,
  sponsorBlockToastEditingUuid,
  pauseSponsorBlockToastCountdown,
  resumeSponsorBlockToastCountdown,
  getSponsorBlockToastLabel,
  isSponsorBlockToastCountdownPaused,
  getSponsorBlockToastTimeLabel,
  sponsorBlockEnableSubmission,
  sponsorBlockVotePending,
  toggleSponsorBlockToastEditing,
  removeSponsorBlockToast,
  sponsorBlockToastEditingSegment,
  changeSponsorBlockInfoSegmentCategory,
  copyAndDownvoteSponsorBlockInfoSegment,
  clampSponsorBlockToastEditorScroll,
  getSponsorBlockToastActionLabel,
  redoSkipSponsorBlockSegment,
  unskipSponsorBlockSegment,
  sponsorBlockNoticesElement,
} = props.sponsorBlock

const { upNextPromptVisible, dismissUpNextPrompt, upNextPromptTitle } = props.upNextPrompt
</script>

<style scoped src="./SponsorBlockNotices.css" />
