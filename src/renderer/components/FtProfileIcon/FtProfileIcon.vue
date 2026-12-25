<template>
  <span
    class="profileIcon"
    :style="{ background: profile.bgColor, color: textColor }"
  >
    <FtRetryImage
      v-if="imageSource"
      :fallback-icon="['fas', 'circle-user']"
      class="profileIconImage"
      :src="imageSource"
      alt=""
    />
    <span
      v-else-if="!builtinIcon"
      class="profileIconText"
      dir="auto"
    >
      {{ iconText }}
    </span>
    <FtIcon
      v-else
      :icon="['fas', builtinIcon]"
    />
  </span>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'
import FtRetryImage from '../FtRetryImage.vue'

import { getProfileTextColor } from '../../helpers/colors'
import { getCustomIconImageSource } from '../../helpers/customIcons'
import { PROFILE_ICONS } from '../../helpers/profileIcons'
import { translateProfileName } from '../../helpers/profileSwitching'
import { getFirstCharacter } from '../../helpers/strings'

const props = defineProps({
  profile: {
    type: Object,
    required: true
  }
})

const { locale, t } = useI18n()

const textColor = computed(() => getProfileTextColor(props.profile))

const imageSource = computed(() => getCustomIconImageSource(props.profile.icon))

const builtinIcon = computed(() => {
  const icon = props.profile.icon
  return icon?.type === 'icon' && PROFILE_ICONS.includes(icon.value) ? icon.value : null
})

const iconText = computed(() => {
  const icon = props.profile.icon
  return icon?.type === 'emoji' && typeof icon.value === 'string'
    ? icon.value
    : getFirstCharacter(translateProfileName(props.profile, t) ?? '', locale.value)
})
</script>

<style scoped>
.profileIcon {
  align-items: center;
  border-radius: 50%;
  display: flex;
  justify-content: center;
  overflow: hidden;
  user-select: none;
}

.profileIconImage {
  block-size: 100%;
  inline-size: 100%;
  object-fit: cover;
}

.profileIconText {
  line-height: 1;
}
</style>
