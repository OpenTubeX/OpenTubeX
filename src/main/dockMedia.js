import { app, Menu } from 'electron'

import { IpcChannels } from '../constants'
import { getTrayMenuIcon } from './trayMenuIcons'

/**
 * Decide whether a renderer update represents newly started or resumed
 * playback rather than another publication of the current Media Session state.
 * @param {string} playbackState
 * @param {boolean} playbackStarted
 * @returns {boolean}
 */
export function shouldAdvanceDockMediaSequence(playbackState, playbackStarted) {
  return playbackState === 'playing' && playbackStarted === true
}

/**
 * Controls the media of the app's windows from the macOS Dock menu, the
 * Windows taskbar thumbnail toolbar and the tray menu.
 * @param {object} options
 * @param {(options?: object) => unknown} options.createWindow
 * @param {() => string} options.getIconPack
 * @param {() => void} options.refreshTrayMenu rebuilds the tray menu, which shows the media items too
 */
export function setupDockMedia({ createWindow, getIconPack, refreshTrayMenu }) {
  const sessions = new Map()
  const trackedWindowIds = new Set()
  let playSequence = 0
  let labels = {
    previous: 'Previous',
    play: 'Play',
    pause: 'Pause',
    next: 'Next',
    rewind: 'Rewind 10 seconds',
    forward: 'Forward 10 seconds',
    newWindow: 'New Window'
  }

  function getDockMediaSession() {
    const current = Array.from(sessions.values())
      .filter(({ manager }) => !manager.browserWindow.isDestroyed())
    const playingSessions = current.filter(({ playbackState }) => playbackState === 'playing')

    if (playingSessions.length > 0) {
      return playingSessions.reduce((latest, session) => (
        session.lastPlayedAt > latest.lastPlayedAt ? session : latest
      ))
    }

    const focusedSession = current.find(({ manager, hasMetadata }) => (
      hasMetadata && manager.browserWindow.isFocused()
    ))
    if (focusedSession) {
      return focusedSession
    }

    return current
      .filter(({ hasMetadata }) => hasMetadata)
      .sort((left, right) => right.updatedAt - left.updatedAt)[0] ?? null
  }

  /** @param {number} [windowId] Control this window's media instead of the app's current media. */
  function getMediaControlSession(windowId) {
    return windowId === undefined ? getDockMediaSession() : sessions.get(windowId) ?? null
  }

  function requestDockMediaAction(action, windowId, details) {
    const session = getMediaControlSession(windowId)
    if (!session || !session.actions.has(action)) {
      return
    }
    session.manager.bridge.send(IpcChannels.TABS_REQUEST_MEDIA_SESSION_ACTION, action, details)
  }

  function createMediaMenuItems(iconFor = () => undefined, windowId = undefined) {
    const session = getMediaControlSession(windowId)
    const actions = session?.actions ?? new Set()
    const toggleAction = session?.playbackState === 'playing' ? 'pause' : 'play'
    return [
      {
        label: labels.previous,
        icon: iconFor('backward-step'),
        enabled: actions.has('previoustrack'),
        click: () => requestDockMediaAction('previoustrack', windowId)
      },
      {
        label: toggleAction === 'pause' ? labels.pause : labels.play,
        icon: iconFor(toggleAction),
        enabled: actions.has(toggleAction),
        // Like the tab's play button, resume the video even when its tab is in the background.
        click: () => requestDockMediaAction(toggleAction, windowId, toggleAction === 'play' ? { allowBackground: true } : undefined)
      },
      {
        label: labels.next,
        icon: iconFor('forward-step'),
        enabled: actions.has('nexttrack'),
        click: () => requestDockMediaAction('nexttrack', windowId)
      }
    ]
  }

  const thumbarSignatures = new Map()
  let showTaskbarMediaButtons = true

  // The thumbnail toolbar in the Windows taskbar controls the media of its own window.
  function updateThumbarButtons() {
    if (process.platform !== 'win32') return
    const iconPack = getIconPack()
    for (const [windowId, { manager, actions }] of sessions) {
      const window = manager.browserWindow
      if (window.isDestroyed()) continue
      const iconFor = name => getTrayMenuIcon(name, iconPack)
      // Like the mobile mini player, skip 10 seconds instead of the player's seek interval.
      const seekItem = (action, label, icon) => ({
        label,
        icon: iconFor(icon),
        enabled: actions.has(action),
        click: () => requestDockMediaAction(action, windowId, { seekOffset: 10 })
      })
      const items = []
      // Without items, the buttons that a window already shows are removed.
      if (showTaskbarMediaButtons && (actions.has('play') || actions.has('pause'))) {
        const [previous, toggle, next] = createMediaMenuItems(iconFor, windowId)
        items.push(
          previous,
          seekItem('seekbackward', labels.rewind, 'rewind-10'),
          toggle,
          seekItem('seekforward', labels.forward, 'forward-10'),
          next
        )
      }
      const signature = JSON.stringify([iconPack, items.map(({ label, enabled }) => [label, enabled])])
      if (signature === thumbarSignatures.get(windowId)) continue
      if (items.length === 0 && !thumbarSignatures.has(windowId)) continue
      if (window.setThumbarButtons(items.map(({ label, icon, enabled, click }) => ({
        tooltip: label,
        icon,
        // Electron rejects the documented 'enabled' flag.
        flags: enabled ? [] : ['disabled'],
        click
      })))) {
        thumbarSignatures.set(windowId, signature)
      }
    }
  }

  let dockMenuSignature = null

  /** Rebuilds every menu that controls media: the tray menu, the thumbnail toolbars and the Dock menu. */
  function updateMenus() {
    refreshTrayMenu()
    updateThumbarButtons()
    if (process.platform !== 'darwin' || !app.dock) {
      return
    }

    const mediaItems = createMediaMenuItems()
    // Media sessions update with every state change of the player and window
    // focus, which mostly leave the menu unchanged.
    const signature = JSON.stringify([labels.newWindow, mediaItems.map(({ label, enabled }) => [label, enabled])])
    if (signature === dockMenuSignature) return
    dockMenuSignature = signature
    const dockMenu = Menu.buildFromTemplate([
      ...mediaItems,
      { type: 'separator' },
      {
        label: labels.newWindow,
        click: () => {
          createWindow({ replaceMainWindow: false })
        }
      }
    ])
    app.dock.setMenu(dockMenu)
  }

  function updateMediaSession(manager, state) {
    const windowId = manager.browserWindow.id
    const previous = sessions.get(windowId)
    const playbackState = ['playing', 'paused', 'none'].includes(state.playbackState)
      ? state.playbackState
      : 'none'
    const shouldAdvanceSequence = shouldAdvanceDockMediaSequence(
      playbackState,
      state.playbackStarted
    )
    sessions.set(windowId, {
      manager,
      playbackState,
      hasMetadata: state.hasMetadata === true,
      actions: new Set(Array.isArray(state.actions) ? state.actions : []),
      lastPlayedAt: shouldAdvanceSequence
        ? ++playSequence
        : previous?.lastPlayedAt ?? 0,
      updatedAt: Date.now()
    })

    if (!trackedWindowIds.has(windowId)) {
      trackedWindowIds.add(windowId)
      manager.browserWindow.on('focus', updateMenus)
      manager.browserWindow.once('closed', () => {
        sessions.delete(windowId)
        trackedWindowIds.delete(windowId)
        thumbarSignatures.delete(windowId)
        updateMenus()
      })
    }
    updateMenus()
  }

  return {
    createMediaMenuItems,
    updateMediaSession,
    updateMenus,
    /** @param {unknown} value */
    setShowTaskbarMediaButtons(value) {
      showTaskbarMediaButtons = value !== false
    },
    updateThumbarButtons,
    getNewWindowLabel: () => labels.newWindow,
    /** @param {(key: string) => string} t */
    translate(t) {
      labels = {
        previous: t('Video.Previous'),
        play: t('Video.Player.Scroll Mini Player.Play'),
        pause: t('Video.Player.Scroll Mini Player.Pause'),
        next: t('Video.Next'),
        rewind: t('Video.Player.Scroll Mini Player.Rewind 10 seconds'),
        forward: t('Video.Player.Scroll Mini Player.Forward 10 seconds'),
        newWindow: t('New Window')
      }
      updateMenus()
    },
  }
}
