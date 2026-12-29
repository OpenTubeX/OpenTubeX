<template>
  <div>
    <FtCard class="card">
      <h2>{{ editOrCreateProfileLabel }}</h2>
      <div class="profileEdit">
        <div>
          <h3>{{ $t("Profile.Color Picker") }}</h3>
          <FtFlexBox
            class="colorOptions"
          >
            <div
              class="colorOption themeColorOption"
              :class="{ selected: profileBgColor === THEME_BG_COLOR }"
              :aria-pressed="profileBgColor === THEME_BG_COLOR"
              :aria-label="$t('Profile.Theme Color')"
              :title="$t('Profile.Theme Color')"
              tabindex="0"
              role="button"
              @click="selectProfileBgColor(THEME_BG_COLOR)"
              @keydown.enter.space.prevent="selectProfileBgColor(THEME_BG_COLOR)"
            >
              <FtIcon
                :icon="['fas', 'palette']"
              />
            </div>
            <div
              v-for="color in COLOR_VALUES"
              :key="color"
              class="colorOption"
              :class="{ selected: profileBgColor.toLowerCase() === color.toLowerCase() }"
              :aria-pressed="profileBgColor.toLowerCase() === color.toLowerCase()"
              :title="color + ' ' + $t('Profile.Custom Color')"
              :style="{ background: color }"
              tabindex="0"
              role="button"
              @click="selectProfileBgColor(color)"
              @keydown.enter.space.prevent="selectProfileBgColor(color)"
            />
            <div
              v-if="profileIcon?.type === 'image'"
              class="colorOption transparentColorOption"
              :class="{ selected: profileBgColor === 'transparent' }"
              :aria-pressed="profileBgColor === 'transparent'"
              :title="$t('Profile.Transparent')"
              tabindex="0"
              role="button"
              @click="selectProfileBgColor('transparent')"
              @keydown.enter.space.prevent="selectProfileBgColor('transparent')"
            />
          </FtFlexBox>
          <FtColorPicker
            ref="profileColorPickerRef"
            class="profileColorPicker"
            :label="$t('Profile.Custom Color')"
            :model-value="customColorPickerValue"
            :allow-alpha="false"
            @update:model-value="profileBgColor = $event"
            @apply="rememberSemanticProfileBgColor"
            @cancel="restoreSemanticProfileBgColor"
            @reset="restoreSemanticProfileBgColor"
          />
        </div>
        <div class="secondEditRow">
          <div>
            <h3>{{ editOrCreateProfileNameLabel }}</h3>
            <FtInput
              class="profileName"
              :label="$t('Profile.Profile Name')"
              :icon="['fas', 'circle-user']"
              :placeholder="$t('Form Inputs.Example', { example: $t('Tab Organizer.Icon Labels.Music') })"
              :disabled="isMainProfile"
              :value="translatedProfileName"
              :show-action-button="false"
              :maxlength="100"
              @input="profileName = $event"
              @keydown.enter="saveProfile()"
            />
            <div
              v-if="!isMainProfile"
              class="sharingChoices"
            >
              <FtToggleSwitch
                v-if="isNew"
                :label="$t('Profile.Keep Data Separate')"
                :tooltip="$t('Profile.Keep Data Separate Tooltip')"
                compact
                :default-value="keepDataSeparate"
                @change="keepDataSeparate = $event"
              />
              <p
                v-else-if="profile.separate === true"
                class="separateDataNote"
              >
                <FtIcon
                  :icon="['fas', 'user-lock']"
                />
                {{ $t('Profile.Separate Profile Note') }}
              </p>
              <FtToggleSwitch
                v-if="isNew || canHaveOwnSettings(profileId)"
                :label="$t('Profile.Keep Settings Separate')"
                :tooltip="$t('Profile.Keep Settings Separate Tooltip')"
                compact
                :default-value="keepSettingsSeparate"
                @change="keepSettingsSeparate = $event"
              />
            </div>
            <h3 class="profileIconHeading">
              {{ $t("Profile.Profile Icon") }}
            </h3>
            <div class="profileIconOptions">
              <div
                class="builtinIconOptions"
                role="group"
                :aria-label="$t('Profile.Profile Icon')"
              >
                <button
                  v-for="icon in PROFILE_ICONS"
                  :key="icon"
                  type="button"
                  class="builtinIconOption"
                  :class="{ selected: profileIcon?.type === 'icon' && profileIcon.value === icon }"
                  :aria-label="iconLabels[icon]"
                  :title="iconLabels[icon]"
                  :aria-pressed="profileIcon?.type === 'icon' && profileIcon.value === icon"
                  @click="selectBuiltinIcon(icon)"
                >
                  <FtIcon :icon="['fas', icon]" />
                </button>
              </div>
              <div
                class="emojiOptions"
                role="group"
                :aria-label="$t('Profile.Choose an Emoji')"
              >
                <button
                  v-for="emoji in EMOJI_OPTIONS"
                  :key="emoji"
                  type="button"
                  class="emojiOption"
                  :class="{ selected: profileIcon?.type === 'emoji' && profileIcon.value === emoji }"
                  :aria-pressed="profileIcon?.type === 'emoji' && profileIcon.value === emoji"
                  @click="selectEmoji(emoji)"
                >
                  {{ emoji }}
                </button>
              </div>
              <FtCustomEmojiInput
                class="customEmojiLabel"
                :model-value="profileIcon?.type === 'emoji' ? profileIcon.value : ''"
                :label="$t('Profile.Custom Emoji')"
                @update:model-value="emoji => emoji ? selectEmoji(emoji) : clearProfileIcon()"
              />
              <FtImageCropper
                ref="imageCropper"
                round
                :label="$t('Profile.Choose Image')"
                @crop="selectProfileImage"
              />
              <FtFlexBox class="iconActions">
                <FtButton
                  :label="$t('Profile.Choose Image')"
                  :icon="['fas', 'file-image']"
                  @click="imageCropper.open()"
                />
                <FtButton
                  v-if="profileIcon && profileIcon.type !== 'initial'"
                  :label="$t('Profile.Use Initial')"
                  :icon="['fas', 'arrow-rotate-left']"
                  @click="clearProfileIcon"
                />
              </FtFlexBox>
            </div>
          </div>
          <div>
            <h3>{{ $t("Profile.Profile Preview") }}</h3>
            <div class="profilePreviewSection">
              <FtProfileIcon
                class="profilePreviewIcon"
                :profile="profilePreview"
              />
              <FtFlexBox
                class="profileActions"
                :class="{ profileCreationActions: isNew }"
              >
                <template
                  v-if="isNew"
                >
                  <FtButton
                    theme="primary"
                    :label="$t('Profile.Create Profile')"
                    :icon="['fas', 'user-plus']"
                    @click="saveProfile()"
                  />
                  <FtButton
                    :label="$t('Cancel')"
                    :icon="['fas', 'xmark']"
                    :text-color="null"
                    :background-color="null"
                    @click="emit('cancel-creation')"
                  />
                </template>
                <template
                  v-else
                >
                  <FtButton
                    theme="primary"
                    :label="$t('Profile.Update Profile')"
                    :icon="['fas', 'user-check']"
                    @click="saveProfile()"
                  />
                  <FtButton
                    :label="$t('Profile.Make Default Profile')"
                    :disabled="defaultProfile === profileId"
                    :icon="['far', 'bookmark']"
                    @click="setDefaultProfile"
                  />
                  <FtButton
                    v-if="!isMainProfile"
                    :label="$t('Profile.Delete Profile')"
                    theme="destructive"
                    variant="tonal"
                    :icon="['fas', 'trash']"
                    @click="showDeletePrompt = true"
                  />
                </template>
              </FtFlexBox>
            </div>
          </div>
        </div>
      </div>
    </FtCard>
    <FtPrompt
      v-if="showSharedSettingsPrompt"
      autosize
      :label="$t('Profile.Use Shared Settings')"
      :extra-labels="[$t('Profile.Use Shared Settings Warning', { profile: translatedProfileName })]"
      :option-names="[$t('Profile.Use Shared Settings'), $t('Cancel')]"
      :option-values="['shared', 'cancel']"
      :option-icons="[['fas', 'users'], ['fas', 'xmark']]"
      :is-first-option-destructive="true"
      @click="handleSharedSettingsPrompt"
    />
    <FtPrompt
      v-if="showDeletePrompt"
      autosize
      :label="$t('Profile.Delete Profile')"
      :extra-labels="[deletePromptMessage]"
      :option-names="deletePromptNames"
      :option-values="DELETE_PROMPT_VALUES"
      :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
      :is-first-option-destructive="true"
      @click="handleDeletePrompt"
    />
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { FtIcon } from '@opentubex/icons'
import { useI18n } from 'vue-i18n'

import FtCard from '../ft-card/ft-card.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtColorPicker from '../FtColorPicker/FtColorPicker.vue'
import FtCustomEmojiInput from '../FtCustomEmojiInput/FtCustomEmojiInput.vue'
import FtImageCropper from '../FtImageCropper/FtImageCropper.vue'
import FtProfileIcon from '../FtProfileIcon/FtProfileIcon.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'

import { MAIN_PROFILE_ID, THEME_BG_COLOR, THEME_TEXT_COLOR } from '../../../constants'
import { calculateColorLuminance, colors, resolveThemeColor } from '../../helpers/colors'
import { deepCopy, showToast } from '../../helpers/utils'
import { DEFAULT_PROFILE_ICON, INITIAL_PROFILE_ICON, PROFILE_ICONS } from '../../helpers/profileIcons'
import { canHaveOwnSettings } from '../../../profileSettings'

/**
 * @typedef {object} Profile
 * @property {string} _id
 * @property {string} name
 * @property {string} bgColor
 * @property {string} textColor
 * @property {{type: 'icon'|'emoji'|'image', value: string}|{type: 'initial'}|null|undefined} icon
 * @property {boolean} [separate] whether the profile keeps its own subscriptions, history, playlists and other data
 * @property {object[]} subscriptions
 * @property {string} subscriptions[].id
 * @property {string|undefined} subscriptions[].name
 * @property {string|undefined} subscriptions[].thumbnail
 */

const { t } = useI18n()

const props = defineProps({
  isActive: {
    type: Boolean,
    default: true
  },
  isMainProfile: {
    type: Boolean,
    required: true
  },
  isNew: {
    type: Boolean,
    required: true
  },
  profile: {
    type: Object,
    required: true
  }
})

const emit = defineEmits(['new-profile-created', 'cancel-creation'])

const COLOR_VALUES = colors.map(color => color.value)

/** @type {import('vue').ComputedRef<Profile>} */
const activeProfile = computed(() => store.getters.getActiveProfile)

/** @type {import('vue').Ref<string | undefined>} */
const profileId = ref(props.profile._id)

/** @type {import('vue').Ref<string>} */
const profileName = ref(props.profile.name)

/** @type {import('vue').Ref<string>} */
const profileBgColor = ref(props.profile.bgColor)
const semanticProfileBgColor = ref(isSemanticProfileBgColor(profileBgColor.value)
  ? profileBgColor.value
  : null)
const lastOpaqueProfileBgColor = ref(
  props.profile.bgColor === 'transparent' ? THEME_BG_COLOR : props.profile.bgColor
)

/** @type {import('vue').Ref<string>} */
const profileTextColor = ref(props.profile.textColor)

const profileIcon = ref(deepCopy(props.profile.icon ?? null))
let automaticProfileIcon = props.isNew

watch(profileName, (name) => {
  if (automaticProfileIcon) {
    profileIcon.value = { ...(name.trim() ? INITIAL_PROFILE_ICON : DEFAULT_PROFILE_ICON) }
  }
})

const imageCropper = useTemplateRef('imageCropper')
const profileColorPickerRef = useTemplateRef('profileColorPickerRef')

watch(() => props.isActive, (isActive) => {
  if (isActive) return
  profileColorPickerRef.value?.close(false, false)
  imageCropper.value?.cancel()
})

const EMOJI_OPTIONS = ['😀', '😎', '🤓', '🥳', '🤠', '👻', '🐱', '🐶', '🌈', '⭐']

const iconLabels = computed(() => ({
  'circle-user': t('Profile.Icon Names.Person'),
  users: t('Profile.Icon Names.People'),
  headphones: t('Profile.Icon Names.Headphones'),
  gamepad: t('Profile.Icon Names.Gaming'),
  film: t('Profile.Icon Names.Film'),
  palette: t('Profile.Icon Names.Art'),
  flask: t('Profile.Icon Names.Science'),
  globe: t('Profile.Icon Names.Globe'),
  heart: t('Profile.Icon Names.Heart'),
  sun: t('Profile.Icon Names.Sun'),
  moon: t('Profile.Icon Names.Moon'),
  trophy: t('Profile.Icon Names.Trophy')
}))

watch(profileBgColor, (value) => {
  profileTextColor.value = value === THEME_BG_COLOR ? THEME_TEXT_COLOR : calculateColorLuminance(value)
  if (value !== 'transparent') lastOpaqueProfileBgColor.value = value
})

watch(profileIcon, (icon) => {
  if (icon?.type !== 'image') restoreOpaqueProfileColor()
})

// the color input can't handle a CSS variable, so it needs the resolved value,
// which has to be refreshed whenever the theme changes the variable underneath it
const themeColor = ref(resolveThemeColor())
const themeColorObserver = new MutationObserver(() => {
  themeColor.value = resolveThemeColor()
})

onMounted(() => {
  themeColorObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] })
  themeColor.value = resolveThemeColor()
})

onBeforeUnmount(() => themeColorObserver.disconnect())

const customColorPickerValue = computed(() => {
  if (profileBgColor.value === THEME_BG_COLOR) return themeColor.value

  return profileBgColor.value === 'transparent' ? '#000000' : profileBgColor.value
})

function isSemanticProfileBgColor(color) {
  return color === THEME_BG_COLOR || color === 'transparent'
}

function selectProfileBgColor(color) {
  profileColorPickerRef.value?.close(true, false)
  profileBgColor.value = color
  rememberSemanticProfileBgColor()
}

function rememberSemanticProfileBgColor() {
  semanticProfileBgColor.value = isSemanticProfileBgColor(profileBgColor.value)
    ? profileBgColor.value
    : null
}

async function restoreSemanticProfileBgColor() {
  const semanticColor = semanticProfileBgColor.value
  if (semanticColor === null) return

  await nextTick()
  if (semanticProfileBgColor.value === semanticColor) profileBgColor.value = semanticColor
}

const translatedProfileName = computed(() => {
  return props.isMainProfile ? t('Profile.All Channels') : profileName.value
})

const profilePreview = computed(() => ({
  name: translatedProfileName.value,
  bgColor: profileBgColor.value,
  textColor: profileTextColor.value,
  icon: profileIcon.value
}))

const editOrCreateProfileLabel = computed(() => {
  return props.isNew ? t('Profile.Create Profile') : t('Profile.Edit Profile')
})

const editOrCreateProfileNameLabel = computed(() => {
  return props.isNew ? t('Profile.Create Profile Name') : t('Profile.Edit Profile Name')
})

/** Whether a new profile gets its own data, which can't change later */
const keepDataSeparate = ref(false)

/** @type {import('vue').ComputedRef<Record<string, unknown> | null>} */
const ownSettings = computed(() => props.isNew ? null : store.getters.getProfileOwnSettings(props.profile._id))

/** Whether the profile uses its own settings instead of the shared ones */
const keepSettingsSeparate = ref(ownSettings.value !== null)
// Saved by this editor, so a save changes the settings mode only when the
// user toggled it, not when sync changed it while the editor was open
let savedKeepSettingsSeparate = keepSettingsSeparate.value

const showSharedSettingsPrompt = ref(false)

/** @param {'shared' | 'cancel' | null} response */
function handleSharedSettingsPrompt(response) {
  showSharedSettingsPrompt.value = false
  if (response === 'shared') saveProfile(true)
}

let previousSave = Promise.resolve()
let profileCreated = false

/**
 * Saves run one after another, so each compares the settings mode with the
 * one the previous save wrote.
 * @param {boolean} [confirmedSharedSettings] whether the user agreed to delete
 *   the profile's own settings
 */
function saveProfile(confirmedSharedSettings = false) {
  const save = previousSave.then(() => saveProfileNow(confirmedSharedSettings))
  previousSave = save.catch(() => {})
  return save
}

/** @param {boolean} confirmedSharedSettings */
async function saveProfileNow(confirmedSharedSettings) {
  if (profileName.value === '') {
    showToast({ message: t('Profile.Your profile name cannot be empty'), icon: ['fas', 'circle-exclamation'] })
    return
  }

  const keepOwnSettings = keepSettingsSeparate.value
  const ownSettingsChanged = !props.isNew && !props.isMainProfile && keepOwnSettings !== savedKeepSettingsSeparate
  if (ownSettingsChanged && !keepOwnSettings && Object.keys(ownSettings.value ?? {}).length > 0 && confirmedSharedSettings !== true) {
    showSharedSettingsPrompt.value = true
    return
  }

  const details = {
    name: profileName.value,
    bgColor: profileBgColor.value,
    textColor: profileTextColor.value,
    icon: deepCopy(profileIcon.value)
  }

  const showSaveError = () => showToast({ message: t('Profile.Profile Could Not Be Saved'), icon: ['fas', 'circle-exclamation'] })
  if (props.isNew) {
    // Saves queued behind the one that created it must not create it again.
    if (profileCreated) return
    profileCreated = await store.dispatch('createProfile', {
      ...details,
      ...(keepDataSeparate.value ? { separate: true, subscriptions: [] } : { subscriptions: deepCopy(props.profile.subscriptions) }),
      ownSettings: keepSettingsSeparate.value,
    })
    if (profileCreated) {
      showToast({ message: t('Profile.Profile has been created'), icon: ['fas', 'user-plus'] })
      // The editor closes only then, so a failed save keeps the form.
      emit('new-profile-created')
    } else {
      showSaveError()
    }
  } else {
    const id = profileId.value
    // Leave subscriptions out so channels added elsewhere since this page loaded stay.
    // Own settings are deleted only once the rest of the profile saved.
    const saved = await store.dispatch('updateProfileDetails', { profileId: id, details }) &&
      (!ownSettingsChanged || await store.dispatch('setProfileOwnSettingsEnabled', { profileId: id, enabled: keepOwnSettings }))
    if (saved && ownSettingsChanged) savedKeepSettingsSeparate = keepOwnSettings
    if (saved) {
      showToast({ message: t('Profile.Profile has been updated'), icon: ['fas', 'user-check'] })
    } else {
      showSaveError()
    }
  }
}

function selectBuiltinIcon(icon) {
  automaticProfileIcon = false
  profileIcon.value = { type: 'icon', value: icon }
}

function selectEmoji(emoji) {
  automaticProfileIcon = false
  profileIcon.value = { type: 'emoji', value: emoji }
}

/** @param {string} image as a data URL */
function selectProfileImage(image) {
  automaticProfileIcon = false
  profileIcon.value = { type: 'image', value: image }
  selectProfileBgColor('transparent')
}

function clearProfileIcon() {
  automaticProfileIcon = true
  profileIcon.value = { ...(profileName.value.trim() ? INITIAL_PROFILE_ICON : DEFAULT_PROFILE_ICON) }
}

function restoreOpaqueProfileColor() {
  if (profileBgColor.value === 'transparent' || semanticProfileBgColor.value === 'transparent') {
    selectProfileBgColor(lastOpaqueProfileBgColor.value)
  }
}

async function setDefaultProfile() {
  const profile = translatedProfileName.value
  if (!await store.dispatch('updateDefaultProfile', profileId.value)) {
    showToast({ message: t('Profile.Profile Could Not Be Saved'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  showToast({
    message: t('Profile.Your default profile has been set to {profile}', { profile }),
    icon: ['fas', 'user-check'],
  })
}

const DELETE_PROMPT_VALUES = ['delete', 'cancel']

const deletePromptNames = computed(() => [
  t('Yes, Delete'),
  t('Cancel')
])

const deletePromptMessage = computed(() => {
  const deletedData = props.profile.separate === true
    ? t('Profile.Separate Profile Deletion Warning')
    : t('Profile["All subscriptions will also be deleted."]')
  return `${t('Profile.Are you sure you want to delete this profile?')} ${deletedData}`
})

const showDeletePrompt = ref(false)

/** @type {import('vue').ComputedRef<string>} */
const defaultProfile = computed(() => store.getters.getDefaultProfile)

/**
 * @param {'delete' | 'cancel' | null} response
 */
async function handleDeletePrompt(response) {
  showDeletePrompt.value = false
  if (response === 'delete') {
    const profile = translatedProfileName.value
    if (activeProfile.value._id === profileId.value) {
      store.dispatch('updateActiveProfile', MAIN_PROFILE_ID)
    }

    if (!await store.dispatch('removeProfile', profileId.value)) {
      showToast({ message: t('Profile.Profile Could Not Be Saved'), icon: ['fas', 'circle-exclamation'] })
      return
    }

    showToast({
      message: t('Profile.Removed {profile} from your profiles', { profile }),
      icon: ['fas', 'trash'],
    })

    // Another window can have changed the default meanwhile
    if (defaultProfile.value === profileId.value) {
      if (!await store.dispatch('updateDefaultProfile', MAIN_PROFILE_ID)) {
        showToast({ message: t('Profile.Profile Could Not Be Saved'), icon: ['fas', 'circle-exclamation'] })
        return
      }
      showToast({
        message: t('Profile.Your default profile has been changed to your primary profile'),
        icon: ['fas', 'user-check'],
      })
    }
  }
}
</script>

<style scoped src="./FtProfileEdit.css" />
