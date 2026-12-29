import { ref, watch } from 'vue'

/**
 * Shows the paid promotion badge for a while after a sponsored video starts.
 * @param {import('./playerContext').PlayerContext} options
 */
export function usePaidPromotion({ props, video }) {
  const showPaidPromotion = ref(false)
  let paidPromotionTimer = null

  function resetPaidPromotion() {
    clearTimeout(paidPromotionTimer)
    paidPromotionTimer = null
    showPaidPromotion.value = props.paidPromotion && !props.shortsPlayer
  }

  function startPaidPromotionTimer() {
    if (!showPaidPromotion.value || paidPromotionTimer !== null) {
      return
    }

    paidPromotionTimer = setTimeout(() => {
      showPaidPromotion.value = false
      paidPromotionTimer = null
    }, props.paidPromotionDurationMs)
  }

  watch(
    [() => props.paidPromotion, () => props.shortsPlayer],
    () => {
      resetPaidPromotion()
      if (video.value?.paused === false) startPaidPromotionTimer()
    },
    { immediate: true }
  )

  function cancelPaidPromotionTimer() {
    clearTimeout(paidPromotionTimer)
  }

  return { showPaidPromotion, startPaidPromotionTimer, cancelPaidPromotionTimer }
}

/** @typedef {ReturnType<typeof usePaidPromotion>} PaidPromotion */
