<template>
  <Teleport
    :to="dockTarget || 'body'"
    :disabled="!dockTarget"
  >
    <FtPhonePanel
      :enabled="phoneEnabled"
      :open="phoneOpen"
      :title="title"
      :icon="icon"
      :custom-header="customHeader"
      :anchor-bottom="anchorBottom"
      fill
      @close="emit('close', $event)"
    >
      <!-- The page's layout styles define the transition classes. -->
      <Transition
        v-if="transition"
        :name="transition"
      >
        <slot />
      </Transition>
      <slot v-else />
    </FtPhonePanel>
  </Teleport>
</template>

<script setup>
import FtPhonePanel from '../FtPhonePanel/FtPhonePanel.vue'

defineProps({
  title: { type: String, required: true },
  icon: { type: Array, default: null },
  /** Docks the panel into the fullscreen player while set. */
  dockTarget: { type: Object, default: null },
  phoneEnabled: { type: Boolean, default: false },
  phoneOpen: { type: Boolean, default: false },
  customHeader: { type: Boolean, default: false },
  /** Keeps the bottom of the phone sheet's content in view while it is dragged, for chats. */
  anchorBottom: { type: Boolean, default: false },
  /** The panel's enter and leave transition, if it has one. */
  transition: { type: String, default: 'sidebar-panel' }
})
const emit = defineEmits(['close'])
</script>
