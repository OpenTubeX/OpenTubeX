<template>
  <Transition
    :css="false"
    appear
    @enter="enter"
    @leave="leave"
    @after-leave="emit('closed')"
  >
    <div
      v-if="open"
      class="bottomSheetLayer"
      :class="layerClass"
      @pointerdown.stop
      @touchstart.stop
      @touchend.stop
      @dblclick.stop
      @click.stop
      @contextmenu="keepFocus"
      @keydown.esc.prevent.stop="escape"
      @keydown.tab="trapTabKey($event, sheet)"
    >
      <!-- Escape on the sheet closes it from the keyboard. -->
      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
      <div
        class="bottomSheetBackdrop"
        data-bottom-sheet-backdrop
        @click="emit('dismiss')"
      />
      <!-- Only filters post-drag clicks; the controls handle keyboard activation. -->
      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
      <section
        v-bind="$attrs"
        ref="sheet"
        class="bottomSheet"
        data-bottom-sheet
        tabindex="-1"
        @pointerdown="startDrag"
        @touchmove="moveTouch"
        @scroll.capture="updateScrollAction"
        @click.capture="filterClick"
      >
        <!-- Also the sheet's focusable close control for keyboards and assistive technology. -->
        <button
          type="button"
          class="bottomSheetHandle"
          :aria-label="$t('Close')"
          @click="emit('dismiss')"
        />
        <slot />
      </section>
    </div>
  </Transition>
</template>

<script setup>
import { useTemplateRef } from 'vue'
import { useBottomSheetDismiss } from '../../composables/useBottomSheetDismiss'
import { trapTabKey } from '../../helpers/focusTrap'

defineOptions({ inheritAttrs: false })

const props = defineProps({
  open: { type: Boolean, default: false },
  layerClass: { type: [String, Array, Object], default: null },
  // False while Back and Escape return to a parent submenu instead of dismissing.
  canDismissOnBack: { type: Function, default: () => true },
  // `{ getElement, back }`: the submenu's view slides off the sheet when Back returns from it.
  submenu: { type: Object, default: null }
})
const emit = defineEmits(['dismiss', 'closed'])
const sheet = useTemplateRef('sheet')

const { startDrag, moveTouch, updateScrollAction, filterClick, enter, leave } = useBottomSheetDismiss(sheet, () => emit('dismiss'), {
  canDismissOnBack: () => props.canDismissOnBack(),
  submenu: props.submenu
})

function escape() {
  if (props.submenu && !props.canDismissOnBack()) props.submenu.back()
  else emit('dismiss')
}

// Android ends the long press that opened a sheet with a context menu on
// whatever is now under the finger, after moving focus out of the sheet.
// Without focus, Escape and Back could no longer reach the sheet. Text fields
// keep their native menu.
function keepFocus(event) {
  if (!(event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]'))) {
    event.preventDefault()
  }
  if (!sheet.value?.contains(document.activeElement)) sheet.value?.focus({ preventScroll: true })
}

defineExpose({ sheet })
</script>

<style scoped src="./FtBottomSheet.css" />
