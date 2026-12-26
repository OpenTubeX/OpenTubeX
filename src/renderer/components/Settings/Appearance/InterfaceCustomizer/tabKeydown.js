import { nextTick } from 'vue'

/**
 * Selects and focuses the tab that an arrow key, Home or End moves to.
 * @param {KeyboardEvent} event
 * @param {{ id: string }[]} items
 * @param {string} selectedId
 * @param {(id: string) => void} select
 */
export async function handleTabKeydown(event, items, selectedId, select) {
  // Alt+Left and Alt+Right navigate back and forward
  if (event.altKey) return
  const index = items.findIndex(item => item.id === selectedId)
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
  const offsets = { ArrowLeft: rtl ? 1 : -1, ArrowRight: rtl ? -1 : 1 }
  let nextIndex
  if (event.key in offsets) {
    nextIndex = (index + offsets[event.key] + items.length) % items.length
  } else if (event.key === 'Home') {
    nextIndex = 0
  } else if (event.key === 'End') {
    nextIndex = items.length - 1
  } else {
    return
  }

  event.preventDefault()
  const tablist = event.currentTarget
  select(items[nextIndex].id)
  await nextTick()
  tablist.querySelector('[role="tab"][aria-selected="true"]')?.focus()
}
