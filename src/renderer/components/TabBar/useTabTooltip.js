import { onBeforeUnmount, onMounted, provide, shallowRef } from 'vue'

export const tabTooltipKey = Symbol('tabTooltip')

export function provideTabTooltip() {
  const active = shallowRef(null)
  let pending = null
  let showTimer = null
  let hideTimer = null
  let capturePromise = Promise.resolve()
  // Monotonic blur counter so a single shared window blur listener suppresses
  // tooltips without registering one blur listener per tab.
  let blurGeneration = 0

  function setActive(next) {
    const previous = active.value
    if (previous?.element && previous.element !== next?.element) {
      previous.element.removeAttribute('aria-describedby')
    }
    if (next?.element) {
      next.element.setAttribute('aria-describedby', next.id)
    }
    active.value = next
  }

  function clearTimers() {
    clearTimeout(showTimer)
    clearTimeout(hideTimer)
    pending = null
  }

  function dismiss() {
    clearTimers()
    setActive(null)
  }

  function handleWindowBlur() {
    blurGeneration++
    dismiss()
  }

  function show(tooltip) {
    clearTimers()
    if (active.value) {
      setActive(tooltip)
    } else {
      pending = tooltip
      showTimer = setTimeout(async () => {
        // Finish any capture from an earlier anchor before showing its successor.
        // Live captures hide overlays, so prepare previews before mounting one.
        capturePromise = capturePromise.then(async () => {
          if (pending !== tooltip || !tooltip.props.showPreview) return
          const tabs = tooltip.props.isGroup ? tooltip.props.tabs.slice(0, 6) : tooltip.props.tabs.slice(0, 1)
          await Promise.all(tabs.map(tab => window.ftElectron.tabs.capturePreview(tab.id)))
        }).catch(() => {})
        await capturePromise
        // A background capture of another tab can outlive these cache reads.
        // Start the entry fade only after it stops hiding preview overlays.
        while (document.documentElement.classList.contains('opentubex-tab-preview-capturing')) {
          if (pending !== tooltip) return
          await new Promise(resolve => requestAnimationFrame(resolve))
        }
        if (pending !== tooltip) return
        setActive(tooltip)
        pending = null
      }, 80)
    }
  }

  function hide(id) {
    if (active.value?.id === id || pending?.id === id) dismiss()
  }

  function leave(id) {
    if (pending?.id === id) clearTimers()
    if (active.value?.id !== id) return
    // Bridge the small gaps between tabs without replaying the entry fade.
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => hide(id), 120)
  }

  onMounted(() => window.addEventListener('blur', handleWindowBlur))
  onBeforeUnmount(() => {
    window.removeEventListener('blur', handleWindowBlur)
    dismiss()
  })

  const api = { active, show, hide, leave, dismiss, getBlurGeneration: () => blurGeneration }
  provide(tabTooltipKey, api)
  return api
}
