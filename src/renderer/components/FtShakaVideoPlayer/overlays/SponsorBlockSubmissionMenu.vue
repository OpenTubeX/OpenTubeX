<!-- Edits and submits new SponsorBlock segments. -->
<template>
  <div
    v-if="sponsorBlockSubmissionMenuOpen"
    class="sponsorBlockSubmissionWrapper"
  >
    <div class="sponsorBlockSubmissionMenu">
      <div class="sponsorBlockSubmissionHeader">
        <div class="sponsorBlockSubmissionTitle">
          <ft-icon
            class="sponsorBlockSubmissionShield"
            :icon="['fas', 'shield-halved']"
          />
          <span>{{ $t('Video.Player.SponsorBlock.SubmitSegment') }}</span>
        </div>
        <button
          class="sponsorBlockSubmissionClose"
          :title="$t('Close')"
          @click="closeSponsorBlockSubmissionMenu"
        >
          <ft-icon :icon="['fas', 'xmark']" />
        </button>
      </div>
      <p
        v-if="sponsorBlockSubmissionError !== ''"
        class="sponsorBlockSubmissionError"
      >
        {{ sponsorBlockSubmissionError }}
      </p>
      <div
        v-overlay-scrollbars
        class="sponsorBlockSubmissionSegments"
      >
        <div
          v-for="segment in sponsorBlockDraftSegments"
          :key="segment.id"
          class="sponsorBlockDraftSegment"
        >
          <div
            class="sponsorBlockDraftTimes"
            :class="{
              editing: isSponsorBlockDraftEditing(segment.id),
              viewing: !isSponsorBlockDraftEditing(segment.id)
            }"
          >
            <span
              v-if="isSponsorBlockFullVideoSegment(segment)"
              class="sponsorBlockDraftTimeText"
            >
              {{ $t('Video.Player.SponsorBlock.FullVideo') }}
            </span>
            <template v-else-if="isSponsorBlockDraftEditing(segment.id)">
              <button
                class="sponsorBlockDraftTimeAction"
                @click="setSponsorBlockDraftTime(segment.id, 'startTime', 0)"
              >
                {{ $t('Video.Player.SponsorBlock.StartAction') }}
              </button>
              <button
                class="sponsorBlockDraftTimeAction"
                @click="setSponsorBlockDraftTime(segment.id, 'startTime', video?.currentTime ?? 0)"
              >
                {{ $t('Video.Player.SponsorBlock.NowAction') }}
              </button>
              <!-- eslint-disable @intlify/vue-i18n/no-raw-text -- Timestamp examples are language independent. -->
              <input
                class="sponsorBlockDraftTimeInput"
                placeholder="0:00.000"
                :value="sponsorBlockDraftEditValues[segment.id]?.startTime ?? ''"
                :aria-label="$t('Video.Player.SponsorBlock.StartTimeLabel')"
                @input="updateSponsorBlockDraftEditField(segment.id, 'startTime', $event.target.value)"
              >
              <!-- eslint-enable @intlify/vue-i18n/no-raw-text -->
            </template>
            <span
              v-else
              class="sponsorBlockDraftTimeText"
            >
              {{ sponsorBlockDraftEditValues[segment.id]?.startTime ?? '' }}
            </span>
            <span
              v-if="!isSponsorBlockPointSegment(segment) && !isSponsorBlockFullVideoSegment(segment)"
              class="sponsorBlockDraftTimeDivider"
            >{{ $t('Video.Player.SponsorBlock.TimeDivider') }}</span>
            <template v-if="isSponsorBlockDraftEditing(segment.id) && !isSponsorBlockPointSegment(segment) && !isSponsorBlockFullVideoSegment(segment)">
              <!-- eslint-disable @intlify/vue-i18n/no-raw-text -- Timestamp examples are language independent. -->
              <input
                class="sponsorBlockDraftTimeInput"
                placeholder="0:30.000"
                :value="sponsorBlockDraftEditValues[segment.id]?.endTime ?? ''"
                :aria-label="$t('Video.Player.SponsorBlock.EndTimeLabel')"
                @input="updateSponsorBlockDraftEditField(segment.id, 'endTime', $event.target.value)"
              >
              <!-- eslint-enable @intlify/vue-i18n/no-raw-text -->
              <button
                class="sponsorBlockDraftTimeAction"
                @click="setSponsorBlockDraftTime(segment.id, 'endTime', video?.currentTime ?? 0)"
              >
                {{ $t('Video.Player.SponsorBlock.NowAction') }}
              </button>
              <button
                class="sponsorBlockDraftTimeAction"
                @click="setSponsorBlockDraftTime(segment.id, 'endTime', getSponsorBlockSubmissionVideoDuration())"
              >
                {{ $t('Video.Player.SponsorBlock.EndAction') }}
              </button>
            </template>
            <span
              v-else-if="!isSponsorBlockPointSegment(segment) && !isSponsorBlockFullVideoSegment(segment)"
              class="sponsorBlockDraftTimeText"
            >
              {{ sponsorBlockDraftEditValues[segment.id]?.endTime ?? '' }}
            </span>
          </div>
          <FtSelect
            class="sponsorBlockDraftCategory"
            variant="outlined"
            :placeholder="$t('Video.Player.SponsorBlock.CategoryLabel')"
            :value="sponsorBlockDraftEditValues[segment.id]?.category ?? segment.category"
            :select-names="sponsorBlockSubmissionCategoryNames"
            :select-values="sponsorBlockSubmissionCategories"
            :icon="['fas', 'list']"
            :show-icon="false"
            @change="updateSponsorBlockDraftCategory(segment.id, $event)"
          />
          <FtSelect
            v-if="!isSponsorBlockPointSegment(segment)"
            class="sponsorBlockDraftCategory"
            variant="outlined"
            :placeholder="$t('Video.Player.SponsorBlock.ActionTypeLabel')"
            :value="sponsorBlockDraftEditValues[segment.id]?.actionType ?? segment.actionType"
            :select-names="getSponsorBlockActionTypeSelectNames(sponsorBlockDraftEditValues[segment.id]?.category ?? segment.category)"
            :select-values="getSponsorBlockActionTypeSelectValues(sponsorBlockDraftEditValues[segment.id]?.category ?? segment.category)"
            :icon="['fas', 'forward']"
            :show-icon="false"
            @change="updateSponsorBlockDraftActionType(segment.id, $event)"
          />
          <div class="sponsorBlockDraftActions">
            <button
              class="sponsorBlockDraftActionButton"
              @click="deleteSponsorBlockDraft(segment.id)"
            >
              <ft-icon
                :icon="['fas', 'trash']"
                aria-hidden="true"
              />
              {{ $t('Delete') }}
            </button>
            <button
              v-if="!isSponsorBlockFullVideoSegment(segment)"
              class="sponsorBlockDraftActionButton"
              :disabled="segment.endTime == null && !isSponsorBlockPointSegment(segment)"
              @click="previewSponsorBlockDraft(segment.id, 'preview')"
            >
              <ft-icon
                :icon="['fas', 'play']"
                aria-hidden="true"
              />
              {{ $t('Video.Player.SponsorBlock.PreviewSegment') }}
            </button>
            <button
              v-if="!isSponsorBlockFullVideoSegment(segment)"
              class="sponsorBlockDraftActionButton"
              @click="previewSponsorBlockDraft(segment.id, 'inspect')"
            >
              <ft-icon
                :icon="['fas', 'magnifying-glass']"
                aria-hidden="true"
              />
              {{ $t('Video.Player.SponsorBlock.InspectSegment') }}
            </button>
            <button
              v-if="!isSponsorBlockPointSegment(segment) && !isSponsorBlockFullVideoSegment(segment)"
              class="sponsorBlockDraftActionButton"
              :disabled="segment.endTime == null"
              @click="previewSponsorBlockDraft(segment.id, 'end')"
            >
              <ft-icon
                :icon="['fas', 'forward-step']"
                aria-hidden="true"
              />
              {{ $t('Video.Player.SponsorBlock.EndActionLabel') }}
            </button>
            <button
              class="sponsorBlockDraftActionButton"
              @click="toggleSponsorBlockDraftEditing(segment.id)"
            >
              <ft-icon
                :icon="['fas', isSponsorBlockDraftEditing(segment.id) ? 'check' : 'pencil']"
                aria-hidden="true"
              />
              {{
                isSponsorBlockDraftEditing(segment.id)
                  ? $t('Video.Player.SponsorBlock.SaveSegment')
                  : $t('Edit')
              }}
            </button>
          </div>
        </div>
      </div>
      <div class="sponsorBlockSubmissionFooter">
        <button
          class="sponsorBlockSubmissionGuidelines"
          @click="openSponsorBlockGuidelines"
        >
          <ft-icon
            :icon="['fas', 'book-open']"
            aria-hidden="true"
          />
          {{ $t('Video.Player.SponsorBlock.Guidelines') }}
        </button>
        <button
          class="sponsorBlockSubmissionButton"
          :disabled="sponsorBlockSubmissionPending"
          @click="submitSponsorBlockDrafts"
        >
          <ft-icon
            :icon="['fas', 'share-nodes']"
            aria-hidden="true"
          />
          {{ $t('Video.Player.SponsorBlock.SubmitSegments') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import FtSelect from '../../FtSelect/FtSelect.vue'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useSponsorBlockSegments').SponsorBlockSegments>} */
  sponsorBlock: { type: Object, required: true },
  video: { type: null, default: null },
})

const {
  sponsorBlockSubmissionMenuOpen,
  closeSponsorBlockSubmissionMenu,
  sponsorBlockSubmissionError,
  sponsorBlockDraftSegments,
  isSponsorBlockDraftEditing,
  isSponsorBlockFullVideoSegment,
  setSponsorBlockDraftTime,
  sponsorBlockDraftEditValues,
  updateSponsorBlockDraftEditField,
  isSponsorBlockPointSegment,
  getSponsorBlockSubmissionVideoDuration,
  sponsorBlockSubmissionCategoryNames,
  sponsorBlockSubmissionCategories,
  updateSponsorBlockDraftCategory,
  getSponsorBlockActionTypeSelectNames,
  getSponsorBlockActionTypeSelectValues,
  updateSponsorBlockDraftActionType,
  deleteSponsorBlockDraft,
  previewSponsorBlockDraft,
  toggleSponsorBlockDraftEditing,
  openSponsorBlockGuidelines,
  sponsorBlockSubmissionPending,
  submitSponsorBlockDrafts,
} = props.sponsorBlock
</script>

<style scoped src="./SponsorBlockSubmissionMenu.css" />
