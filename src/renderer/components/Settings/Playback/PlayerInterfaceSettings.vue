<template>
  <h4 class="groupTitle">
    {{ t('Settings.Distraction Free Settings.Sections.Visible While Paused') }}
  </h4>
  <div class="settingsRows">
    <FtSettingsRow
      :title="t('Settings.Distraction Free Settings.Show Player Controls')"
      :icon="['fas', 'control-bar']"
    >
      <FtToggleSwitch
        :label="t('Settings.Distraction Free Settings.Show Player Controls')"
        hide-label
        :default-value="showPlayerControlsWhenPaused"
        setting-key="showPlayerControlsWhenPaused"
        @change="store.dispatch('updateShowPlayerControlsWhenPaused', $event)"
      />
    </FtSettingsRow>
    <FtSettingsRow
      :title="t('Settings.Distraction Free Settings.Show Video Title')"
      :description="hideFullscreenVideoTitle
        ? t('Settings.Turn Off Elsewhere', {
          setting: t('Settings.Distraction Free Settings.Hide Full Screen Video Title'),
          location: t('Settings.Categories.Focus')
        })
        : ''"
      :icon="['fas', 'font']"
    >
      <FtToggleSwitch
        :label="t('Settings.Distraction Free Settings.Show Video Title')"
        hide-label
        :disabled="hideFullscreenVideoTitle"
        :default-value="showVideoTitleWhenPaused && !hideFullscreenVideoTitle"
        setting-key="showVideoTitleWhenPaused"
        @change="store.dispatch('updateShowVideoTitleWhenPaused', $event)"
      />
    </FtSettingsRow>
    <FtSettingsRow
      :title="t('Settings.Distraction Free Settings.Show Bottom Right Actions Dock')"
      :icon="['fas', 'bookmark']"
    >
      <FtToggleSwitch
        :label="t('Settings.Distraction Free Settings.Show Bottom Right Actions Dock')"
        hide-label
        :default-value="showFullscreenActionsWhenPaused"
        setting-key="showFullscreenActionsWhenPaused"
        @change="store.dispatch('updateShowFullscreenActionsWhenPaused', $event)"
      />
    </FtSettingsRow>
    <FtSettingsRow
      v-if="!pausedInterfaceVisibilityUnchanged"
      :title="t('Settings.Distraction Free Settings.Paused Interface Hide Delay')"
      :icon="['fas', 'eye-slash']"
    >
      <FtSlider
        hide-label
        :label="t('Settings.Distraction Free Settings.Paused Interface Hide Delay')"
        :default-value="store.getters.getPausedInterfaceHideDelay"
        setting-key="pausedInterfaceHideDelay"
        :min-value="0.5"
        :max-value="10"
        :step="0.5"
        value-extension="s"
        @change="store.dispatch('updatePausedInterfaceHideDelay', $event)"
      />
    </FtSettingsRow>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../../store/index'

const { t } = useI18n()

const showPlayerControlsWhenPaused = computed(() => store.getters.getShowPlayerControlsWhenPaused)
const showVideoTitleWhenPaused = computed(() => store.getters.getShowVideoTitleWhenPaused)
const hideFullscreenVideoTitle = computed(() => store.getters.getHideFullscreenVideoTitle)
const showFullscreenActionsWhenPaused = computed(() => store.getters.getShowFullscreenActionsWhenPaused)

// The paused delay only applies once pausing hides some of the interface.
const pausedInterfaceVisibilityUnchanged = computed(() => {
  return showPlayerControlsWhenPaused.value &&
    (showVideoTitleWhenPaused.value || hideFullscreenVideoTitle.value) &&
    showFullscreenActionsWhenPaused.value
})
</script>
