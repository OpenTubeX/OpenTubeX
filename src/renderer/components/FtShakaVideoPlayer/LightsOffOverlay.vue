<template>
  <div
    ref="overlay"
    class="lightsOffOverlay"
    aria-hidden="true"
  >
    <div :style="holeStyle" />
  </div>
</template>

<script setup>
import { autoUpdate } from '@floating-ui/dom'
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

const props = defineProps({
  player: { type: Object, default: null }
})

const holeStyle = ref({})
const overlay = useTemplateRef('overlay')
const animations = new Set()
let animationFrame = 0
let mounted = false
let resizeObserver
let mutationObserver
let stopLayoutShiftTracking

function scheduleUpdate() {
  if (mounted && !animationFrame) animationFrame = requestAnimationFrame(updateHole)
}

function trackAnimation(event) {
  const target = event.target
  const player = props.player
  if (!(target instanceof Element) || !player ||
    !(target === player || target.contains(player) || target.matches('.topNav, .tabBar, .sideNav'))) return

  collectAnimations(target)
  scheduleUpdate()
}

function collectAnimations(target) {
  for (const animation of target.getAnimations()) {
    if (animation.playState !== 'running' || animations.has(animation) || !Number.isFinite(animation.effect?.getComputedTiming().endTime)) continue
    animations.add(animation)
    const finish = () => {
      animations.delete(animation)
      scheduleUpdate()
    }
    animation.finished.then(finish, finish)
  }
}

// Track rendered geometry, including mini-player animations and fractional UI
// scales. A body-level shadow dims every stacking context without intercepting
// clicks or changing the player's own layout or stacking order.
function updateHole() {
  animationFrame = 0
  const player = props.player
  if (player?.isConnected) {
    // Layout changes also start WAAPI motion, which emits no CSS animation
    // events. Capture those animations on the scheduled layout measurement.
    collectAnimations(player)
    const rect = player.getBoundingClientRect()
    let { left, top, right, bottom } = rect
    for (let parent = player.parentElement; parent; parent = parent.parentElement) {
      collectAnimations(parent)
      const style = getComputedStyle(parent)
      if (/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) {
        const clip = parent.getBoundingClientRect()
        if (style.overflowX !== 'visible') {
          left = Math.max(left, clip.left)
          right = Math.min(right, clip.right)
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, clip.top)
          bottom = Math.min(bottom, clip.bottom)
        }
      }
    }
    // Keep the shadow anchored to the viewport when the player scrolls fully
    // off screen with the scroll mini player disabled.
    left = Math.max(0, Math.min(innerWidth, left))
    right = Math.max(0, Math.min(innerWidth, right))
    top = Math.max(0, Math.min(innerHeight, top))
    bottom = Math.max(0, Math.min(innerHeight, bottom))
    // Sticky navigation can cover the normal player. Hit-test the overlap so
    // mini/full-window players that render above that chrome remain bright.
    for (const chrome of document.querySelectorAll('.topNav, .tabBar, .sideNav')) {
      collectAnimations(chrome)
      const bounds = chrome.getBoundingClientRect()
      const overlapLeft = Math.max(left, bounds.left)
      const overlapRight = Math.min(right, bounds.right)
      const overlapTop = Math.max(top, bounds.top)
      const overlapBottom = Math.min(bottom, bounds.bottom)
      if (overlapRight <= overlapLeft || overlapBottom <= overlapTop) continue
      const foreground = document.elementFromPoint(
        (overlapLeft + overlapRight) / 2, (overlapTop + overlapBottom) / 2
      )
      if (!chrome.contains(foreground)) continue
      if (bounds.width >= bounds.height) {
        if (bounds.top < innerHeight - bounds.bottom) top = Math.max(top, bounds.bottom)
        else bottom = Math.min(bottom, bounds.top)
      } else {
        if (bounds.left < innerWidth - bounds.right) left = Math.max(left, bounds.right)
        else right = Math.min(right, bounds.left)
      }
    }
    // Round the corners like the player's, except where a clipped edge cuts
    // straight through it. Dragging and resizing the mini player scales the
    // player and divides that scale out of its radii.
    const playerStyle = getComputedStyle(player)
    const scaleX = player.offsetWidth > 0 ? rect.width / player.offsetWidth : 1
    const scaleY = player.offsetHeight > 0 ? rect.height / player.offsetHeight : 1
    const getRadius = (corner, clipped) => {
      if (clipped) return '0px'
      const [x, y = x] = playerStyle[corner].split(' ').map(Number.parseFloat)
      return `${x * scaleX}px ${y * scaleY}px`
    }
    const clippedLeft = left - rect.left >= 1
    const clippedTop = top - rect.top >= 1
    const clippedRight = rect.right - right >= 1
    const clippedBottom = rect.bottom - bottom >= 1
    const nextStyle = {
      left: `${left}px`,
      top: `${top}px`,
      width: `${Math.max(0, right - left)}px`,
      height: `${Math.max(0, bottom - top)}px`,
      borderTopLeftRadius: getRadius('borderTopLeftRadius', clippedTop || clippedLeft),
      borderTopRightRadius: getRadius('borderTopRightRadius', clippedTop || clippedRight),
      borderBottomRightRadius: getRadius('borderBottomRightRadius', clippedBottom || clippedRight),
      borderBottomLeftRadius: getRadius('borderBottomLeftRadius', clippedBottom || clippedLeft),
    }
    if (Object.keys(nextStyle).some(key => nextStyle[key] !== holeStyle.value[key])) {
      holeStyle.value = nextStyle
    }
  }
  // Pausing does not settle Animation.finished, but no longer moves the hole.
  for (const animation of animations) {
    if (animation.playState !== 'running') animations.delete(animation)
  }
  if (animations.size > 0) scheduleUpdate()
}

/**
 * Observes what can move or clip the player. The player can mount after the
 * overlay, so this runs again whenever it changes.
 * @param {HTMLElement | null} player
 */
function observePlayer(player) {
  resizeObserver?.disconnect()
  mutationObserver?.disconnect()
  stopLayoutShiftTracking?.()
  stopLayoutShiftTracking = undefined
  resizeObserver = new ResizeObserver(scheduleUpdate)
  // Classes and styles of the player, its ancestors and the navigation can
  // move or clip the player, or hide the navigation without a transition.
  mutationObserver = new MutationObserver(scheduleUpdate)
  for (let element = player; element; element = element.parentElement) {
    resizeObserver.observe(element)
    mutationObserver.observe(element, { attributes: true, attributeFilter: ['class', 'style'] })
  }
  for (const chrome of document.querySelectorAll('.topNav, .tabBar, .sideNav')) {
    resizeObserver.observe(chrome)
    mutationObserver.observe(chrome, { attributes: true, attributeFilter: ['class', 'style'] })
  }
  // Content added or removed elsewhere can move the player without changing
  // its size. An intersection observer on the player notices the move, so
  // unrelated updates such as live chat rows do not measure it again.
  if (player) {
    stopLayoutShiftTracking = autoUpdate(player, overlay.value, scheduleUpdate, {
      ancestorScroll: false,
      ancestorResize: false,
      elementResize: false,
      layoutShift: true
    })
  }
  scheduleUpdate()
}

onMounted(() => {
  mounted = true
  observePlayer(props.player)
  window.addEventListener('scroll', scheduleUpdate, true)
  window.addEventListener('resize', scheduleUpdate)
  document.addEventListener('transitionrun', trackAnimation, true)
  document.addEventListener('animationstart', trackAnimation, true)
})
watch(() => props.player, (player) => {
  if (mounted) observePlayer(player)
})
onBeforeUnmount(() => {
  mounted = false
  cancelAnimationFrame(animationFrame)
  resizeObserver?.disconnect()
  mutationObserver?.disconnect()
  stopLayoutShiftTracking?.()
  animations.clear()
  window.removeEventListener('scroll', scheduleUpdate, true)
  window.removeEventListener('resize', scheduleUpdate)
  document.removeEventListener('transitionrun', trackAnimation, true)
  document.removeEventListener('animationstart', trackAnimation, true)
})
</script>

<style scoped src="./LightsOffOverlay.css" />
