<template>
  <FtSettingsSection
    :title="$t('Settings.Theme Settings.Theme Settings')"
    :icon="['fas', 'palette']"
    hide-title
  >
    <div class="themeGalleryEntry">
      <ThemeGallery />
    </div>
    <div class="settingsRows">
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Icon Pack.Icon Pack')"
        :icon="['fas', 'icons']"
      >
        <IconPackSelect
          hide-label
          @change="store.dispatch('updateIconPack', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Font.App Font')"
        :icon="['fas', 'font']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Theme Settings.Font.App Font')"
          :value="appFont"
          setting-key="appFont"
          :select-names="fontNames"
          :select-values="fontValues"
          :sizing-names="fixedFontNames"
          :option-groups="fontGroups"
          :option-group-labels="{
            bundled: t('Settings.Theme Settings.Font.Bundled Fonts'),
            system: t('Settings.Theme Settings.Font.System Fonts')
          }"
          searchable
          lazy-options
          :loading="loadingSystemFonts"
          @change="store.dispatch('updateAppFont', $event)"
          @open="loadSystemFonts"
        >
          <template #option="{ label, value }">
            <span
              class="fontPreview"
              :style="{ fontFamily: getAppFontFamily(value) }"
            >{{ label }}</span>
          </template>
        </FtSelect>
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Font Size')"
        :icon="['fas', 'font']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Font Size')"
          :default-value="fontSize"
          setting-key="fontSize"
          :min-value="MIN_FONT_SIZE"
          :max-value="MAX_FONT_SIZE"
          :step="5"
          value-extension="%"
          @change="store.dispatch('updateFontSize', $event)"
        />
      </FtSettingsRow>
    </div>
    <FtFlexBox
      v-if="IS_CAPACITOR || usingElectron"
      class="appIconActions"
    >
      <AppIconSettings v-if="IS_CAPACITOR && !IS_IOS" />
      <DesktopIconSettings
        v-if="usingElectron && (!isLinuxWayland || updatesDesktopEntryIcon)"
        kind="app"
      />
      <DesktopIconSettings
        v-if="usingElectron"
        kind="tray"
      />
    </FtFlexBox>
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import AppIconSettings from './AppIconSettings.vue'
import DesktopIconSettings from './DesktopIconSettings.vue'
import ThemeGallery from './ThemeGallery.vue'
import IconPackSelect from './IconPackSelect.vue'

import store from '../../../store/index'

import { showToast } from '../../../helpers/utils'
import {
  DEFAULT_APP_FONT,
  getAppFontFamily,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  normalizeAppFont,
  SYSTEM_APP_FONT
} from '../../../helpers/appFont'
import { ensureAllBundledAppFontsLoaded } from '../../../helpers/appFontLoader'
import { isLinuxWayland, updatesDesktopEntryIcon } from '../../../helpers/platform'

const { locale, t } = useI18n()
const IS_IOS = !!process.env.IS_IOS
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
/** @type {boolean} */
const usingElectron = process.env.IS_ELECTRON

const systemFonts = ref([])
const loadingSystemFonts = ref(false)
let systemFontsPromise = null

const appFont = computed(() => normalizeAppFont(store.getters.getAppFont))
/** @type {import('vue').ComputedRef<number>} */
const fontSize = computed(() => store.getters.getFontSize)
const bundledFonts = [
  { name: 'Geist', value: DEFAULT_APP_FONT },
  { name: 'Roboto', value: 'Roboto' },
  ...['Figtree', 'Source Sans 3', 'IBM Plex Sans', 'Inter', 'Manrope', 'Plus Jakarta Sans', 'Google Sans']
    .map(name => ({ name, value: `${name} Variable` })),
  { name: 'Libron', value: 'Libron' }
]
const bundledFontValues = bundledFonts.map(({ value }) => value)
const otherFonts = computed(() => [...new Set([
  ...IS_CAPACITOR ? [] : [appFont.value],
  ...systemFonts.value
])]
  .filter(font => font !== SYSTEM_APP_FONT && !bundledFontValues.includes(font))
  .toSorted(new Intl.Collator([locale.value, 'en'], { sensitivity: 'base' }).compare))
const fontValues = computed(() => [...bundledFontValues, SYSTEM_APP_FONT, ...otherFonts.value])
// Installed fonts load once the list opens and can have long names, so the
// field keeps the width of the fonts that are always listed.
const fixedFontNames = computed(() => [
  ...bundledFonts.map(({ name }) => name),
  t('Settings.Theme Settings.Font.System Default')
])
const fontNames = computed(() => [
  ...fixedFontNames.value,
  ...otherFonts.value
])

const fontGroups = computed(() => fontValues.value.map((font, index) =>
  index < bundledFonts.length ? 'bundled' : 'system'))

async function loadSystemFonts() {
  ensureAllBundledAppFontsLoaded()
  if (IS_CAPACITOR || systemFontsPromise !== null) return

  const fontRequest = process.env.IS_ELECTRON
    ? window.ftElectron.getSystemFonts()
    : typeof window.queryLocalFonts === 'function'
      ? window.queryLocalFonts().then(fonts => fonts.map(({ family }) => family))
      : Promise.resolve([])

  loadingSystemFonts.value = true
  systemFontsPromise = fontRequest
    .then(fonts => {
      const families = fonts
        .map(font => font.trim())
        .filter(Boolean)
      systemFonts.value = [...new Set(families)]
    })
    .catch(error => {
      console.error('Failed to load system fonts', error)
      showToast({ message: t('Settings.Theme Settings.Font.Unable to Load'), icon: ['fas', 'circle-exclamation'] })
    })
    .finally(() => {
      loadingSystemFonts.value = false
    })

  await systemFontsPromise
}

</script>

<style scoped>
/* Loading every installed font to lay out the list stalls the first open, so
   offscreen previews wait until they scroll into view and the menu measures
   the labels in the app font. Unwrapped rows keep the estimated height. */
.optionName > .fontPreview {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  content-visibility: auto;
  contain-intrinsic-block-size: auto 24px;
  contain-intrinsic-inline-size: auto none;
}

.measuringOptions .optionName > .fontPreview {
  content-visibility: visible;
  font-family: inherit !important;
}

/* The theme picker spans the rows below it, with room after it for its sync
   and reset icons, which sit outside the button. */
.themeGalleryEntry {
  padding-inline-end: calc(20px + 4px + 22px + 22px);
}

.appIconActions {
  margin-block-start: 8px;
}
</style>
