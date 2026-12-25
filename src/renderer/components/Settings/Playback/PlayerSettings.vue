<template>
  <template v-if="tab === 'playback'">
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Video and Audio')"
      :icon="['fas', 'play']"
    >
      <div class="settingsRows">
        <FtSettingPresetRow
          :title="t('Settings.Player Settings.Data Saver.Data Saver')"
          :description="t('Settings.Player Settings.Data Saver.Description')"
          :icon="['fas', 'gauge']"
          :presets="dataSaverPresets"
          :names="dataSaverNames"
        />
        <FtSettingsRow
          :title="t('Settings.Player Settings.Default Quality.Default Quality')"
          :icon="['fas', 'video']"
          performance-impact-key="defaultQuality"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.Player Settings.Default Quality.Default Quality')"
            :value="defaultQuality"
            setting-key="defaultQuality"
            :select-names="qualityNames"
            :select-values="qualityValues"
            @change="store.dispatch('updateDefaultQuality', $event)"
          />
        </FtSettingsRow>
        <FtSettingsRow
          v-if="IS_CAPACITOR && !IS_IOS"
          :title="t('Settings.Player Settings.Quality Limit on Metered Networks.Quality Limit on Metered Networks')"
          :description="t('Settings.Player Settings.Quality Limit on Metered Networks.Description')"
          :tooltip="t('Settings.Player Settings.Quality Limit on Metered Networks.Tooltip')"
          :icon="['fas', 'signal']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.Player Settings.Quality Limit on Metered Networks.Quality Limit on Metered Networks')"
            :value="meteredNetworkQualityLimit"
            setting-key="meteredNetworkQualityLimit"
            :select-names="networkQualityLimitNames"
            :select-values="NETWORK_QUALITY_LIMIT_VALUES"
            @change="meteredNetworkQualityLimit = $event"
          />
        </FtSettingsRow>
        <FtSettingsRow
          v-if="IS_CAPACITOR && !IS_IOS"
          :title="t('Settings.Player Settings.Quality Limit While Roaming.Quality Limit While Roaming')"
          :description="t('Settings.Player Settings.Quality Limit While Roaming.Description')"
          :tooltip="t('Settings.Player Settings.Quality Limit While Roaming.Tooltip')"
          :icon="['fas', 'globe']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.Player Settings.Quality Limit While Roaming.Quality Limit While Roaming')"
            :value="roamingQualityLimit"
            setting-key="roamingQualityLimit"
            :select-names="networkQualityLimitNames"
            :select-values="NETWORK_QUALITY_LIMIT_VALUES"
            @change="roamingQualityLimit = $event"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="t('Settings.Player Settings.Default Media Format.Default Media Format')"
          :tooltip="t('Tooltips.Player Settings.Default Media Format')"
          :icon="['fas', 'file-video']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.Player Settings.Default Media Format.Default Media Format')"
            :value="defaultVideoFormat"
            setting-key="defaultVideoFormat"
            :select-names="formatNames"
            :select-values="FORMAT_VALUES"
            :option-icons="getOptionIcons(FORMAT_VALUES, MEDIA_FORMAT_ICONS)"
            @change="defaultVideoFormat = $event"
          />
        </FtSettingsRow>
        <FtSettingSwitchRow
          setting="enableSubtitlesByDefault"
          :title="t('Settings.Player Settings.Turn on Subtitles by Default')"
          :icon="['fas', 'closed-captioning']"
        />
        <FtSettingSwitchRow
          setting="autoSelectDubs"
          :title="t('Settings.Player Settings.Auto Select Dubs')"
          :tooltip="t('Tooltips.Player Settings.Auto Select Dubs')"
          :icon="['fas', 'language']"
        />
        <FtSettingSwitchRow
          v-if="!IS_CAPACITOR"
          setting="autoOpenChapters"
          :title="t('Settings.Player Settings.Automatically Open Chapters')"
          :icon="['fas', 'list']"
        />
        <FtSettingSwitchRow
          setting="ambientMode"
          :title="t('Global.Ambient Mode')"
          :description="t('Tooltips.Player Settings.Ambient Mode')"
          :icon="['fas', 'sun']"
        />
        <template v-if="ambientMode">
          <FtSettingsRow
            :title="t('Settings.Player Settings.Ambient Mode Strength')"
            :icon="['fas', 'sliders']"
          >
            <FtSlider
              hide-label
              :label="t('Settings.Player Settings.Ambient Mode Strength')"
              :default-value="ambientModeStrength"
              setting-key="ambientModeStrength"
              :min-value="0"
              :max-value="100"
              :step="5"
              value-extension="%"
              @change="ambientModeStrength = $event"
            />
          </FtSettingsRow>
          <FtSettingSwitchRow
            setting="expandedAmbientMode"
            :title="t('Settings.Player Settings.Expanded Ambient Mode')"
            :description="t('Tooltips.Player Settings.Expanded Ambient Mode')"
            :icon="['fas', 'expand']"
          />
        </template>
        <FtSettingSwitchRow
          setting="musicVisualizer"
          :title="t('Settings.Player Settings.Music Visualizer')"
          :icon="['fas', 'music']"
        />
        <FtSettingSwitchRow
          setting="pauseOnStreamRecovery"
          :title="t('Settings.Player Settings.Pause on Stream Recovery')"
          :tooltip="t('Tooltips.Player Settings.Pause on Stream Recovery')"
          :icon="['fas', 'pause']"
        />
        <template v-if="IS_CAPACITOR">
          <FtSettingSwitchRow
            setting="continuePlaybackWhenScreenIsLocked"
            :title="t('Settings.Player Settings.Continue Playback When Screen Is Locked')"
            :description="t('Tooltips.Player Settings.Continue Playback When Screen Is Locked')"
            :icon="['fas', 'lock']"
          />
          <FtSettingSwitchRow
            v-if="continuePlaybackWhenScreenIsLocked"
            setting="switchToAudioInBackground"
            :title="t('Settings.Player Settings.Switch to Audio in Background')"
            :tooltip="t('Tooltips.Player Settings.Switch to Audio in Background')"
            :icon="['fas', 'headphones']"
          />
        </template>
        <FtSettingSwitchRow
          v-if="IS_CAPACITOR && !IS_IOS"
          setting="ignoreHeadphoneControls"
          :title="t('Settings.Player Settings.Ignore Headphone Controls')"
          :tooltip="t('Tooltips.Player Settings.Ignore Headphone Controls')"
          :icon="['fas', 'ban']"
        />
        <FtSettingSwitchRow
          v-if="IS_CAPACITOR"
          setting="pauseWhenHeadphonesDisconnect"
          :title="t('Settings.Player Settings.Pause When Headphones Disconnect')"
          :tooltip="t('Tooltips.Player Settings.Pause When Headphones Disconnect')"
          :icon="['fas', 'headphones-off']"
        />
      </div>
    </FtSettingsSection>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Volume')"
      :icon="['fas', 'volume-high']"
    >
      <div class="settingsRows">
        <template v-if="!usesMobilePlayer">
          <FtSettingSwitchRow
            setting="rememberVolume"
            :title="t('Settings.Player Settings.Remember Volume')"
            :icon="['fas', 'volume-high']"
          />
          <FtSettingsRow
            v-if="!rememberVolume"
            :title="t('Settings.Player Settings.Default Volume')"
            :icon="['fas', 'volume-low']"
          >
            <FtSlider
              hide-label
              :label="t('Settings.Player Settings.Default Volume')"
              :default-value="defaultVolume"
              setting-key="defaultVolume"
              :min-value="0"
              :max-value="100"
              :step="1"
              value-extension="%"
              @change="updateDefaultVolume"
            />
          </FtSettingsRow>
          <FtSettingsRow
            :title="t('Settings.Player Settings.Video Volume Interval')"
            :tooltip="t('Tooltips.Player Settings.Video Volume Interval')"
            :icon="['fas', 'list-ol']"
          >
            <FtSlider
              hide-label
              :label="t('Settings.Player Settings.Video Volume Interval')"
              :default-value="store.getters.getVideoVolumeInterval"
              setting-key="videoVolumeInterval"
              :min-value="1"
              :max-value="25"
              :step="1"
              value-extension="%"
              @change="store.dispatch('updateVideoVolumeInterval', $event)"
            />
          </FtSettingsRow>
        </template>
        <FtSettingSwitchRow
          v-if="!IS_IOS"
          setting="normalizeLoudness"
          :title="t('Settings.Player Settings.Normalize Loudness')"
          :tooltip="t('Tooltips.Player Settings.Normalize Loudness')"
          :icon="['fas', 'bars-progress']"
        />
        <FtSettingSwitchRow
          setting="pauseWhenMuted"
          :title="t('Settings.Player Settings.Pause When Muted')"
          :tooltip="t('Tooltips.Player Settings.Pause When Muted')"
          :icon="['fas', 'volume-xmark']"
        />
      </div>
    </FtSettingsSection>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Seeking')"
      :icon="['fas', 'forward-10']"
    >
      <div class="settingsRows">
        <FtSettingsRow
          :title="t('Settings.Player Settings.Fast-Forward / Rewind Interval')"
          :icon="['fas', 'forward-10']"
        >
          <FtSlider
            hide-label
            :label="t('Settings.Player Settings.Fast-Forward / Rewind Interval')"
            :default-value="defaultSkipInterval"
            setting-key="defaultSkipInterval"
            :min-value="1"
            :max-value="70"
            :step="1"
            value-extension="s"
            @change="defaultSkipInterval = $event"
          />
        </FtSettingsRow>
        <FtSettingSwitchRow
          setting="seekIntervalMultiplyByPlaybackRate"
          :title="t('Settings.Player Settings.Multiply Seek Interval by Playback Rate')"
          :tooltip="t('Tooltips.Player Settings.Multiply Seek Interval by Playback Rate')"
          :icon="['fas', 'forward-fast']"
        />
        <FtSettingsRow
          :title="t('Settings.Player Settings.Rewind on Resume')"
          :description="t('Tooltips.Player Settings.Rewind on Resume')"
          :icon="['fas', 'replay']"
        >
          <FtSlider
            hide-label
            :label="t('Settings.Player Settings.Rewind on Resume')"
            :default-value="store.getters.getRewindOnResume"
            setting-key="rewindOnResume"
            :min-value="0"
            :max-value="30"
            :step="1"
            value-extension="s"
            @change="store.dispatch('updateRewindOnResume', $event)"
          />
        </FtSettingsRow>
        <FtSettingsRow
          v-if="store.getters.getRewindOnResume !== 0"
          :title="t('Settings.Player Settings.Minimum Pause Before Rewinding')"
          :description="t('Tooltips.Player Settings.Minimum Pause Before Rewinding')"
          :icon="['fas', 'clock']"
        >
          <FtSlider
            hide-label
            :label="t('Settings.Player Settings.Minimum Pause Before Rewinding')"
            :default-value="store.getters.getRewindOnResumeMinimumPause"
            setting-key="rewindOnResumeMinimumPause"
            :min-value="0"
            :max-value="60"
            :step="1"
            value-extension="s"
            @change="store.dispatch('updateRewindOnResumeMinimumPause', $event)"
          />
        </FtSettingsRow>
        <FtSettingSwitchRow
          setting="enableSeekHistory"
          :title="t('Settings.Player Settings.Enable Seek History')"
          :tooltip="t('Tooltips.Player Settings.Enable Seek History')"
          :icon="['fas', 'clock-rotate-left']"
        />
      </div>
    </FtSettingsSection>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Autoplay')"
      :icon="['fas', 'autoplay']"
    >
      <div class="settingsRows">
        <FtSettingSwitchRow
          setting="autoplayVideos"
          :title="t('Settings.Player Settings.Autoplay Videos')"
          :icon="['fas', 'play']"
        />
        <FtSettingSwitchRow
          setting="autoplayVideosOpenedInBackground"
          :title="t('Settings.Player Settings.Autoplay Videos Opened in Background')"
          :icon="['fas', 'horizontal-tabs']"
        />
        <FtSettingSwitchRow
          setting="autoplayPlaylists"
          :title="t('Settings.Player Settings.Autoplay Playlists')"
          :icon="['fas', 'list']"
        />
        <FtSettingSwitchRow
          setting="playNextVideo"
          :title="t('Settings.Player Settings.Play Next Video')"
          :description="hideRecommendedVideos
            ? t('Settings.Turn Off Elsewhere', {
              setting: t('Settings.Distraction Free Settings.Hide Recommended Videos'),
              location: t('Settings.Categories.Focus')
            })
            : ''"
          :icon="['fas', 'play-next']"
          :disabled="hideRecommendedVideos"
        />
        <FtSettingSwitchRow
          setting="skipUnavailablePlaylistVideos"
          :title="t('Settings.Player Settings.Skip Unavailable Playlist Videos')"
          :icon="['fas', 'forward-step']"
        />
        <FtSettingSwitchRow
          setting="showUpNextPrompt"
          :title="t('Settings.Player Settings.Show Up Next Prompt')"
          :description="t('Settings.Player Settings.Show Up Next Prompt Description')"
          :icon="['fas', 'forward-step']"
        />
        <FtSettingsRow
          :title="t('Settings.Player Settings.Next Video Interval')"
          :icon="['fas', 'clock']"
        >
          <FtSlider
            hide-label
            :label="t('Settings.Player Settings.Next Video Interval')"
            :default-value="defaultInterval"
            setting-key="defaultInterval"
            :min-value="0"
            :max-value="60"
            :step="1"
            value-extension="s"
            @change="defaultInterval = $event"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="t('Settings.Player Settings.Autoplay Interruption Timer')"
          :icon="['fas', 'stop']"
        >
          <FtSlider
            hide-label
            :label="t('Settings.Player Settings.Autoplay Interruption Timer')"
            :default-value="defaultAutoplayInterruptionIntervalHours"
            setting-key="defaultAutoplayInterruptionIntervalHours"
            :min-value="1"
            :max-value="12"
            :step="1"
            value-extension="h"
            @change="defaultAutoplayInterruptionIntervalHours = $event"
          />
        </FtSettingsRow>
      </div>
    </FtSettingsSection>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Playback Speed')"
      :icon="['fas', 'gauge']"
    >
      <div class="settingsRows">
        <FtSettingsRow
          :title="t('Settings.Player Settings.Default Playback Rate')"
          :icon="['fas', 'gauge']"
        >
          <FtSlider
            hide-label
            :label="t('Settings.Player Settings.Default Playback Rate')"
            :default-value="defaultPlayback"
            setting-key="defaultPlayback"
            :min-value="PLAYBACK_RATE_SLIDER_MIN"
            :max-value="maxVideoPlaybackRate"
            :step="PLAYBACK_RATE_SLIDER_STEP"
            value-extension="x"
            @change="defaultPlayback = $event"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="t('Settings.Player Settings.Max Video Playback Rate')"
          :icon="['fas', 'gauge-high']"
        >
          <FtSlider
            hide-label
            :label="t('Settings.Player Settings.Max Video Playback Rate')"
            :default-value="maxVideoPlaybackRate"
            setting-key="maxVideoPlaybackRate"
            :min-value="2"
            :max-value="10"
            :step="1"
            value-extension="x"
            @change="maxVideoPlaybackRate = $event"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="t('Settings.Player Settings.Video Playback Rate Interval')"
          :icon="['fas', 'list-ol']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.Player Settings.Video Playback Rate Interval')"
            :value="videoPlaybackRateIntervalString"
            setting-key="videoPlaybackRateInterval"
            :select-names="PLAYBACK_RATE_INTERVAL_VALUES"
            :select-values="PLAYBACK_RATE_INTERVAL_VALUES"
            @change="updateVideoPlaybackRateInterval"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="t('Settings.Player Settings.Hold to Speed Up.Hold to Speed Up')"
          :description="t('Tooltips.Player Settings.Hold to Speed Up')"
          :icon="['fas', 'forward-fast']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.Player Settings.Hold to Speed Up.Hold to Speed Up')"
            :value="holdPlaybackRateMultiplier"
            setting-key="holdPlaybackRateMultiplier"
            :select-names="holdPlaybackRateMultiplierNames"
            :select-values="HOLD_PLAYBACK_RATE_MULTIPLIERS"
            @change="store.dispatch('updateHoldPlaybackRateMultiplier', $event)"
          />
        </FtSettingsRow>
        <FtSettingSwitchRow
          setting="showPlaybackRateAdjustedTimestamp"
          :title="t('Settings.Player Settings.Show Playback Rate Adjusted Timestamp')"
          :tooltip="t('Tooltips.Player Settings.Show Playback Rate Adjusted Timestamp')"
          :icon="['fas', 'clock']"
        />
        <FtSettingSwitchRow
          setting="useQuickPlaybackSpeedBar"
          :title="t('Settings.Player Settings.Use Quick Playback Speed Bar')"
          :tooltip="t('Tooltips.Player Settings.Use Quick Playback Speed Bar')"
          :icon="['fas', 'bars']"
        >
          <template #details>
            <div
              v-if="useQuickPlaybackSpeedBar"
              class="settingButtonWithSync"
            >
              <FtButton
                data-settings-subpage="quick-playback-speed"
                :label="t('Settings.Player Settings.Customize Quick Playback Speed Bar')"
                :icon="['fas', 'sliders']"
                @click="showQuickPlaybackSpeedBarManager = true"
              />
              <FtSyncedSettingIndicator setting-key="quickPlaybackSpeedBarOptions" />
            </div>
          </template>
        </FtSettingSwitchRow>
      </div>
    </FtSettingsSection>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Shorts')"
      :icon="['fas', 'smartphone']"
    >
      <div class="settingsRows">
        <FtSettingSwitchRow
          setting="useCustomShortsPlayer"
          :title="t('Settings.Player Settings.Use YouTube-style Shorts')"
          :description="t('Tooltips.Player Settings.Use YouTube-style Shorts')"
          :icon="['fas', 'smartphone']"
        />
        <FtSettingSwitchRow
          v-if="shortsPlayerSettingsShown"
          setting="loopShorts"
          :title="t('Settings.Player Settings.Loop Shorts')"
          :description="t('Tooltips.Player Settings.Loop Shorts')"
          :icon="['fas', 'replay']"
        />
        <FtSettingSwitchRow
          v-if="shortsPlayerSettingsShown"
          setting="autoplayNextShort"
          :title="t('Settings.Player Settings.Autoplay Next Short')"
          :tooltip="t('Tooltips.Player Settings.Autoplay Next Short')"
          :icon="['fas', 'play-next']"
        />
      </div>
    </FtSettingsSection>
    <FtSettingsSubpage
      :open="showQuickPlaybackSpeedBarManager"
      :title="t('Settings.Player Settings.Quick Playback Speed Bar Manager')"
      :icon="['fas', 'gauge-high']"
      flush
      @close="showQuickPlaybackSpeedBarManager = false"
    >
      <template #breadcrumb-action>
        <FtSyncedSettingIndicator setting-key="quickPlaybackSpeedBarOptions" />
      </template>
      <div class="quickPlaybackSpeedManager">
        <div class="quickPlaybackSpeedToolbar">
          <FtFlexBox class="quickPlaybackSpeedToolbarActions">
            <FtButton
              :label="t('Settings.Player Settings.Add Playback Speed')"
              :icon="['fas', 'plus']"
              :disabled="quickPlaybackSpeedBarEntries.length >= QUICK_PLAYBACK_SPEED_LIMIT"
              @click="addQuickPlaybackSpeed"
            />
            <FtButton
              :label="t('Settings.Player Settings.Reset Quick Playback Speed Bar')"
              :icon="['fas', 'arrow-rotate-left']"
              :disabled="!hasModifiedQuickPlaybackSpeedBarOptions"
              @click="resetQuickPlaybackSpeedBarOptions"
            />
          </FtFlexBox>
        </div>
        <div
          ref="quickPlaybackSpeedScrollRef"
          v-overlay-scrollbars
          class="quickPlaybackSpeedScroll"
        >
          <div
            ref="quickPlaybackSpeedListRef"
            class="quickPlaybackSpeedList"
          >
            <div
              v-for="(option, index) in quickPlaybackSpeedBarEntries"
              :key="option.id"
              class="quickPlaybackSpeedEntry"
              :class="{
                dragging: draggedQuickPlaybackSpeedId === option.id,
                settling: isQuickPlaybackSpeedDragSettling,
                suppressTransition: suppressQuickPlaybackSpeedDragTransitions
              }"
              :data-quick-playback-speed-index="index"
              :data-quick-playback-speed-id="option.id"
            >
              <button
                class="quickPlaybackSpeedDragHandle"
                type="button"
                :title="t('Settings.Player Settings.Reorder Playback Speed')"
                :aria-label="t('Settings.Player Settings.Reorder Playback Speed')"
                @pointerdown.prevent="startQuickPlaybackSpeedDrag(index, $event)"
              >
                <FtIcon :icon="['fas', 'bars']" />
              </button>
              <div class="quickPlaybackSpeedFields">
                <div
                  v-if="editingQuickPlaybackSpeedNameId !== option.id"
                  class="quickPlaybackSpeedNameRow"
                >
                  <span class="quickPlaybackSpeedName">
                    {{ getQuickPlaybackSpeedDisplayName(option) }}
                  </span>
                  <FtIconButton
                    class="quickPlaybackSpeedIconButton"
                    :title="t('Settings.Player Settings.Edit Playback Speed Name')"
                    :icon="['fas', 'pen-to-square']"
                    theme="base-no-default"
                    @click="editingQuickPlaybackSpeedNameId = option.id"
                  />
                </div>
                <div
                  v-else
                  class="quickPlaybackSpeedNameEditRow"
                >
                  <FtInput
                    class="quickPlaybackSpeedNameInput"
                    :label="t('Settings.Player Settings.Playback Speed Name')"
                    :icon="['fas', 'font']"
                    :placeholder="getAutomaticQuickPlaybackSpeedName(option.speed)"
                    :value="option.name"
                    :show-action-button="false"
                    @input="(value) => updateQuickPlaybackSpeedName(option.id, value)"
                  />
                  <FtIconButton
                    class="quickPlaybackSpeedIconButton"
                    :title="t('Settings.Player Settings.Use Automatic Playback Speed Name')"
                    :icon="['fas', 'arrow-rotate-left']"
                    theme="base-no-default"
                    @click="resetQuickPlaybackSpeedName(option.id)"
                  />
                </div>
              </div>
              <FtInput
                class="quickPlaybackSpeedValueField"
                :change-filter="normalizeQuickPlaybackSpeed"
                :icon="['fas', 'gauge-high']"
                input-type="number"
                :label="t('Settings.Player Settings.Playback Speed')"
                :placeholder="t('Form Inputs.Example', { example: '1.25' })"
                min="0.01"
                step="0.01"
                :value="String(option.speed)"
                :show-action-button="false"
                @change="updateQuickPlaybackSpeed(option.id, $event)"
              />
              <FtIconButton
                class="quickPlaybackSpeedIconButton delete"
                :disabled="quickPlaybackSpeedBarEntries.length <= 1"
                :title="t('Delete')"
                :icon="['fas', 'trash']"
                theme="base-no-default"
                @click="deleteQuickPlaybackSpeed(option.id)"
              />
            </div>
          </div>
        </div>
      </div>
    </FtSettingsSubpage>
  </template>
  <template v-else-if="tab === 'controls'">
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Player Controls')"
      :icon="['fas', 'control-bar']"
    >
      <div class="settingsRows">
        <InterfaceCustomizer
          subpage="customize-player"
          :title="t('Settings.Interface Customizer.Customize Player')"
          :icon="['fas', 'control-bar']"
          :tab-ids="customizePlayerTabs"
        />
        <FtSettingSwitchRow
          setting="usePlayerMenuGrid"
          :title="t('Settings.Theme Settings.Use Grid Player Menu')"
          :description="t('Tooltips.Theme Settings.Use Grid Player Menu')"
          :icon="['fas', 'border-all']"
        />
        <FtSettingSwitchRow
          setting="useFrostedGlassPlayerUi"
          :title="t('Settings.Theme Settings.Frosted Glass Player UI')"
          :icon="['fas', 'opacity']"
        />
      </div>
      <h4 class="groupTitle">
        {{ t('Settings.Player Settings.Player Controls.Audio') }}
      </h4>
      <div class="settingsRows">
        <FtSettingSwitchRow
          v-if="!IS_IOS"
          setting="showVolumeBoostToggle"
          :title="t('Video.Player.Volume Boost.Volume Boost')"
          :description="t('Settings.Player Settings.Player Controls.Volume Boost Description')"
          :icon="['fas', 'volume-high']"
        />
        <FtSettingSwitchRow
          v-if="!IS_IOS"
          setting="showMonoAudioToggle"
          :title="t('Settings.Player Settings.Mono Audio')"
          :description="t('Settings.Player Settings.Player Controls.Mono Audio Description')"
          :icon="['fas', 'speaker']"
        />
        <FtSettingSwitchRow
          setting="showMusicModeToggle"
          :title="t('Video.Player.Music Mode')"
          :description="t('Settings.Player Settings.Player Controls.Music Mode Description')"
          :icon="['fas', 'headphones']"
        />
        <FtSettingSwitchRow
          v-if="!IS_IOS"
          setting="showSkipSilenceButton"
          :title="t('Settings.Player Settings.Skip Silence')"
          :description="t('Settings.Player Settings.Player Controls.Skip Silence Description')"
          :icon="['fas', 'forward-step']"
        >
          <template #details>
            <FtToggleSwitch
              v-if="showSkipSilenceButton"
              class="nestedSwitch"
              :label="t('Settings.Player Settings.Player Controls.On by Default')"
              :description="t('Settings.Player Settings.Player Controls.On by Default Description')"
              compact
              :default-value="enableSkipSilenceByDefault"
              setting-key="enableSkipSilenceByDefault"
              @change="enableSkipSilenceByDefault = $event"
            />
          </template>
        </FtSettingSwitchRow>
      </div>
      <h4 class="groupTitle">
        {{ t('Settings.Player Settings.Player Controls.Video') }}
      </h4>
      <div class="settingsRows">
        <FtSettingSwitchRow
          setting="showLightsOffToggle"
          :title="t('Settings.Player Settings.Lights Off')"
          :description="t('Settings.Player Settings.Player Controls.Lights Off Description')"
          :icon="['fas', 'moon']"
        />
        <FtSettingSwitchRow
          setting="showHideVideoToggle"
          :title="t('Video.Player.Hide Video')"
          :description="t('Settings.Player Settings.Player Controls.Hide Video Description')"
          :icon="['fas', 'video-slash']"
        />
        <FtSettingSwitchRow
          setting="showMirrorVideoToggle"
          :title="t('Settings.Player Settings.Mirror Video')"
          :description="t('Settings.Player Settings.Player Controls.Mirror Video Description')"
          :icon="['fas', 'flip-horizontal']"
        />
        <FtSettingSwitchRow
          setting="showRotateVideoMenu"
          :title="t('Video.Player.Rotate Video.Rotate Video')"
          :description="t('Settings.Player Settings.Player Controls.Rotate Video Description')"
          :icon="['fas', 'rotate-right']"
        />
        <FtSettingSwitchRow
          v-if="IS_CAPACITOR"
          setting="showRotateScreenButton"
          :title="t('Video.Player.Rotate Screen')"
          :description="t('Settings.Player Settings.Player Controls.Rotate Screen Description')"
          :icon="['fas', 'screen-rotation']"
        />
        <FtSettingsRow
          v-if="USING_ELECTRON || IS_CAPACITOR"
          :title="t('Settings.Player Settings.Player Controls.Cast To')"
          :tooltip="castProtocolsTooltip"
          :icon="['fas', 'cast']"
        >
          <FtSelect
            hide-label
            multiple
            :placeholder="t('Settings.Player Settings.Player Controls.Cast To')"
            :empty-label="t('Global.Off')"
            :value="store.getters.getCastProtocols"
            setting-key="castProtocols"
            :select-names="castProtocolOptions.map(({ name }) => name)"
            :select-values="castProtocolOptions.map(({ value }) => value)"
            @change="updateCastProtocols"
          />
        </FtSettingsRow>
      </div>
      <h4 class="groupTitle">
        {{ t('Settings.Player Settings.Player Controls.Seek Bar and Overlay') }}
      </h4>
      <div class="settingsRows">
        <FtSettingSwitchRow
          setting="showSeekBarFilmstrip"
          :title="t('Settings.Player Settings.Player Controls.Seek Bar Filmstrip')"
          :description="t('Settings.Player Settings.Player Controls.Seek Bar Filmstrip Description')"
          :icon="['fas', 'film']"
        />
        <FtSettingSwitchRow
          v-if="!usesMobilePlayer"
          setting="displayVideoPlayButton"
          :title="t('Settings.Player Settings.Player Controls.Center Play Button')"
          :description="t('Settings.Player Settings.Player Controls.Center Play Button Description')"
          :icon="['fas', 'circle-play']"
        />
      </div>
    </FtSettingsSection>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Gestures')"
      :icon="['fas', 'grip']"
    >
      <div class="settingsRows">
        <FtSettingSwitchRow
          v-if="!usesMobilePlayer"
          setting="videoVolumeMouseScroll"
          :title="t('Settings.Player Settings.Scroll Volume Over Video Player')"
          :icon="['fas', 'volume-high']"
          :disabled="videoSkipMouseScroll"
        />
        <FtSettingSwitchRow
          setting="videoPlaybackRateMouseScroll"
          :title="t('Settings.Player Settings.Scroll Playback Rate Over Video Player')"
          :tooltip="t('Tooltips.Player Settings.Scroll Playback Rate Over Video Player', { modifier: getLocalizedShortcut('ctrl') })"
          :icon="['fas', 'gauge']"
        />
        <FtSettingSwitchRow
          setting="videoSkipMouseScroll"
          :title="t('Settings.Player Settings.Skip by Scrolling Over Video Player')"
          :description="t('Tooltips.Player Settings.Skip by Scrolling Over Video Player')"
          :icon="['fas', 'forward']"
          :disabled="videoVolumeMouseScroll"
        />
        <FtSettingSwitchRow
          v-if="!store.getters.getTelevision"
          setting="navigationKeysFollowFocus"
          :title="t('Settings.Player Settings.Navigation Keys Follow Focus')"
          :description="t('Tooltips.Player Settings.Navigation Keys Follow Focus')"
          :icon="['fas', 'keyboard']"
        />
        <FtSettingSwitchRow
          setting="enableVideoZoom"
          :title="t('Settings.Player Settings.Enable Video Zoom')"
          :description="t('Tooltips.Player Settings.Enable Video Zoom')"
          :icon="['fas', 'magnifying-glass']"
        />
        <template v-if="usesMobilePlayer">
          <FtSettingSwitchRow
            setting="enableMobileFullscreenSwipe"
            :title="t('Settings.Player Settings.Swipe Up or Down to Enter or Exit Fullscreen')"
            :icon="['fas', 'fullscreen']"
          />
          <FtSettingSwitchRow
            setting="enableMobileFullscreenSeek"
            :title="t('Settings.Player Settings.Swipe Left or Right to Seek in Fullscreen')"
            :icon="['fas', 'right-left']"
          />
          <FtSettingSwitchRow
            v-if="store.getters.getEnableMobileFullscreenSeek"
            setting="showMobileSeekPreview"
            :title="t('Settings.Player Settings.Show Swipe to Seek Preview')"
            :icon="['fas', 'images']"
          />
        </template>
        <FtSettingSwitchRow
          v-if="IS_CAPACITOR || HAS_TOUCH_SCREEN"
          setting="enableDoubleTapSeek"
          :title="t('Settings.Player Settings.Double-Tap the Sides to Skip')"
          :tooltip="t('Tooltips.Player Settings.Double-Tap the Sides to Skip')"
          :icon="['fas', 'hand-pointer']"
        />
        <FtSettingSwitchRow
          v-if="usesMobilePlayer"
          setting="enableMobileChapterTaps"
          :title="t('Settings.Player Settings.Double-Tap With Two Fingers to Skip Chapters')"
          :tooltip="t('Tooltips.Player Settings.Double-Tap With Two Fingers to Skip Chapters')"
          :icon="['fas', 'forward-step']"
        />
        <template v-if="IS_CAPACITOR">
          <FtSettingSwitchRow
            setting="mobileFullscreenBrightness"
            :title="t('Settings.Player Settings.Swipe Gestures.Fullscreen Brightness')"
            :icon="['fas', 'sun']"
          />
          <FtSettingsRow
            :title="t('Settings.Player Settings.Swipe Gestures.Left')"
            :description="t('Settings.Player Settings.Swipe Gestures.Hint')"
            :icon="MOBILE_SWIPE_ACTION_ICONS[store.getters.getMobileLeftSwipeAction]"
          >
            <FtSelect
              hide-label
              :placeholder="t('Settings.Player Settings.Swipe Gestures.Left')"
              :value="store.getters.getMobileLeftSwipeAction"
              setting-key="mobileLeftSwipeAction"
              :select-names="mobileSwipeActionNames"
              :select-values="MOBILE_SWIPE_ACTION_VALUES"
              :option-icons="getOptionIcons(MOBILE_SWIPE_ACTION_VALUES, MOBILE_SWIPE_ACTION_ICONS)"
              @change="store.dispatch('updateMobileLeftSwipeAction', $event)"
            />
          </FtSettingsRow>
          <FtSettingsRow
            :title="t('Settings.Player Settings.Swipe Gestures.Right')"
            :description="t('Settings.Player Settings.Swipe Gestures.Hint')"
            :icon="MOBILE_SWIPE_ACTION_ICONS[store.getters.getMobileRightSwipeAction]"
          >
            <FtSelect
              hide-label
              :placeholder="t('Settings.Player Settings.Swipe Gestures.Right')"
              :value="store.getters.getMobileRightSwipeAction"
              setting-key="mobileRightSwipeAction"
              :select-names="mobileSwipeActionNames"
              :select-values="MOBILE_SWIPE_ACTION_VALUES"
              :option-icons="getOptionIcons(MOBILE_SWIPE_ACTION_VALUES, MOBILE_SWIPE_ACTION_ICONS)"
              @change="store.dispatch('updateMobileRightSwipeAction', $event)"
            />
          </FtSettingsRow>
        </template>
      </div>
    </FtSettingsSection>
  </template>
  <template v-else>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Viewing Modes')"
      :icon="['fas', 'expand']"
    >
      <div class="settingsRows">
        <FtSettingsRow
          :title="t('Settings.Player Settings.Default Viewing Mode.Default Viewing Mode')"
          :tooltip="t('Settings.Player Settings.Default Viewing Mode.Tooltip')"
          :icon="['fas', 'expand']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.Player Settings.Default Viewing Mode.Default Viewing Mode')"
            :value="defaultViewingMode"
            setting-key="defaultViewingMode"
            :select-names="viewingModeNames"
            :select-values="viewingModeValues"
            :option-icons="getOptionIcons(viewingModeValues, VIEWING_MODE_ICONS)"
            @change="store.dispatch('updateDefaultViewingMode', $event)"
          />
        </FtSettingsRow>
        <FtSettingSwitchRow
          v-if="IS_CAPACITOR"
          setting="mobileAutoPictureInPicture"
          :title="t('Settings.Player Settings.Auto Picture in Picture.Auto Picture in Picture')"
          :icon="['fas', 'picture-in-picture']"
        />
        <FtSettingsRow
          v-else
          :title="t('Settings.Player Settings.Auto Picture in Picture.Auto Picture in Picture')"
          :tooltip="autoPictureInPictureTooltip"
          :icon="['fas', 'picture-in-picture']"
        >
          <FtSelect
            hide-label
            multiple
            :placeholder="t('Settings.Player Settings.Auto Picture in Picture.Auto Picture in Picture')"
            :empty-label="t('Global.Off')"
            :value="activeAutoPictureInPictureTriggers"
            setting-key="autoPictureInPictureTriggers"
            :select-names="autoPictureInPictureTriggerLabels"
            :select-values="AUTO_PIP_TRIGGER_VALUES"
            :disabled-values="autoPictureInPictureDisabledTriggers"
            @change="updateAutoPictureInPictureTriggers"
          />
        </FtSettingsRow>
        <FtSettingsRow
          v-if="IS_CAPACITOR && !IS_IOS"
          :title="t('Settings.Player Settings.Picture in Picture Buttons.Picture in Picture Buttons')"
          :description="t('Tooltips.Player Settings.Picture in Picture Buttons')"
          :icon="['fas', 'forward-step']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.Player Settings.Picture in Picture Buttons.Picture in Picture Buttons')"
            :value="store.getters.getPictureInPictureButtons"
            setting-key="pictureInPictureButtons"
            :select-names="pictureInPictureButtonNames"
            :select-values="PICTURE_IN_PICTURE_BUTTON_VALUES"
            @change="store.dispatch('updatePictureInPictureButtons', $event)"
          />
        </FtSettingsRow>
        <FtSettingSwitchRow
          v-if="USING_ELECTRON || IS_CAPACITOR"
          setting="keepPlayingOnNavigation"
          :title="t('Settings.Player Settings.Keep Playing After Leaving Video')"
          :icon="['fas', 'play']"
        />
        <FtSettingSwitchRow
          setting="keepPlayerVisibleOnScroll"
          :title="t('Settings.Player Settings.Keep Player Visible When Scrolling')"
          :tooltip="t('Settings.Player Settings.Keep Player Visible When Scrolling Tooltip')"
          :icon="['fas', 'thumbtack']"
        />
        <FtSettingSwitchRow
          setting="enterFullscreenOnDisplayRotate"
          :title="t('Settings.Player Settings.Enter Fullscreen on Display Rotate')"
          :icon="['fas', 'smartphone']"
        />
        <template v-if="IS_CAPACITOR">
          <FtSettingSwitchRow
            v-if="!IS_IOS && enterFullscreenOnDisplayRotate"
            setting="fullscreenRotationIgnoresSystemLock"
            :title="t('Settings.Player Settings.Ignore System Rotation Lock for Fullscreen')"
            :description="t('Tooltips.Player Settings.Ignore System Rotation Lock for Fullscreen')"
            :icon="['fas', 'lock']"
          />
          <FtSettingsRow
            :title="t('Settings.Player Settings.Rotate Wide Videos to Landscape in Fullscreen')"
            :description="t('Tooltips.Player Settings.Rotate Wide Videos to Landscape in Fullscreen')"
            :icon="['fas', 'rotate-right']"
          >
            <FtSelect
              hide-label
              :placeholder="t('Settings.Player Settings.Rotate Wide Videos to Landscape in Fullscreen')"
              :value="store.getters.getFullscreenLandscapeRotation"
              setting-key="fullscreenLandscapeRotation"
              :select-names="fullscreenLandscapeRotationNames"
              :select-values="FULLSCREEN_LANDSCAPE_ROTATION_VALUES"
              @change="store.dispatch('updateFullscreenLandscapeRotation', $event)"
            />
          </FtSettingsRow>
          <FtSettingSwitchRow
            v-if="!IS_IOS"
            setting="keepStatusBarHiddenInFullscreen"
            :title="t('Settings.Player Settings.Keep Status Bar Hidden in Fullscreen')"
            :description="t('Tooltips.Player Settings.Keep Status Bar Hidden in Fullscreen')"
            :icon="['fas', 'eye-slash']"
          />
        </template>
        <FtSettingsRow
          :title="t('Settings.Distraction Free Settings.Playing Interface Hide Delay')"
          :icon="['fas', 'eye-slash']"
        >
          <FtSlider
            hide-label
            :label="t('Settings.Distraction Free Settings.Playing Interface Hide Delay')"
            :default-value="store.getters.getPlayingInterfaceHideDelay"
            setting-key="playingInterfaceHideDelay"
            :min-value="0.5"
            :max-value="10"
            :step="0.5"
            value-extension="s"
            @change="store.dispatch('updatePlayingInterfaceHideDelay', $event)"
          />
        </FtSettingsRow>
      </div>
      <PlayerInterfaceSettings />
    </FtSettingsSection>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Screenshots')"
      :icon="['fas', 'camera']"
    >
      <div class="settingsRows">
        <FtSettingSwitchRow
          setting="enableScreenshot"
          :title="t('Settings.Player Settings.Screenshot.Enable')"
          :icon="['fas', 'camera']"
        />
        <template v-if="enableScreenshot">
          <FtSettingsRow
            :title="t('Settings.Player Settings.Screenshot.Mode')"
            :icon="['fas', 'file-export']"
          >
            <FtSelect
              hide-label
              :placeholder="t('Settings.Player Settings.Screenshot.Mode')"
              :value="screenshotMode"
              setting-key="screenshotMode"
              :select-names="screenshotModeNames"
              :select-values="screenshotModeValues"
              :option-icons="getOptionIcons(screenshotModeValues, SCREENSHOT_MODE_ICONS)"
              @change="handleUpdateScreenshotMode"
            />
          </FtSettingsRow>
          <template v-if="screenshotMode !== 'clipboard'">
            <FtSettingsRow
              :title="t('Settings.Player Settings.Screenshot.Format Label')"
              :icon="['fas', 'file-image']"
            >
              <FtSelect
                hide-label
                :placeholder="t('Settings.Player Settings.Screenshot.Format Label')"
                :value="screenshotFormat"
                setting-key="screenshotFormat"
                :select-names="SCREENSHOT_FORMAT_NAMES"
                :select-values="SCREENSHOT_FORMAT_VALUES"
                :option-groups="SCREENSHOT_FORMAT_GROUPS"
                :option-group-labels="{
                  legacy: t('Settings.Player Settings.Screenshot.Legacy Formats'),
                  modern: t('Settings.Player Settings.Screenshot.Modern Formats')
                }"
                @change="handleUpdateScreenshotFormat"
              />
            </FtSettingsRow>
            <FtSettingsRow
              :title="t('Settings.Player Settings.Screenshot.Quality Label')"
              :icon="['fas', 'images']"
            >
              <FtSlider
                hide-label
                :label="t('Settings.Player Settings.Screenshot.Quality Label')"
                :default-value="screenshotQuality"
                setting-key="screenshotQuality"
                :min-value="0"
                :max-value="100"
                :step="1"
                value-extension="%"
                :disabled="screenshotFormat === 'png'"
                @change="screenshotQuality = $event"
              />
            </FtSettingsRow>
          </template>
          <FtSettingsRow
            v-if="(USING_ELECTRON || IS_CAPACITOR) && screenshotMode === 'default_folder'"
            class="screenshotFolderRow"
            :title="t('Settings.Player Settings.Screenshot.Folder Label')"
            :description="displayAndroidPath(screenshotFolder)"
            :icon="['fas', 'folder-open']"
          >
            <FtButton
              :label="t('Settings.Player Settings.Screenshot.Folder Button')"
              :icon="['fas', 'folder-open']"
              @click="chooseScreenshotFolder"
            />
          </FtSettingsRow>
        </template>
      </div>
      <FtFlexBox
        v-if="enableScreenshot && screenshotMode !== 'clipboard'"
        class="screenshotFolderContainer"
      >
        <FtInput
          class="screenshotFilenamePatternInput"
          :tooltip="t('Settings.Player Settings.Screenshot.File Name Tooltip')"
          :label="t('Settings.Player Settings.Screenshot.File Name Label')"
          :icon="['fas', 'file-lines']"
          placeholder="%Y-%M-%D_%H-%N-%S"
          :value="screenshotFilenamePattern"
          setting-key="screenshotFilenamePattern"
          :show-action-button="false"
          @input="handleScreenshotFilenamePatternChanged"
        />
        <FtInput
          class="screenshotFilenamePatternExample"
          :label="t('Form Inputs.Filename Preview')"
          :icon="['fas', 'file-image']"
          placeholder="2026-10-04_12-30-00.png"
          :value="screenshotFilenameExample"
          :show-action-button="false"
          :disabled="true"
        />
      </FtFlexBox>
    </FtSettingsSection>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Timestamp Notes')"
      :icon="['fas', 'note-sticky']"
    >
      <div class="settingsRows">
        <FtSettingSwitchRow
          setting="enableTimestampNotes"
          :title="t('Settings.Player Settings.Timestamp Notes.Enable')"
          :tooltip="t('Tooltips.Player Settings.Enable Timestamp Notes')"
          :icon="['fas', 'note-sticky']"
        >
          <template
            v-if="enableTimestampNotes"
            #details
          >
            <FtButton
              class="showTimestampNotes"
              :label="t('Settings.Player Settings.Timestamp Notes.Show Notes')"
              :icon="['fas', 'note-sticky']"
              to="/notes"
              @click="store.dispatch('hideSettingsWindow')"
            />
          </template>
        </FtSettingSwitchRow>
      </div>
    </FtSettingsSection>
  </template>
</template>

<script setup>
import FtIconButton from '../../FtIconButton/FtIconButton.vue'
import { displayAndroidPath } from '../../../helpers/androidStorage'
import { folders } from '../../../platform/folders'
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingPresetRow from '../../FtSettingPresetRow/FtSettingPresetRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import PlayerInterfaceSettings from './PlayerInterfaceSettings.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtButton from '../../FtButton/FtButton.vue'
import FtSyncedSettingIndicator from '../../FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'
import InterfaceCustomizer from '../Appearance/InterfaceCustomizer/InterfaceCustomizer.vue'

import store from '../../../store/index'
import { useSetting } from '../../../composables/useSetting'
import { useScrollClamp } from '../../../composables/useScrollClamp'
import { DEFAULT_SETTINGS } from '../../../store/modules/settings'
import { getDataSaverPresets } from '../../../helpers/settingPresets'
import { getLocalizedShortcut, showToast } from '../../../helpers/utils'
import { getOptionIcons, MEDIA_FORMAT_ICONS } from '../../../helpers/settingOptionIcons'
import { DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS } from '../../../../constants'
import {
  getHoldPlaybackRateMultiplierNames,
  HOLD_PLAYBACK_RATE_MULTIPLIERS,
  normalizeHoldPlaybackRateMultiplier,
} from '../../../helpers/holdPlaybackRate.js'
import { initializePlatformInfo, supportsAutoPictureInPictureMinimize } from '../../../helpers/platform'
import { getAutoQualityFallback, playbackEngineSupportsAutoQuality } from '../../../helpers/player/autoQuality'
import { PLAYBACK_RATE_SLIDER_MIN, PLAYBACK_RATE_SLIDER_STEP } from '../../../helpers/player/playbackRates'
import { createFrameWrite } from '../../../helpers/frameWrite'
import { hasTouchScreen } from '../../../helpers/touchScreen'
import { usesMobilePlayer } from '../../../helpers/mobilePlayer'

defineProps({
  // Which tab of the Player settings to show
  tab: {
    type: String,
    default: 'playback',
    validator: value => ['playback', 'controls', 'viewing'].includes(value)
  }
})

const { t } = useI18n()

const QUICK_PLAYBACK_SPEED_DRAG_THRESHOLD_PX = 5
const QUICK_PLAYBACK_SPEED_SETTLE_DURATION_MS = 180
const QUICK_PLAYBACK_SPEED_LIMIT = 14

/** @type {boolean} */
const USING_ELECTRON = process.env.IS_ELECTRON
const IS_CAPACITOR = process.env.IS_CAPACITOR
const HAS_TOUCH_SCREEN = hasTouchScreen()
const IS_IOS = process.env.IS_IOS
// Only Android lets the app choose the buttons of its media notification.
const customizePlayerTabs = IS_CAPACITOR && !IS_IOS
  ? ['controlBar', 'fullscreenActions', 'miniPlayer', 'mediaNotification']
  : ['controlBar', 'fullscreenActions', 'miniPlayer']

const dataSaverPresets = getDataSaverPresets(DEFAULT_SETTINGS, {
  supportsMeteredNetworks: !!IS_CAPACITOR && !IS_IOS
})
const dataSaverNames = computed(() => ({
  off: t('Settings.Player Settings.Data Saver.Off'),
  metered: t('Settings.Player Settings.Data Saver.Metered'),
  always: t('Settings.Player Settings.Data Saver.Always'),
  custom: t('Settings.Player Settings.Data Saver.Custom')
}))
const PICTURE_IN_PICTURE_BUTTON_VALUES = ['previousNext', 'seek']
const pictureInPictureButtonNames = computed(() => [
  t('Settings.Player Settings.Picture in Picture Buttons.Previous and Next'),
  t('Settings.Player Settings.Picture in Picture Buttons.Rewind and Fast Forward'),
])
const FULLSCREEN_LANDSCAPE_ROTATION_VALUES = ['always', 'button', 'never']
const fullscreenLandscapeRotationNames = computed(() => [
  t('Settings.Player Settings.Landscape Rotation Modes.Always'),
  t('Settings.Player Settings.Landscape Rotation Modes.Fullscreen Button'),
  t('Settings.Player Settings.Landscape Rotation Modes.Never'),
])

const MOBILE_SWIPE_ACTION_VALUES = ['disabled', 'brightness', 'volume', 'speed']
const MOBILE_SWIPE_ACTION_ICONS = {
  disabled: ['fas', 'xmark'],
  brightness: ['fas', 'sun'],
  volume: ['fas', 'volume-high'],
  speed: ['fas', 'gauge-high'],
}
const mobileSwipeActionNames = computed(() => [
  t('Settings.Player Settings.Swipe Gestures.Disabled'),
  t('Settings.Player Settings.Swipe Gestures.Brightness'),
  t('Settings.Player Settings.Swipe Gestures.Volume'),
  t('Settings.Player Settings.Playback Speed'),
])

/** @type {import('vue').ComputedRef<boolean>} */
// The mobile player has no volume to scroll.
const videoVolumeMouseScroll = computed(() => !usesMobilePlayer && store.getters.getVideoVolumeMouseScroll)

/** @type {import('vue').ComputedRef<boolean>} */
const rememberVolume = computed(() => store.getters.getRememberVolume)

const showSkipSilenceButton = computed(() => store.getters.getShowSkipSilenceButton)

// iOS can only cast with DLNA.
const castProtocolOptions = computed(() => [
  {
    value: 'googleCast',
    name: t('Settings.Player Settings.Player Controls.Google Cast'),
    description: t('Settings.Player Settings.Player Controls.Google Cast Description'),
  },
  {
    value: 'fcast',
    name: t('Settings.Player Settings.Player Controls.FCast'),
    description: t('Settings.Player Settings.Player Controls.FCast Description'),
  },
  {
    value: 'dlna',
    name: t('Settings.Player Settings.Player Controls.DLNA'),
    description: t('Settings.Player Settings.Player Controls.DLNA Description'),
  },
].filter(({ value }) => value === 'dlna' || USING_ELECTRON || !IS_IOS))

/**
 * Keeps protocols that this platform doesn't offer, which synced settings can
 * hold for other devices.
 * @param {string[]} protocols
 */
function updateCastProtocols(protocols) {
  const offered = castProtocolOptions.value.map(({ value }) => value)
  store.dispatch('updateCastProtocols', [
    ...protocols,
    ...store.getters.getCastProtocols.filter(protocol => !offered.includes(protocol)),
  ])
}

const castProtocolsTooltip = computed(() => castProtocolOptions.value
  .map(({ name, description }) => `${name}: ${description}`)
  .join('\n'))

const enableSkipSilenceByDefault = useSetting('enableSkipSilenceByDefault')

/** @type {import('vue').ComputedRef<number>} */
const holdPlaybackRateMultiplier = computed(() => normalizeHoldPlaybackRateMultiplier(store.getters.getHoldPlaybackRateMultiplier))

const holdPlaybackRateMultiplierNames = computed(() => getHoldPlaybackRateMultiplierNames(t))

/** @type {import('vue').ComputedRef<boolean>} */
const videoSkipMouseScroll = computed(() => store.getters.getVideoSkipMouseScroll)

/** @type {import('vue').ComputedRef<boolean>} */
const hideRecommendedVideos = computed(() => store.getters.getHideRecommendedVideos)

/** @type {import('vue').ComputedRef<boolean>} */
const useCustomShortsPlayer = computed(() => store.getters.getUseCustomShortsPlayer)
// The TV layout plays Shorts in its full-window player, which neither loops them nor moves to the next one.
const shortsPlayerSettingsShown = computed(() => useCustomShortsPlayer.value && !store.getters.getTvLayout)

/** @type {import('vue').ComputedRef<boolean>} */
const enterFullscreenOnDisplayRotate = computed(() => store.getters.getEnterFullscreenOnDisplayRotate)

/** @type {import('vue').ComputedRef<boolean>} */
const continuePlaybackWhenScreenIsLocked = computed(() => store.getters.getContinuePlaybackWhenScreenIsLocked)

/** @type {import('vue').ComputedRef<string>} */
const externalPlayer = computed(() => store.getters.getExternalPlayer)

// Android starts these in its rotation fullscreen, which needs no user gesture.
const fullscreenViewingModesSupported = process.env.IS_ELECTRON || process.env.IS_ANDROID

const defaultViewingMode = computed(() => {
  /** @type {'default' | 'theatre' | 'fullwindow' | 'fullscreen' | 'pip' | 'external_player'} */
  const defaultViewingMode = store.getters.getDefaultViewingMode

  if ((process.env.IS_CAPACITOR && ['fullwindow', 'fullwindow_always_on'].includes(defaultViewingMode)) ||
    (defaultViewingMode === 'external_player' && (!process.env.IS_ELECTRON || externalPlayer.value === '')) ||
    (!process.env.IS_ELECTRON && defaultViewingMode === 'pip') ||
    (!fullscreenViewingModesSupported && ['fullscreen', 'fullscreen_always_on'].includes(defaultViewingMode))) {
    return 'default'
  }

  return defaultViewingMode
})

const viewingModeNames = computed(() => {
  const viewingModeNames = [
    t('Settings.General Settings.Thumbnail Preference.Default'),
    t('Settings.Player Settings.Default Viewing Mode.Theater'),
    ...(!process.env.IS_CAPACITOR
      ? [
          t('Video.Player.Full Window'),
          t('Settings.Player Settings.Default Viewing Mode.Full Window (Always On)'),
        ]
      : []),

    ...fullscreenViewingModesSupported
      ? [
          t('Settings.Player Settings.Default Viewing Mode.Full Screen'),
          t('Settings.Player Settings.Default Viewing Mode.Full Screen (Always On)'),
        ]
      : [],
    ...process.env.IS_ELECTRON ? [t('Settings.Player Settings.Default Viewing Mode.Picture in Picture')] : []
  ]

  if (process.env.IS_ELECTRON && externalPlayer.value !== '') {
    viewingModeNames.push(
      t('Settings.Player Settings.Default Viewing Mode.External Player', { externalPlayerName: externalPlayer.value })
    )
  }

  return viewingModeNames
})

const viewingModeValues = computed(() => {
  const viewingModeValues = [
    'default',
    'theatre',
    ...(!process.env.IS_CAPACITOR ? ['fullwindow', 'fullwindow_always_on'] : []),

    ...fullscreenViewingModesSupported ? ['fullscreen', 'fullscreen_always_on'] : [],
    ...process.env.IS_ELECTRON ? ['pip'] : []
  ]

  if (process.env.IS_ELECTRON && externalPlayer.value !== '') {
    viewingModeValues.push('external_player')
  }

  return viewingModeValues
})

const VIEWING_MODE_ICONS = {
  default: ['fas', 'circle-play'],
  theatre: ['fas', 'theatre-mode'],
  fullwindow: ['fas', 'full-window'],
  fullwindow_always_on: ['fas', 'full-window'],
  fullscreen: ['fas', 'fullscreen'],
  fullscreen_always_on: ['fas', 'fullscreen'],
  pip: ['fas', 'picture-in-picture'],
  external_player: ['fas', 'external-player'],
}

const AUTO_PIP_TRIGGER_VALUES = ['tab', 'minimize', 'blur']

initializePlatformInfo()

const autoPictureInPictureTriggerLabels = computed(() => [
  t('Settings.Player Settings.Auto Picture in Picture.On Tab Change'),
  t('Settings.Player Settings.Auto Picture in Picture.On Window Minimize'),
  t('Settings.Player Settings.Auto Picture in Picture.On Window Hide')
])

// Videos that keep playing in the mini player do not enter Picture-in-Picture on tab changes.
const autoPictureInPictureDisabledTriggers = computed(() => [
  ...(store.getters.getKeepPlayingOnNavigation && (USING_ELECTRON || IS_CAPACITOR) ? ['tab'] : []),
  ...(supportsAutoPictureInPictureMinimize.value ? [] : ['minimize'])
])

// Why some triggers can't be chosen
const autoPictureInPictureTooltip = computed(() => [
  ...(autoPictureInPictureDisabledTriggers.value.includes('tab')
    ? [t('Settings.Player Settings.Auto Picture in Picture.On Tab Change Mini Player')]
    : []),
  ...(supportsAutoPictureInPictureMinimize.value
    ? []
    : [t('Settings.Player Settings.Auto Picture in Picture.Wayland Minimize Unsupported')])
].join('\n'))

/** @type {import('vue').WritableComputedRef<string[]>} */
const autoPictureInPictureTriggers = computed({
  get: () => store.getters.getAutoPictureInPictureTriggers,
  set: (value) => store.dispatch('updateAutoPictureInPictureTriggers', value)
})

// Unavailable triggers show as off, but stay saved for when they are available again.
const activeAutoPictureInPictureTriggers = computed(() => autoPictureInPictureTriggers.value
  .filter(trigger => !autoPictureInPictureDisabledTriggers.value.includes(trigger)))

/** @param {string[]} triggers */
function updateAutoPictureInPictureTriggers(triggers) {
  autoPictureInPictureTriggers.value = [
    ...triggers,
    ...autoPictureInPictureTriggers.value.filter(trigger => autoPictureInPictureDisabledTriggers.value.includes(trigger))
  ]
}

const FORMAT_VALUES = ['dash', 'legacy', 'audio']

const formatNames = computed(() => [
  t('Settings.Player Settings.Default Media Format.Dash Formats'),
  t('Settings.Player Settings.Default Media Format.Legacy Formats'),
  t('Settings.Player Settings.Default Media Format.Audio Formats')
])

const defaultVideoFormat = useSetting('defaultVideoFormat')

const RESOLUTION_VALUES = ['2160', '1440', '1080', '720', '480', '360', '240', '144']

/**
 * Auto quality is broken with SABR, so it is only offered unless every
 * video's streams use it.
 * @type {import('vue').ComputedRef<boolean>}
 */
const autoQualityAvailable = computed(() => {
  return playbackEngineSupportsAutoQuality(store.getters.getVideoPlaybackEngine, store.getters.getBuiltInStreams)
})

const qualityValues = computed(() => {
  return autoQualityAvailable.value ? [...RESOLUTION_VALUES, 'auto'] : RESOLUTION_VALUES
})

const qualityNames = computed(() => [
  t('Settings.Player Settings.Default Quality.4k'),
  t('Settings.Player Settings.Default Quality.1440p'),
  t('Settings.Player Settings.Default Quality.1080p'),
  t('Settings.Player Settings.Default Quality.720p'),
  t('Settings.Player Settings.Default Quality.480p'),
  t('Settings.Player Settings.Default Quality.360p'),
  t('Settings.Player Settings.Default Quality.240p'),
  t('Settings.Player Settings.Default Quality.144p'),

  ...(autoQualityAvailable.value ? [t('Settings.Player Settings.Default Quality.Auto')] : [])
])

/** @type {import('vue').ComputedRef<'2160' | '1440' | '1080' | '720' | '480' | '360' | '240' | '144' | 'auto'>} */
const defaultQuality = computed(() => {
  const value = store.getters.getDefaultQuality

  if (value === 'auto' && !autoQualityAvailable.value) { return getAutoQualityFallback() }

  return value
})

const NETWORK_QUALITY_LIMIT_VALUES = ['none', ...RESOLUTION_VALUES]

const networkQualityLimitNames = computed(() => [
  t('Settings.Player Settings.Quality Limit on Metered Networks.No Limit'),
  ...qualityNames.value.slice(0, RESOLUTION_VALUES.length)
])

const meteredNetworkQualityLimit = useSetting('meteredNetworkQualityLimit')
const roamingQualityLimit = useSetting('roamingQualityLimit')

const PLAYBACK_RATE_INTERVAL_VALUES = ['0.1', '0.25', '0.5', '1']

/** @type {import('vue').ComputedRef<number>} */
const videoPlaybackRateInterval = computed(() => store.getters.getVideoPlaybackRateInterval)

/** @type {import('vue').ComputedRef<string>} */
const videoPlaybackRateIntervalString = computed(() => store.getters.getVideoPlaybackRateInterval.toString())

/**
 * @param {string} value
 */
function updateVideoPlaybackRateInterval(value) {
  store.dispatch('updateVideoPlaybackRateInterval', parseFloat(value))
}

const defaultInterval = useSetting('defaultInterval')

const defaultAutoplayInterruptionIntervalHours = useSetting('defaultAutoplayInterruptionIntervalHours')

const defaultSkipInterval = useSetting('defaultSkipInterval')
const ambientMode = useSetting('ambientMode')
const ambientModeStrength = useSetting('ambientModeStrength')

/** @type {import('vue').ComputedRef<number>} */
const defaultVolume = computed(() => Math.round(store.getters.getDefaultVolume * 100))

/**
 * @param {number} value
 */
function updateDefaultVolume(value) {
  store.dispatch('updateDefaultVolume', value / 100)
}

const defaultPlayback = useSetting('defaultPlayback')

const maxVideoPlaybackRate = useSetting('maxVideoPlaybackRate')

/** @type {import('vue').ComputedRef<boolean>} */
const useQuickPlaybackSpeedBar = computed(() => store.getters.getUseQuickPlaybackSpeedBar)

/** @type {import('vue').Ref<boolean>} */
const showQuickPlaybackSpeedBarManager = ref(false)

// Deleting, resetting, or a taller viewport can shorten the list below the scroll offset
const quickPlaybackSpeedList = useTemplateRef('quickPlaybackSpeedListRef')
useScrollClamp(useTemplateRef('quickPlaybackSpeedScrollRef'), quickPlaybackSpeedList)

/** @type {import('vue').Ref<string | null>} */
const editingQuickPlaybackSpeedNameId = ref(null)

/** @type {import('vue').Ref<string | null>} */
const draggedQuickPlaybackSpeedId = ref(null)

/** @type {import('vue').Ref<boolean>} */
const isQuickPlaybackSpeedDragSettling = ref(false)

/** @type {import('vue').Ref<boolean>} */
const suppressQuickPlaybackSpeedDragTransitions = ref(false)

/** @type {ReturnType<typeof window.setTimeout> | null} */
let quickPlaybackSpeedSettleTimeoutId = null

/** @type {null | {id: string, sourceIndex: number, targetIndex: number, pointerStartY: number, rects: Array<{id: string, top: number, height: number}>, gap: number, started: boolean, moved: boolean, draggedOffset: number}} */
let quickPlaybackSpeedDragSession = null
// The speeds follow the latest drag position once per frame.
const quickPlaybackSpeedDragWrite = createFrameWrite()

/** @type {import('vue').ComputedRef<string>} */
const quickPlaybackSpeedBarOptions = computed(() => store.getters.getQuickPlaybackSpeedBarOptions)

/** @type {import('vue').ComputedRef<Array<{id: string, speed: number, name: string}>>} */
const quickPlaybackSpeedBarEntries = computed(() => {
  return parseQuickPlaybackSpeedBarOptions(quickPlaybackSpeedBarOptions.value)
})

/** @type {import('vue').ComputedRef<boolean>} */
const hasModifiedQuickPlaybackSpeedBarOptions = computed(() => {
  return quickPlaybackSpeedBarEntries.value.length !== DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS.length ||
    quickPlaybackSpeedBarEntries.value.some((option, index) => {
      const defaultOption = DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS[index]
      return option.speed !== defaultOption.speed || option.name.trim() !== defaultOption.name
    })
})

/**
 * @param {string} value
 * @returns {Array<{id: string, speed: number, name: string}>}
 */
function parseQuickPlaybackSpeedBarOptions(value) {
  try {
    const parsedOptions = JSON.parse(value || '[]')

    if (!Array.isArray(parsedOptions)) {
      return getDefaultQuickPlaybackSpeedBarEntries()
    }

    const options = parsedOptions
      .map((option, index) => {
        const speed = Number.parseFloat(option?.speed)

        return {
          id: typeof option?.id === 'string' && option.id !== '' ? option.id : createQuickPlaybackSpeedOptionId(),
          speed,
          name: typeof option?.name === 'string' ? option.name : '',
        }
      })
      .filter((option) => Number.isFinite(option.speed) && option.speed > 0)

    return options.length > 0 ? options : getDefaultQuickPlaybackSpeedBarEntries()
  } catch (error) {
    console.error('Failed to parse quick playback speed bar options:', error)
    return getDefaultQuickPlaybackSpeedBarEntries()
  }
}

/**
 * @returns {Array<{id: string, speed: number, name: string}>}
 */
function getDefaultQuickPlaybackSpeedBarEntries() {
  return DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS.map((option, index) => ({
    id: `default-${index}`,
    ...option,
  }))
}

/**
 * @param {Array<{id?: string, speed: number, name: string}>} options
 */
function saveQuickPlaybackSpeedBarOptions(options) {
  const normalizedOptions = options
    .map((option) => ({
      id: typeof option.id === 'string' && option.id !== '' ? option.id : createQuickPlaybackSpeedOptionId(),
      speed: normalizeQuickPlaybackSpeed(option.speed),
      name: option.name.trim(),
    }))
    .filter((option) => option.speed > 0)
    .slice(0, QUICK_PLAYBACK_SPEED_LIMIT)

  return store.dispatch(
    'updateQuickPlaybackSpeedBarOptions',
    JSON.stringify(normalizedOptions.length > 0 ? normalizedOptions : [{ id: createQuickPlaybackSpeedOptionId(), speed: 1, name: '' }])
  )
}

/**
 * @returns {string}
 */
function createQuickPlaybackSpeedOptionId() {
  return `speed-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * @param {number|string} speed
 * @returns {number}
 */
function normalizeQuickPlaybackSpeed(speed) {
  const parsedSpeed = Number.parseFloat(speed)

  if (!Number.isFinite(parsedSpeed) || parsedSpeed <= 0) {
    return 1
  }

  return Number.parseFloat(parsedSpeed.toFixed(2)) || 1
}

/**
 * @param {{speed: number, name: string}} option
 * @returns {string}
 */
function getQuickPlaybackSpeedDisplayName(option) {
  return option.name.trim() || getAutomaticQuickPlaybackSpeedName(option.speed)
}

/**
 * @param {number} speed
 * @returns {string}
 */
function getAutomaticQuickPlaybackSpeedName(speed) {
  if (Math.abs(speed - 1) < 0.01) {
    return t('Video.Player.Normal')
  }

  if (speed < 1) {
    return `${Math.round(speed * 100)}%`
  }

  return `${speed}x`
}

function addQuickPlaybackSpeed() {
  const options = getEditableQuickPlaybackSpeedBarOptions()

  if (options.length >= QUICK_PLAYBACK_SPEED_LIMIT) {
    return
  }

  const lastSpeed = options.length > 0 ? options[options.length - 1].speed : 1
  options.push({
    id: createQuickPlaybackSpeedOptionId(),
    speed: normalizeQuickPlaybackSpeed(lastSpeed + videoPlaybackRateInterval.value),
    name: '',
  })
  saveQuickPlaybackSpeedBarOptions(options)
}

function resetQuickPlaybackSpeedBarOptions() {
  saveQuickPlaybackSpeedBarOptions(DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS)
  editingQuickPlaybackSpeedNameId.value = null
}

/**
 * @param {string} id
 * @param {string} name
 */
function updateQuickPlaybackSpeedName(id, name) {
  const options = getEditableQuickPlaybackSpeedBarOptions()
  const option = options.find((option) => option.id === id)

  if (!option) {
    return
  }

  option.name = name
  saveQuickPlaybackSpeedBarOptions(options)
}

/**
 * @param {string} id
 */
function resetQuickPlaybackSpeedName(id) {
  updateQuickPlaybackSpeedName(id, '')
  editingQuickPlaybackSpeedNameId.value = null
}

/**
 * @param {string} id
 * @param {string} speed
 */
function updateQuickPlaybackSpeed(id, speed) {
  const options = getEditableQuickPlaybackSpeedBarOptions()
  const option = options.find((option) => option.id === id)

  if (!option) {
    return
  }

  option.speed = normalizeQuickPlaybackSpeed(speed)
  saveQuickPlaybackSpeedBarOptions(options)
}

/**
 * @param {string} id
 */
function deleteQuickPlaybackSpeed(id) {
  const options = getEditableQuickPlaybackSpeedBarOptions()

  if (options.length <= 1) {
    return
  }

  const index = options.findIndex((option) => option.id === id)

  if (index === -1) {
    return
  }

  options.splice(index, 1)
  saveQuickPlaybackSpeedBarOptions(options)

  if (editingQuickPlaybackSpeedNameId.value === id) {
    editingQuickPlaybackSpeedNameId.value = null
  }
}

/**
 * Moves the speeds by their drag offsets. The rows are written directly, since
 * reactive offsets would render all of the player settings on every frame.
 * @param {Record<string, number>} offsets
 */
function applyQuickPlaybackSpeedDragOffsets(offsets) {
  for (const row of quickPlaybackSpeedList.value?.children ?? []) {
    const offset = offsets[row.dataset.quickPlaybackSpeedId] || 0
    row.style.transform = offset !== 0 ? `translate3d(0, ${offset}px, 0)` : ''
  }
}

/**
 * @returns {Array<{id: string, speed: number, name: string}>}
 */
function getEditableQuickPlaybackSpeedBarOptions() {
  return quickPlaybackSpeedBarEntries.value.map((option) => ({
    id: option.id,
    speed: option.speed,
    name: option.name,
  }))
}

/**
 * @param {number} index
 * @param {PointerEvent} event
 */
function startQuickPlaybackSpeedDrag(index, event) {
  const rows = Array.from(document.querySelectorAll('[data-quick-playback-speed-id]'))
    .filter((element) => element instanceof HTMLElement)
  const sourceElement = rows[index]

  if (!(sourceElement instanceof HTMLElement)) {
    return
  }

  finishQuickPlaybackSpeedDragSettle(true)

  const rects = rows.map((element) => {
    const rect = element.getBoundingClientRect()
    return {
      id: element.dataset.quickPlaybackSpeedId ?? '',
      top: rect.top,
      height: rect.height,
    }
  })
  let gap = 0

  if (rects.length > 1) {
    gap = rects[1].top - (rects[0].top + rects[0].height)
  }

  quickPlaybackSpeedDragSession = {
    id: sourceElement.dataset.quickPlaybackSpeedId ?? '',
    sourceIndex: index,
    targetIndex: index,
    pointerStartY: event.clientY,
    rects,
    gap,
    started: false,
    moved: false,
    draggedOffset: 0,
  }

  event.currentTarget.setPointerCapture?.(event.pointerId)
  window.addEventListener('pointermove', handleQuickPlaybackSpeedDragMove)
  window.addEventListener('pointerup', stopQuickPlaybackSpeedDrag)
  window.addEventListener('pointercancel', stopQuickPlaybackSpeedDrag)
}

/**
 * @param {PointerEvent} event
 */
function handleQuickPlaybackSpeedDragMove(event) {
  if (!quickPlaybackSpeedDragSession) {
    return
  }

  const dy = event.clientY - quickPlaybackSpeedDragSession.pointerStartY

  if (!quickPlaybackSpeedDragSession.started) {
    if (Math.abs(dy) < QUICK_PLAYBACK_SPEED_DRAG_THRESHOLD_PX) {
      return
    }

    quickPlaybackSpeedDragSession.started = true
    draggedQuickPlaybackSpeedId.value = quickPlaybackSpeedDragSession.id
  }

  quickPlaybackSpeedDragSession.moved = true
  event.preventDefault()

  const { rects, sourceIndex, gap } = quickPlaybackSpeedDragSession
  const sourceRect = rects[sourceIndex]
  const lastRect = rects[rects.length - 1]
  const newTop = Math.max(
    rects[0].top - sourceRect.height / 2,
    Math.min(lastRect.top + lastRect.height - sourceRect.height / 2, sourceRect.top + dy)
  )
  const draggedOffset = newTop - sourceRect.top
  const draggedCenter = newTop + sourceRect.height / 2
  let targetIndex = sourceIndex

  for (let i = 0; i < rects.length; i++) {
    if (i === sourceIndex) {
      continue
    }

    const center = rects[i].top + rects[i].height / 2
    if (i < sourceIndex && draggedCenter < center) {
      targetIndex = Math.min(targetIndex, i)
    } else if (i > sourceIndex && draggedCenter > center) {
      targetIndex = Math.max(targetIndex, i)
    }
  }

  quickPlaybackSpeedDragSession.targetIndex = targetIndex
  quickPlaybackSpeedDragSession.draggedOffset = draggedOffset
  quickPlaybackSpeedDragWrite.schedule(() => {
    applyQuickPlaybackSpeedDragOffsets(computeQuickPlaybackSpeedDragOffsets(
      rects,
      sourceIndex,
      targetIndex,
      gap,
      draggedOffset
    ))
  })
}

/**
 * @param {Array<{id: string, top: number, height: number}>} rects
 * @param {number} sourceIndex
 * @param {number} targetIndex
 * @param {number} gap
 * @param {number} draggedOffset
 * @returns {Record<string, number>}
 */
function computeQuickPlaybackSpeedDragOffsets(rects, sourceIndex, targetIndex, gap, draggedOffset) {
  const offsets = {}

  if (sourceIndex === targetIndex) {
    offsets[rects[sourceIndex].id] = draggedOffset
    return offsets
  }

  const order = rects.map((_, index) => index)
  const [source] = order.splice(sourceIndex, 1)
  order.splice(targetIndex, 0, source)

  let cursor = rects[0].top
  for (const index of order) {
    const rect = rects[index]
    if (index === sourceIndex) {
      offsets[rect.id] = draggedOffset
    } else {
      const delta = cursor - rect.top
      if (delta !== 0) {
        offsets[rect.id] = delta
      }
    }
    cursor += rect.height + gap
  }

  return offsets
}

/**
 * @param {Array<{id: string, top: number, height: number}>} rects
 * @param {number} sourceIndex
 * @param {number} targetIndex
 * @param {number} gap
 * @param {number} draggedOffset
 * @returns {Record<string, number>}
 */
function computeFinalQuickPlaybackSpeedDragOffsets(rects, sourceIndex, targetIndex, gap, draggedOffset) {
  if (sourceIndex === targetIndex) {
    return {}
  }

  const offsets = computeQuickPlaybackSpeedDragOffsets(rects, sourceIndex, targetIndex, gap, draggedOffset)
  const order = rects.map((_, index) => index)
  const [source] = order.splice(sourceIndex, 1)
  order.splice(targetIndex, 0, source)

  let cursor = rects[0].top
  for (const index of order) {
    if (index === sourceIndex) {
      offsets[rects[index].id] = cursor - rects[index].top
      break
    }
    cursor += rects[index].height + gap
  }

  return offsets
}

function stopQuickPlaybackSpeedDrag() {
  cleanupQuickPlaybackSpeedDragListeners()

  if (!quickPlaybackSpeedDragSession) {
    return
  }

  const { id, sourceIndex, targetIndex, started, rects, gap, draggedOffset } = quickPlaybackSpeedDragSession

  if (!started) {
    quickPlaybackSpeedDragSession = null
    return
  }

  draggedQuickPlaybackSpeedId.value = null
  isQuickPlaybackSpeedDragSettling.value = true
  // The rows slide to their places once the settling transition applies.
  const finalOffsets = computeFinalQuickPlaybackSpeedDragOffsets(
    rects,
    sourceIndex,
    targetIndex,
    gap,
    draggedOffset
  )
  nextTick(() => applyQuickPlaybackSpeedDragOffsets(finalOffsets))

  quickPlaybackSpeedSettleTimeoutId = window.setTimeout(() => {
    quickPlaybackSpeedSettleTimeoutId = null
    commitQuickPlaybackSpeedReorder(id, sourceIndex, targetIndex)
  }, QUICK_PLAYBACK_SPEED_SETTLE_DURATION_MS)

  quickPlaybackSpeedDragSession = null
}

function cleanupQuickPlaybackSpeedDragListeners() {
  quickPlaybackSpeedDragWrite.cancel()
  window.removeEventListener('pointermove', handleQuickPlaybackSpeedDragMove)
  window.removeEventListener('pointerup', stopQuickPlaybackSpeedDrag)
  window.removeEventListener('pointercancel', stopQuickPlaybackSpeedDrag)
}

/**
 * @param {string} id
 * @param {number} sourceIndex
 * @param {number} targetIndex
 */
async function commitQuickPlaybackSpeedReorder(id, sourceIndex, targetIndex) {
  if (sourceIndex !== targetIndex) {
    const options = getEditableQuickPlaybackSpeedBarOptions()
    const currentIndex = options.findIndex((option) => option.id === id)

    if (currentIndex !== -1) {
      const [option] = options.splice(currentIndex, 1)
      options.splice(targetIndex, 0, option)
      suppressQuickPlaybackSpeedDragTransitions.value = true
      await saveQuickPlaybackSpeedBarOptions(options)
    }
  }

  isQuickPlaybackSpeedDragSettling.value = false

  // After the rows render in their new order
  nextTick(() => {
    applyQuickPlaybackSpeedDragOffsets({})
    requestAnimationFrame(() => {
      suppressQuickPlaybackSpeedDragTransitions.value = false
    })
  })
}

/**
 * @param {boolean} [immediate=false]
 */
function finishQuickPlaybackSpeedDragSettle(immediate = false) {
  if (quickPlaybackSpeedSettleTimeoutId !== null) {
    window.clearTimeout(quickPlaybackSpeedSettleTimeoutId)
    quickPlaybackSpeedSettleTimeoutId = null
  }

  if (immediate) {
    suppressQuickPlaybackSpeedDragTransitions.value = true
  }

  // A drag that another handle replaces can still have a write queued.
  quickPlaybackSpeedDragWrite.cancel()
  applyQuickPlaybackSpeedDragOffsets({})
  draggedQuickPlaybackSpeedId.value = null
  isQuickPlaybackSpeedDragSettling.value = false
  quickPlaybackSpeedDragSession = null

  if (immediate) {
    nextTick(() => {
      requestAnimationFrame(() => {
        suppressQuickPlaybackSpeedDragTransitions.value = false
      })
    })
  }
}

onBeforeUnmount(() => {
  cleanupQuickPlaybackSpeedDragListeners()
  finishQuickPlaybackSpeedDragSettle(true)
})

/** @type {import('vue').ComputedRef<boolean>} */
const enableScreenshot = computed(() => store.getters.getEnableScreenshot)

const SCREENSHOT_FORMAT_NAMES = ['PNG', 'JPEG', 'WebP', 'JPEG XL']
const SCREENSHOT_FORMAT_VALUES = ['png', 'jpeg', 'webp', 'jxl']
const SCREENSHOT_FORMAT_GROUPS = ['legacy', 'legacy', 'modern', 'modern']

/** @type {import('vue').ComputedRef<'png' | 'jpeg' | 'webp' | 'jxl'>} */
const screenshotFormat = computed(() => store.getters.getScreenshotFormat)

/**
 * @param {'png' | 'jpeg' | 'webp' | 'jxl'} format
 */
async function handleUpdateScreenshotFormat(format) {
  await store.dispatch('updateScreenshotFormat', format)
  getScreenshotFilenameExample(screenshotFilenamePattern.value)
}

const screenshotModeNames = computed(() => [
  t('Settings.Player Settings.Screenshot.Modes.Ask Path'),
  ...process.env.IS_NATIVE ? [t('Settings.Player Settings.Screenshot.Modes.Save To Folder')] : [],
  t('Settings.Player Settings.Screenshot.Modes.Clipboard'),
])
const SCREENSHOT_MODE_ICONS = {
  prompt_folder: ['fas', 'folder-open'],
  default_folder: ['fas', 'floppy-disk'],
  clipboard: ['fas', 'paste'],
}
const screenshotModeValues = computed(() => [
  'prompt_folder',
  ...process.env.IS_NATIVE ? ['default_folder'] : [],
  'clipboard'
])

/** @type {import('vue').ComputedRef<'prompt_folder' | 'default_folder' | 'clipboard'>} */
const screenshotMode = computed(() => store.getters.getScreenshotMode)

/**
 * @param {'prompt_folder' | 'default_folder' | 'clipboard'} mode
 */
async function handleUpdateScreenshotMode(mode) {
  await store.dispatch('updateScreenshotMode', mode)
}

const screenshotQuality = useSetting('screenshotQuality')

/** @type {import('vue').ComputedRef<string>} */
const screenshotFolder = computed(() => store.getters.getScreenshotFolderPath)

async function chooseScreenshotFolder() {
  try {
    await folders.choose('screenshotFolderPath')
  } catch (error) {
    showToast({ message: t('Screenshot Error', { error }), icon: ['fas', 'circle-exclamation'] })
  }
}

/** @type {import('vue').ComputedRef<string>} */
const screenshotFilenamePattern = computed(() => store.getters.getScreenshotFilenamePattern)
const enableTimestampNotes = computed(() => store.getters.getEnableTimestampNotes)

const SCREENSHOT_DEFAULT_PATTERN = '%Y%M%D-%H%N%S'

/**
 * @param {string} input
 */
async function handleScreenshotFilenamePatternChanged(input) {
  const pattern = input.trim()

  if (!await getScreenshotFilenameExample(pattern)) {
    return
  }

  store.dispatch('updateScreenshotFilenamePattern', pattern || SCREENSHOT_DEFAULT_PATTERN)
}

const screenshotFilenameExample = ref('')

// Also covers store-side changes, such as a reset or a synced pattern.
watch(screenshotFilenamePattern, (pattern) => {
  getScreenshotFilenameExample(pattern)
}, { immediate: true })

/**
 * @param {string} pattern
 */
async function getScreenshotFilenameExample(pattern) {
  try {
    const filename = await store.dispatch('parseScreenshotCustomFileName', {
      pattern: pattern || SCREENSHOT_DEFAULT_PATTERN,
      date: new Date(),
      playerTime: 123.456,
      videoId: 'dQw4w9WgXcQ'
    })

    screenshotFilenameExample.value = `${filename}.${screenshotFormat.value}`
    return true
  } catch (err) {
    screenshotFilenameExample.value = `❗ ${err.message}`
    return false
  }
}
</script>

<style scoped src="./PlayerSettings.css" />
