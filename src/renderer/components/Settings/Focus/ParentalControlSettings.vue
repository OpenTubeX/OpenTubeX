<template>
  <FtSettingsSection
    :title="$t('Settings.Parental Control Settings.Parental Control Settings')"
    hide-title
  >
    <div class="settingsRows">
      <FtSettingSwitchRow
        setting="hideUnsubscribeButton"
        :title="$t('Settings.Parental Control Settings.Hide Unsubscribe Button')"
        :icon="['fas', 'user-minus']"
      />
      <FtSettingSwitchRow
        setting="showFamilyFriendlyOnly"
        :title="$t('Settings.Parental Control Settings.Show Family Friendly Only')"
        :icon="['fas', 'shield-halved']"
      />
      <FtSettingSwitchRow
        setting="hideSearchBar"
        :title="$t('Settings.Parental Control Settings.Hide Search Bar')"
        :icon="['fas', 'magnifying-glass']"
      />
      <FtSettingSwitchRow
        setting="disableChannelLinks"
        :title="$t('Settings.Parental Control Settings.Disable Channel Links')"
        :icon="['fas', 'link-slash']"
      />
      <FtSettingSwitchRow
        setting="hideUploader"
        :title="$t('Settings.Parental Control Settings.Hide Uploader on Watch page')"
        :icon="['fas', 'circle-user']"
      />
    </div>
  </FtSettingsSection>
</template>

<script setup>

import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'

</script>
