// @ts-check
// Passes the shared code's toasts to the app. Their functions stay here, and
// the app calls them by the toast's ID.
import store from '../../renderer/store/index'
import { isImportantToast } from '../../renderer/helpers/toastImportance'
import { markToastListenerReady, ToastEventBus } from '../../renderer/helpers/utils'
import { emit } from '../transport.js'
import { iconName } from './app.js'

const DEFAULT_TIME_MS = 3000

let nextToast = 1
/** @type {Map<number, { detail: any, close: () => void }>} */
const toasts = new Map()

/** @param {any} detail see `ToastOptions` in helpers/utils.js */
function open(detail) {
  const { message, abortSignal, image, avatar, icon, buttons, buttonAction, verticalButtons, dismissible, dismissOnAction, onClose } = detail
  if (abortSignal?.aborted || (store.getters.getOnlyShowImportantToasts && !isImportantToast(detail))) {
    onClose?.()
    return
  }
  const id = nextToast++
  const time = detail.time ?? DEFAULT_TIME_MS
  const openedAt = Date.now()
  const text = () => typeof message === 'function'
    ? message({ elapsedMs: Date.now() - openedAt, remainingMs: Math.max(0, time - (Date.now() - openedAt)) })
    : message
  const ticking = typeof message === 'function'
    ? setInterval(() => emit('toastMessage', { id, message: String(text()) }), 1000)
    : null
  const dismiss = () => emit('toastDismiss', { id })
  abortSignal?.addEventListener('abort', dismiss, { once: true })
  toasts.set(id, {
    detail,
    close() {
      clearInterval(ticking ?? undefined)
      abortSignal?.removeEventListener('abort', dismiss)
      toasts.delete(id)
      onClose?.()
    },
  })
  emit('toast', {
    id,
    message: String(text()),
    // JSON has no Infinity. Without a time, the toast stays until it is dismissed.
    time: Number.isFinite(time) ? time : null,
    hasAction: typeof detail.action === 'function' || buttonAction != null,
    image: image ?? null,
    avatar: avatar === true,
    icon: iconName(icon),
    buttons: (buttons ?? []).map((/** @type {any} */ button) => ({
      label: button.label, icon: iconName(button.icon), primary: button.primary === true,
    })),
    verticalButtons: verticalButtons === true,
    dismissible: dismissible !== false,
    dismissOnAction: dismissOnAction !== false,
  })
}

export function startToasts() {
  ToastEventBus.addEventListener('toast-open', event => open(/** @type {CustomEvent} */ (event).detail))
  markToastListenerReady()
}

export const toastApi = {
  /** @param {{ id: number, button?: number | null }} input the button, or the toast itself without one */
  'shell.toastAction': ({ id, button }) => {
    const detail = toasts.get(id)?.detail
    if (!detail) return
    if (typeof button === 'number') detail.buttons[button]?.action?.()
    else if (detail.buttonAction === 'open-sync-settings') {
      store.commit('setSettingsWindowSection', 'sync')
      store.dispatch('showSettingsWindow')
    } else detail.action?.()
  },
  /** @param {{ id: number }} input */
  'shell.toastClosed': ({ id }) => toasts.get(id)?.close(),
}
