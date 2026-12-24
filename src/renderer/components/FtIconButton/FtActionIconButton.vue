<template>
  <div class="ftIconButton">
    <button
      class="iconButton"
      :aria-label="title"
      :title="title"
      :class="[theme, { disabled }]"
      :style="{
        padding: padding + 'px',
        fontSize: size + 'px',
      }"
      :aria-disabled="disabled"
      :aria-expanded="ariaExpanded"
      :aria-pressed="ariaPressed"
      @contextmenu.prevent
      @click="handleClick"
    >
      <FtIcon
        class="icon"
        :icon="icon"
      />
    </button>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'

const props = defineProps({
  title: {
    type: String,
    required: true,
  },
  icon: {
    type: [Array, Object],
    default: () => ['fas', 'ellipsis-vertical']
  },
  disabled: {
    type: Boolean,
    default: false
  },
  ariaPressed: {
    type: Boolean,
    default: null
  },
  ariaExpanded: {
    type: Boolean,
    default: false
  },
  theme: {
    type: String,
    default: 'base'
  },
  padding: {
    type: Number,
    default: 10
  },
  size: {
    type: Number,
    default: 20
  },
})

const emit = defineEmits(['click', 'disabled-click'])

function handleClick() {
  if (props.disabled) {
    emit('disabled-click')
    return
  }
  emit('click')
}
</script>

<style scoped lang="scss" src="./FtIconButtonBase.scss" />
