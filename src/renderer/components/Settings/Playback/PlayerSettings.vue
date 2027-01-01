<template>
  <template v-if="tab === 'playback'">
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Video and Audio')"
      :icon="['fas', 'play']"
    >
      <div class="settingsRows">
        <DataSaverSettings />
        <FtSettingSelectRow
          setting="defaultQuality"
          :title="t('Settings.Player Settings.Default Quality.Default Quality')"
          :icon="['fas', 'video']"
          :value="defaultQuality"
          :select-names="qualityNames"
          :select-values="qualityValues"
        />
        <FtSettingSelectRow
          v-if="IS_CAPACITOR && !IS_IOS"
          setting="meteredNetworkQualityLimit"
          :title="t('Settings.Player Settings.Quality Limit on Metered Networks.Quality Limit on Metered Networks')"
          :description="t('Settings.Player Settings.Quality Limit on Metered Networks.Description')"
          :tooltip="t('Settings.Player Settings.Quality Limit on Metered Networks.Tooltip')"
          :icon="['fas', 'signal']"
          :select-names="networkQualityLimitNames"
          :select-values="NETWORK_QUALITY_LIMIT_VALUES"
        />
        <FtSettingSelectRow
          v-if="IS_CAPACITOR && !IS_IOS"
          setting="roamingQualityLimit"
          :title="t('Settings.Player Settings.Quality Limit While Roaming.Quality Limit While Roaming')"
          :description="t('Settings.Player Settings.Quality Limit While Roaming.Description')"
          :tooltip="t('Settings.Player Settings.Quality Limit While Roaming.Tooltip')"
          :icon="['fas', 'globe']"
          :select-names="networkQualityLimitNames"
          :select-values="NETWORK_QUALITY_LIMIT_VALUES"
        />
        <FtSettingSelectRow
          setting="defaultVideoFormat"
          :title="t('Settings.Player Settings.Default Media Format.Default Media Format')"
          :tooltip="t('Tooltips.Player Settings.Default Media Format')"
          :icon="['fas', 'file-video']"
          :option-icons="getOptionIcons(FORMAT_VALUES, MEDIA_FORMAT_ICONS)"
        />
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
          <FtSettingSliderRow
            setting="ambientModeStrength"
            :title="t('Settings.Player Settings.Ambient Mode Strength')"
            :icon="['fas', 'sliders']"
            :min-value="0"
            :max-value="100"
            :step="5"
            value-extension="%"
          />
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
          <BatteryExemptionRow v-if="!IS_IOS && !store.getters.getTelevisionDevice" />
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
          v-if="IS_CAPACITOR && !IS_IOS && !ignoreHeadphoneControls"
          setting="seekWithHeadphoneControls"
          :title="t('Settings.Player Settings.Seek With Headphone Controls')"
          :tooltip="t('Tooltips.Player Settings.Seek With Headphone Controls')"
          :icon="['fas', 'forward-fast']"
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
          <FtSettingSliderRow
            setting="videoVolumeInterval"
            :title="t('Settings.Player Settings.Video Volume Interval')"
            :tooltip="t('Tooltips.Player Settings.Video Volume Interval')"
            :icon="['fas', 'list-ol']"
            :min-value="1"
            :max-value="25"
            :step="1"
            value-extension="%"
          />
        </template>
        <FtSettingSwitchRow
          v-if="!IS_IOS"
          setting="normalizeLoudness"
          :title="t('Settings.Player Settings.Normalize Loudness')"
          :tooltip="t('Tooltips.Player Settings.Normalize Loudness')"
          :icon="['fas', 'bars-progress']"
        />
        <FtSettingSwitchRow
          setting="preferStableVolume"
          :title="t('Settings.Player Settings.Prefer Stable Volume')"
          :tooltip="t('Tooltips.Player Settings.Prefer Stable Volume')"
          :icon="['fas', 'sliders']"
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
        <FtSettingSliderRow
          setting="defaultSkipInterval"
          :title="t('Settings.Player Settings.Fast-Forward Interval')"
          :icon="['fas', 'forward-10']"
          :min-value="1"
          :max-value="70"
          :step="1"
          value-extension="s"
        />
        <FtSettingSliderRow
          setting="defaultRewindInterval"
          :title="t('Settings.Player Settings.Rewind Interval')"
          :icon="['fas', 'rewind-10']"
          :min-value="1"
          :max-value="70"
          :step="1"
          value-extension="s"
        />
        <FtSettingSwitchRow
          setting="seekIntervalMultiplyByPlaybackRate"
          :title="t('Settings.Player Settings.Multiply Seek Interval by Playback Rate')"
          :tooltip="t('Tooltips.Player Settings.Multiply Seek Interval by Playback Rate')"
          :icon="['fas', 'forward-fast']"
        />
        <FtSettingSliderRow
          setting="rewindOnResume"
          :title="t('Settings.Player Settings.Rewind on Resume')"
          :description="t('Tooltips.Player Settings.Rewind on Resume')"
          :icon="['fas', 'replay']"
          :min-value="0"
          :max-value="30"
          :step="1"
          value-extension="s"
        />
        <FtSettingSliderRow
          v-if="store.getters.getRewindOnResume !== 0"
          setting="rewindOnResumeMinimumPause"
          :title="t('Settings.Player Settings.Minimum Pause Before Rewinding')"
          :description="t('Tooltips.Player Settings.Minimum Pause Before Rewinding')"
          :icon="['fas', 'clock']"
          :min-value="0"
          :max-value="60"
          :step="1"
          value-extension="s"
        />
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
        <FtSettingSliderRow
          setting="defaultInterval"
          :title="t('Settings.Player Settings.Next Video Interval')"
          :icon="['fas', 'clock']"
          :min-value="0"
          :max-value="60"
          :step="1"
          value-extension="s"
        />
        <FtSettingSliderRow
          setting="defaultAutoplayInterruptionIntervalHours"
          :title="t('Settings.Player Settings.Autoplay Interruption Timer')"
          :icon="['fas', 'stop']"
          :min-value="1"
          :max-value="12"
          :step="1"
          value-extension="h"
        />
      </div>
    </FtSettingsSection>
    <FtSettingsSection
      :title="t('Settings.Player Settings.Sections.Playback Speed')"
      :icon="['fas', 'gauge']"
    >
      <div class="settingsRows">
        <FtSettingSliderRow
          setting="defaultPlayback"
          :title="t('Settings.Player Settings.Default Playback Rate')"
          :icon="['fas', 'gauge']"
          :min-value="PLAYBACK_RATE_SLIDER_MIN"
          :max-value="maxVideoPlaybackRate"
          :step="PLAYBACK_RATE_SLIDER_STEP"
          value-extension="x"
        />
        <FtSettingSwitchRow
          setting="rememberPlaybackSpeed"
          :title="t('Settings.Player Settings.Remember Playback Speed')"
          :description="savesChannelSpeeds
            ? t('Settings.Turn Off Elsewhere', {
              setting: t('Settings.Channel Settings.Auto Save Playback Speed'),
              location: t('Settings.Channel Settings.Channel Settings')
            })
            : t('Settings.Player Settings.Remember Playback Speed Description')"
          :tooltip="t('Tooltips.Player Settings.Remember Playback Speed')"
          :icon="['fas', 'clock-rotate-left']"
          :disabled="savesChannelSpeeds"
        />
        <FtSettingSliderRow
          setting="maxVideoPlaybackRate"
          :title="t('Settings.Player Settings.Max Video Playback Rate')"
          :icon="['fas', 'gauge-high']"
          :min-value="2"
          :max-value="10"
          :step="0.5"
          value-extension="x"
        />
        <FtSettingSelectRow
          setting="videoPlaybackRateInterval"
          :title="t('Settings.Player Settings.Video Playback Rate Interval')"
          :icon="['fas', 'list-ol']"
          :select-names="PLAYBACK_RATE_INTERVAL_NAMES"
          :select-values="PLAYBACK_RATE_INTERVAL_VALUES"
        />
        <FtSettingSelectRow
          setting="holdPlaybackRateMultiplier"
          :title="t('Settings.Player Settings.Hold to Speed Up.Hold to Speed Up')"
          :description="t('Tooltips.Player Settings.Hold to Speed Up')"
          :icon="['fas', 'forward-fast']"
          :value="holdPlaybackRateMultiplier"
          :select-names="holdPlaybackRateMultiplierNames"
          :select-values="HOLD_PLAYBACK_RATE_MULTIPLIERS"
        />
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
            @pointerdown.capture="startQuickPlaybackSpeedDrag"
          >
            <div
              v-for="(option, index) in quickPlaybackSpeedBarEntries"
              :key="option.id"
              class="quickPlaybackSpeedEntry"
              :data-quick-playback-speed-id="option.id"
            >
              <span
                class="quickPlaybackSpeedDragHandle"
                aria-hidden="true"
                :title="t('Settings.Player Settings.Reorder Playback Speed')"
              >
                <FtIcon :icon="['fas', 'bars']" />
              </span>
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
                    :placeholder="getQuickPlaybackRateLabel(option.speed, '', t)"
                    :value="option.name"
                    :show-action-button="false"
                    @input="editQuickPlaybackSpeed(option.id, { name: $event })"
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
                @change="editQuickPlaybackSpeed(option.id, { speed: $event })"
              />
              <div class="quickPlaybackSpeedActions">
                <FtIconButton
                  class="quickPlaybackSpeedIconButton"
                  :title="t('Home Page.Move section up', { section: getQuickPlaybackSpeedDisplayName(option) })"
                  :disabled="index === 0"
                  :icon="['fas', 'arrow-up']"
                  theme="base-no-default"
                  @click="moveQuickPlaybackSpeed(option.id, -1)"
                />
                <FtIconButton
                  class="quickPlaybackSpeedIconButton"
                  :title="t('Home Page.Move section down', { section: getQuickPlaybackSpeedDisplayName(option) })"
                  :disabled="index === quickPlaybackSpeedBarEntries.length - 1"
                  :icon="['fas', 'arrow-down']"
                  theme="base-no-default"
                  @click="moveQuickPlaybackSpeed(option.id, 1)"
                />
                <FtIconButton
                  class="quickPlaybackSpeedIconButton delete"
                  :disabled="quickPlaybackSpeedBarEntries.length <= 1"
                  :title="t('Delete')"
                  :icon="['fas', 'trash']"
                  theme="base-no-default"
                  @click="saveQuickPlaybackSpeedBarEntries(quickPlaybackSpeedBarEntries.filter(({ id }) => id !== option.id))"
                />
              </div>
            </div>
          </div>
        </div>
        <p
          class="quickPlaybackSpeedReorderStatus"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {{ quickPlaybackSpeedReorderStatus }}
        </p>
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
          :icon="['fas', 'volume-boost']"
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
        <FtSettingSwitchRow
          setting="displayCenterSkipButtons"
          :title="t('Settings.Player Settings.Player Controls.Center Skip Buttons')"
          :description="centerButtonsHidden
            ? t('Settings.Turn On Above', { setting: t('Settings.Player Settings.Player Controls.Center Play Button') })
            : t('Settings.Player Settings.Player Controls.Center Skip Buttons Description')"
          :icon="['fas', 'backward-step']"
          :disabled="centerButtonsHidden"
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
          :tooltip="scrollPlaybackRateTooltip"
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
          <FtSettingSelectRow
            setting="mobileLeftSwipeAction"
            :title="t('Settings.Player Settings.Swipe Gestures.Left')"
            :description="t('Settings.Player Settings.Swipe Gestures.Hint')"
            :icon="MOBILE_SWIPE_ACTION_ICONS[store.getters.getMobileLeftSwipeAction]"
            :option-icons="getOptionIcons(MOBILE_SWIPE_ACTION_VALUES, MOBILE_SWIPE_ACTION_ICONS)"
          />
          <FtSettingSelectRow
            setting="mobileRightSwipeAction"
            :title="t('Settings.Player Settings.Swipe Gestures.Right')"
            :description="t('Settings.Player Settings.Swipe Gestures.Hint')"
            :icon="MOBILE_SWIPE_ACTION_ICONS[store.getters.getMobileRightSwipeAction]"
            :option-icons="getOptionIcons(MOBILE_SWIPE_ACTION_VALUES, MOBILE_SWIPE_ACTION_ICONS)"
          />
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
        <FtSettingSelectRow
          setting="defaultViewingMode"
          :title="t('Settings.Player Settings.Default Viewing Mode.Default Viewing Mode')"
          :tooltip="t('Settings.Player Settings.Default Viewing Mode.Tooltip')"
          :icon="['fas', 'expand']"
          :value="defaultViewingMode"
          :select-names="viewingModes.map(({ name }) => name)"
          :select-values="viewingModes.map(({ value }) => value)"
          :option-icons="viewingModes.map(({ icon }) => icon)"
        />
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
        <FtSettingSelectRow
          v-if="IS_CAPACITOR && !IS_IOS"
          setting="pictureInPictureButtons"
          :title="t('Settings.Player Settings.Picture in Picture Buttons.Picture in Picture Buttons')"
          :description="t('Tooltips.Player Settings.Picture in Picture Buttons')"
          :icon="['fas', 'forward-step']"
        />
        <FtSettingSwitchRow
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
          <FtSettingSelectRow
            setting="fullscreenLandscapeRotation"
            :title="t('Settings.Player Settings.Rotate Wide Videos to Landscape in Fullscreen')"
            :description="t('Tooltips.Player Settings.Rotate Wide Videos to Landscape in Fullscreen')"
            :icon="['fas', 'rotate-right']"
          />
          <FtSettingSwitchRow
            v-if="!IS_IOS"
            setting="keepStatusBarHiddenInFullscreen"
            :title="t('Settings.Player Settings.Keep Status Bar Hidden in Fullscreen')"
            :description="t('Tooltips.Player Settings.Keep Status Bar Hidden in Fullscreen')"
            :icon="['fas', 'eye-slash']"
          />
        </template>
        <FtSettingSliderRow
          setting="playingInterfaceHideDelay"
          :title="t('Settings.Distraction Free Settings.Playing Interface Hide Delay')"
          :icon="['fas', 'eye-slash']"
          :min-value="0.5"
          :max-value="10"
          :step="0.5"
          value-extension="s"
        />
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
          <FtSettingSelectRow
            setting="screenshotMode"
            :title="t('Settings.Player Settings.Screenshot.Mode')"
            :icon="['fas', 'file-export']"
            :select-names="screenshotModeNames"
            :select-values="screenshotModeValues"
            :option-icons="getOptionIcons(screenshotModeValues, SCREENSHOT_MODE_ICONS)"
          />
          <template v-if="screenshotMode !== 'clipboard'">
            <FtSettingSelectRow
              setting="screenshotFormat"
              :title="t('Settings.Player Settings.Screenshot.Format Label')"
              :icon="['fas', 'file-image']"
              :select-names="SCREENSHOT_FORMAT_NAMES"
              :select-values="SCREENSHOT_FORMAT_VALUES"
              :option-groups="SCREENSHOT_FORMAT_GROUPS"
              :option-group-labels="{
                legacy: t('Settings.Player Settings.Screenshot.Legacy Formats'),
                modern: t('Settings.Player Settings.Screenshot.Modern Formats')
              }"
            />
            <FtSettingSliderRow
              setting="screenshotQuality"
              :title="t('Settings.Player Settings.Screenshot.Quality Label')"
              :icon="['fas', 'images']"
              :min-value="0"
              :max-value="100"
              :step="1"
              value-extension="%"
              :disabled="screenshotFormat === 'png'"
            />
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
          :placeholder="DEFAULT_SETTINGS.screenshotFilenamePattern"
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
import { savesChannelPreferenceAutomatically } from '../../../helpers/channel-preferences'
import { folders } from '../../../platform/folders'
import { FtIcon } from '@opentubex/icons'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingSelectRow from '../../FtSettingSelectRow/FtSettingSelectRow.vue'
import FtSettingSliderRow from '../../FtSettingSliderRow/FtSettingSliderRow.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import BatteryExemptionRow from './BatteryExemptionRow.vue'
import DataSaverSettings from './DataSaverSettings.vue'
import PlayerInterfaceSettings from './PlayerInterfaceSettings.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtButton from '../../FtButton/FtButton.vue'
import FtSyncedSettingIndicator from '../../FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'
import InterfaceCustomizer from '../Appearance/InterfaceCustomizer/InterfaceCustomizer.vue'

import store from '../../../store/index'
import { saveMoveStep, useGridReorder } from '../../../composables/useGridReorder'
import { RESOLUTION_VALUES, useQualityOptions } from '../../../composables/useQualityOptions'
import { useSetting } from '../../../composables/useSetting'
import { useScrollClamp } from '../../../composables/useScrollClamp'
import { DEFAULT_SETTINGS } from '../../../store/modules/settings'
import { getLocalizedShortcut, showToast } from '../../../helpers/utils'
import { getOptionIcons, MEDIA_FORMAT_ICONS } from '../../../helpers/settingOptionIcons'
import { DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS } from '../../../../constants'
import { moveItemByVisibleOffset } from '../../../../orderedItems'
import {
  getHoldPlaybackRateMultiplierNames,
  HOLD_PLAYBACK_RATE_MULTIPLIERS,
  normalizeHoldPlaybackRateMultiplier,
} from '../../../helpers/holdPlaybackRate.js'
import { supportsAutoPictureInPictureMinimize } from '../../../helpers/platform'
import { getQuickPlaybackRateLabel, parseQuickPlaybackSpeedOptions } from '../../../helpers/player/quickPlaybackRateLabel'
import { PLAYBACK_RATE_SLIDER_MIN, PLAYBACK_RATE_SLIDER_STEP } from '../../../helpers/player/playbackRates'
import { remembersPlaybackSpeed } from '../../../helpers/player/rememberedPlaybackSpeed'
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

const MOBILE_SWIPE_ACTION_VALUES = ['disabled', 'brightness', 'volume', 'speed']
const MOBILE_SWIPE_ACTION_ICONS = {
  disabled: ['fas', 'xmark'],
  brightness: ['fas', 'sun'],
  volume: ['fas', 'volume-high'],
  speed: ['fas', 'gauge-high'],
}

/** @type {import('vue').ComputedRef<boolean>} */
// The mobile player has no volume to scroll.
const videoVolumeMouseScroll = computed(() => !usesMobilePlayer && store.getters.getVideoVolumeMouseScroll)

/** @type {import('vue').ComputedRef<boolean>} */
const rememberVolume = computed(() => store.getters.getRememberVolume)

const savesChannelSpeeds = computed(() => savesChannelPreferenceAutomatically(store, 'playbackSpeed'))

const scrollPlaybackRateTooltip = computed(() => {
  const tooltip = t('Tooltips.Player Settings.Scroll Playback Rate Over Video Player', { modifier: getLocalizedShortcut('ctrl') })
  if (!remembersPlaybackSpeed(store)) return tooltip
  return `${tooltip} ${t('Tooltips.Player Settings.Scroll Playback Rate While Remembering Speed', { setting: t('Settings.Player Settings.Remember Playback Speed') })}`
})

// The mobile player always shows its center buttons.
const centerButtonsHidden = computed(() => !usesMobilePlayer && !store.getters.getDisplayVideoPlayButton)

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

const ignoreHeadphoneControls = computed(() => store.getters.getIgnoreHeadphoneControls)

/** @type {import('vue').ComputedRef<string>} */
const externalPlayer = computed(() => store.getters.getExternalPlayer)

// Android starts these in its rotation fullscreen, which needs no user gesture.
const fullscreenViewingModesSupported = process.env.IS_ELECTRON || process.env.IS_ANDROID

const viewingModes = computed(() => [
  { value: 'default', name: t('Settings.General Settings.Thumbnail Preference.Default'), icon: ['fas', 'circle-play'] },
  { value: 'theatre', name: t('Settings.Player Settings.Default Viewing Mode.Theater'), icon: ['fas', 'theatre-mode'] },
  ...usesMobilePlayer
    ? []
    : [
        { value: 'fullwindow', name: t('Video.Player.Full Window'), icon: ['fas', 'full-window'] },
        { value: 'fullwindow_always_on', name: t('Settings.Player Settings.Default Viewing Mode.Full Window (Always On)'), icon: ['fas', 'full-window'] },
      ],
  ...fullscreenViewingModesSupported
    ? [
        { value: 'fullscreen', name: t('Settings.Player Settings.Default Viewing Mode.Full Screen'), icon: ['fas', 'fullscreen'] },
        { value: 'fullscreen_always_on', name: t('Settings.Player Settings.Default Viewing Mode.Full Screen (Always On)'), icon: ['fas', 'fullscreen'] },
      ]
    : [],
  ...process.env.IS_ELECTRON
    ? [{ value: 'pip', name: t('Settings.Player Settings.Default Viewing Mode.Picture in Picture'), icon: ['fas', 'picture-in-picture'] }]
    : [],
  ...process.env.IS_ELECTRON && externalPlayer.value !== ''
    ? [{
        value: 'external_player',
        name: t('Settings.Player Settings.Default Viewing Mode.External Player', { externalPlayerName: externalPlayer.value }),
        icon: ['fas', 'external-player']
      }]
    : [],
])

// Synced settings can hold a mode that this device doesn't offer.
const defaultViewingMode = computed(() => viewingModes.value
  .find(({ value }) => value === store.getters.getDefaultViewingMode)?.value ?? 'default')

// The web app has no tabs of its own, and switching browser tabs hides it as minimizing does.
const AUTO_PIP_TRIGGER_VALUES = USING_ELECTRON ? ['tab', 'minimize', 'blur'] : ['minimize', 'blur']

const autoPictureInPictureTriggerLabels = computed(() => [
  ...(USING_ELECTRON ? [t('Settings.Player Settings.Auto Picture in Picture.On Tab Change')] : []),
  USING_ELECTRON
    ? t('Settings.Player Settings.Auto Picture in Picture.On Window Minimize')
    : t('Settings.Player Settings.Auto Picture in Picture.On Browser Tab Change'),
  t('Settings.Player Settings.Auto Picture in Picture.On Window Hide')
])

// Videos that keep playing in the mini player do not enter Picture-in-Picture on tab changes.
const autoPictureInPictureDisabledTriggers = computed(() => [
  ...(!USING_ELECTRON || store.getters.getKeepPlayingOnNavigation ? ['tab'] : []),
  ...(supportsAutoPictureInPictureMinimize.value ? [] : ['minimize'])
])

// Why some triggers can't be chosen or may not work
const autoPictureInPictureTooltip = computed(() => [
  ...(USING_ELECTRON ? [] : [t('Settings.Player Settings.Auto Picture in Picture.Browser Restrictions')]),
  ...(USING_ELECTRON && autoPictureInPictureDisabledTriggers.value.includes('tab')
    ? [t('Settings.Player Settings.Auto Picture in Picture.On Tab Change Mini Player')]
    : []),
  ...(supportsAutoPictureInPictureMinimize.value
    ? []
    : [t('Settings.Player Settings.Auto Picture in Picture.Wayland Minimize Unsupported')])
].join('\n'))

/** @type {import('vue').WritableComputedRef<string[]>} */
const autoPictureInPictureTriggers = useSetting('autoPictureInPictureTriggers')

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

const { resolutionNames, qualityNames, qualityValues, defaultQuality } = useQualityOptions()

const NETWORK_QUALITY_LIMIT_VALUES = ['none', ...RESOLUTION_VALUES]

const networkQualityLimitNames = computed(() => [
  t('Settings.Player Settings.Quality Limit on Metered Networks.No Limit'),
  ...resolutionNames.value
])

const PLAYBACK_RATE_INTERVAL_VALUES = [0.1, 0.25, 0.5, 1]
const PLAYBACK_RATE_INTERVAL_NAMES = PLAYBACK_RATE_INTERVAL_VALUES.map(String)
const videoPlaybackRateInterval = useSetting('videoPlaybackRateInterval')

const ambientMode = useSetting('ambientMode')

/** @type {import('vue').ComputedRef<number>} */
const defaultVolume = computed(() => Math.round(store.getters.getDefaultVolume * 100))

/**
 * @param {number} value
 */
function updateDefaultVolume(value) {
  store.dispatch('updateDefaultVolume', value / 100)
}

const maxVideoPlaybackRate = useSetting('maxVideoPlaybackRate')

/** @type {import('vue').ComputedRef<boolean>} */
const useQuickPlaybackSpeedBar = computed(() => store.getters.getUseQuickPlaybackSpeedBar)

/** @type {import('vue').Ref<boolean>} */
const showQuickPlaybackSpeedBarManager = ref(false)

// Deleting, resetting, or a taller viewport can shorten the list below the scroll offset
useScrollClamp(useTemplateRef('quickPlaybackSpeedScrollRef'), useTemplateRef('quickPlaybackSpeedListRef'))

/** @type {import('vue').Ref<string | null>} */
const editingQuickPlaybackSpeedNameId = ref(null)

/** @type {import('vue').ComputedRef<Array<{id: string, speed: number, name: string}>>} */
const quickPlaybackSpeedBarEntries = computed(() => (
  parseQuickPlaybackSpeedOptions(store.getters.getQuickPlaybackSpeedBarOptions)
    .map(option => ({ ...option, id: option.id || createQuickPlaybackSpeedOptionId() }))
))

/** @type {import('vue').ComputedRef<boolean>} */
const hasModifiedQuickPlaybackSpeedBarOptions = computed(() => {
  return quickPlaybackSpeedBarEntries.value.length !== DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS.length ||
    quickPlaybackSpeedBarEntries.value.some((option, index) => {
      const defaultOption = DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS[index]
      return option.speed !== defaultOption.speed || option.name.trim() !== defaultOption.name
    })
})

/**
 * @param {Array<{id: string, speed: number | string, name: string}>} entries
 */
function saveQuickPlaybackSpeedBarEntries(entries) {
  return store.dispatch('updateQuickPlaybackSpeedBarOptions', JSON.stringify(entries.map(({ id, speed, name }) => ({
    id,
    speed: normalizeQuickPlaybackSpeed(speed),
    name: name.trim(),
  }))))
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
  return getQuickPlaybackRateLabel(option.speed, option.name, t)
}

function addQuickPlaybackSpeed() {
  saveQuickPlaybackSpeedBarEntries([...quickPlaybackSpeedBarEntries.value, {
    id: createQuickPlaybackSpeedOptionId(),
    speed: quickPlaybackSpeedBarEntries.value.at(-1).speed + videoPlaybackRateInterval.value,
    name: '',
  }])
}

function resetQuickPlaybackSpeedBarOptions() {
  store.dispatch('updateQuickPlaybackSpeedBarOptions', DEFAULT_SETTINGS.quickPlaybackSpeedBarOptions)
  editingQuickPlaybackSpeedNameId.value = null
}

/**
 * @param {string} id
 * @param {{ speed?: string, name?: string }} changes
 */
function editQuickPlaybackSpeed(id, changes) {
  saveQuickPlaybackSpeedBarEntries(quickPlaybackSpeedBarEntries.value
    .map(option => option.id === id ? { ...option, ...changes } : option))
}

/**
 * @param {string} id
 */
function resetQuickPlaybackSpeedName(id) {
  editQuickPlaybackSpeed(id, { name: '' })
  editingQuickPlaybackSpeedNameId.value = null
}

const quickPlaybackSpeedIds = computed(() => quickPlaybackSpeedBarEntries.value.map(({ id }) => id))
const quickPlaybackSpeedReorderStatus = ref('')

/**
 * @param {string[]} ids
 * @returns {Promise<boolean>}
 */
function saveQuickPlaybackSpeedOrder(ids) {
  return saveQuickPlaybackSpeedBarEntries(quickPlaybackSpeedBarEntries.value
    .toSorted((left, right) => ids.indexOf(left.id) - ids.indexOf(right.id)))
}

/**
 * @param {string} id
 * @param {number} offset
 */
async function moveQuickPlaybackSpeed(id, offset) {
  const ids = quickPlaybackSpeedIds.value
  const reordered = moveItemByVisibleOffset(ids, ids, id, offset)
  if (reordered === ids) return

  if (!await saveMoveStep(() => saveQuickPlaybackSpeedOrder(reordered))) return
  const option = quickPlaybackSpeedBarEntries.value.find(option => option.id === id)
  // Deleted while its move was saved
  if (!option) return

  quickPlaybackSpeedReorderStatus.value = t('Home Page.Section moved', {
    section: getQuickPlaybackSpeedDisplayName(option),
    position: reordered.indexOf(id) + 1,
    total: reordered.length,
  })
}

const { onPointerDown: startQuickPlaybackSpeedDrag } = useGridReorder({
  itemSelector: '.quickPlaybackSpeedEntry',
  handleSelector: '.quickPlaybackSpeedDragHandle',
  getId: row => row.dataset.quickPlaybackSpeedId,
  commit: (id, _order, offset) => moveQuickPlaybackSpeed(id, offset),
})

/** @type {import('vue').ComputedRef<boolean>} */
const enableScreenshot = computed(() => store.getters.getEnableScreenshot)

const SCREENSHOT_FORMAT_NAMES = ['PNG', 'JPEG', 'WebP', 'JPEG XL']
const SCREENSHOT_FORMAT_VALUES = ['png', 'jpeg', 'webp', 'jxl']
const SCREENSHOT_FORMAT_GROUPS = ['legacy', 'legacy', 'modern', 'modern']

/** @type {import('vue').WritableComputedRef<'png' | 'jpeg' | 'webp' | 'jxl'>} */
const screenshotFormat = useSetting('screenshotFormat')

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

/** @type {import('vue').WritableComputedRef<'prompt_folder' | 'default_folder' | 'clipboard'>} */
const screenshotMode = useSetting('screenshotMode')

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

/**
 * @param {string} input
 */
async function handleScreenshotFilenamePatternChanged(input) {
  const pattern = input.trim()

  if (!await getScreenshotFilenameExample(pattern)) {
    return
  }

  store.dispatch('updateScreenshotFilenamePattern', pattern || DEFAULT_SETTINGS.screenshotFilenamePattern)
}

const screenshotFilenameExample = ref('')

// Also covers store-side changes, such as a reset or a synced pattern.
watch([screenshotFilenamePattern, screenshotFormat], ([pattern]) => {
  getScreenshotFilenameExample(pattern)
}, { immediate: true })

/**
 * @param {string} pattern
 */
async function getScreenshotFilenameExample(pattern) {
  try {
    const filename = await store.dispatch('parseScreenshotCustomFileName', {
      pattern: pattern || DEFAULT_SETTINGS.screenshotFilenamePattern,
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
