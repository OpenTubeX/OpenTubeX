<template>
  <menu
    ref="menuElement"
    class="settingsMenu"
  >
    <li
      v-for="(settingsSection, index) in settingsSections"
      :key="settingsSection.type"
      class="titleItem"
      :class="{
        groupStart: settingsSection.group !== settingsSections[index - 1]?.group,
        groupEnd: settingsSection.group !== settingsSections[index + 1]?.group
      }"
      :style="{ '--settings-icon-hue': settingsSection.hue }"
    >
      <button
        ref="linkRefs"
        class="title"
        :class="{ active: activeSection === settingsSection.type }"
        type="button"
        v-bind="{ [`data-${itemAttribute}`]: settingsSection.type }"
        @click.stop="emit('navigate-to-section', settingsSection.type)"
      >
        <div class="titleContent">
          <div class="iconAndTitleText">
            <span
              class="categoryIcon titleIcon"
              aria-hidden="true"
            >
              <FtIcon :icon="settingsSection.icon" />
            </span>
            <span class="titleText">{{ settingsSection.title }}</span>
          </div>
        </div>
      </button>
    </li>
  </menu>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, useTemplateRef, watch } from 'vue'
import store from '../../store/index'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'

const uiDensity = computed(() => store.getters.getUiDensity)

const props = defineProps({
  settingsSections: {
    type: Array,
    required: true
  },
  activeSection: {
    type: String,
    default: null
  },
  /** Names the data attribute that holds each item's type, so lists of categories and of their tabs stay apart */
  itemAttribute: {
    type: String,
    default: 'section'
  }
})

const emit = defineEmits(['navigate-to-section'])

const linkRefs = useTemplateRef('linkRefs')
const menuElement = useTemplateRef('menuElement')

watch(uiDensity, () => {
  const menu = menuElement.value
  if (menu?.offsetHeight) {
    clampOverlayScrollTop(menu, menu.querySelector('.titleItem:last-of-type'))
  }
}, { flush: 'post' })

defineExpose({
  /**
   * @param {string} name
   */
  focusLink: (name) => {
    linkRefs.value?.find((link) => link.getAttribute(`data-${props.itemAttribute}`) === name)?.focus()
  }
})
</script>

<style scoped src="./categoryIcon.css" />
<style scoped src="./FtSettingsMenu.css" />
