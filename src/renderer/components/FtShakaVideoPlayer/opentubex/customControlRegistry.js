import shaka from 'shaka-player'

const { Controls: shakaControls } = shaka.ui

/** @typedef {typeof shaka.ui.Controls | typeof shaka.ui.OverflowMenu | typeof shaka.ui.ContextMenu} ElementRegistry */

// Shaka's UI element registries (Controls/OverflowMenu/ContextMenu) are
// process-global, so this state is shared by every player. Each entry
// re-applies one player's factories. The registries must not retain factories
// from disposed players, so a surviving player restores its own when a tab
// releases its controls.
/** @type {Set<() => void>} */
const liveCustomControlPlayers = new Set()
let configuringCustomPlayerControls = false

/**
 * Shaka's own controls that the player replaces, restored once no player needs
 * the replacements, as Shaka's default layout includes them.
 * @type {Map<string, shaka.extern.IUIElement.Factory>}
 */
const defaultShakaElementFactories = new Map([
  ['captions', { create: (rootElement, controls) => new shaka.ui.TextSelection(rootElement, controls) }],
  ['captions-size', { create: (rootElement, controls) => new shaka.ui.TextSize(rootElement, controls) }],
  ['captions-background-opacity', { create: (rootElement, controls) => new shaka.ui.TextBackgroundOpacity(rootElement, controls) }],
  ['captions-style-reset', { create: (rootElement, controls) => new shaka.ui.TextStyleResetButton(rootElement, controls) }],
  ['quality', { create: (rootElement, controls) => new shaka.ui.ResolutionSelection(rootElement, controls) }],
])

/** Whether some player is rebuilding its controls right now, which has to finish before another one starts. */
export function isRebuildingControls() {
  return configuringCustomPlayerControls
}

/**
 * The controls that one player registers with Shaka.
 *
 * A player that mounts later overwrites this player's factories with ones
 * bound to its own component instance. The registrations are remembered so they
 * can be re-applied before this player's own `ui.configure()` calls, which
 * rebuild every control element from the registries.
 */
export function createCustomControlRegistry() {
  /** @type {[ElementRegistry, string, shaka.extern.IUIElement.Factory][]} */
  const ownElementRegistrations = []
  /** @type {[string, shaka.extern.IUIElement.Factory][]} */
  const ownBigElementRegistrations = []

  // Whether this player's factories are in the shared registries, so that
  // teardown removes them exactly once.
  let registered = false

  /**
   * @param {ElementRegistry} registry
   * @param {string} name
   * @param {shaka.extern.IUIElement.Factory} factory
   */
  function registerOwnElement(registry, name, factory) {
    ownElementRegistrations.push([registry, name, factory])
    registry.registerElement(name, factory)
  }

  /**
   * @param {string} name
   * @param {shaka.extern.IUIElement.Factory} factory
   */
  function registerOwnBigElement(name, factory) {
    ownBigElementRegistrations.push([name, factory])
    shakaControls.registerBigElement(name, factory)
  }

  function reRegisterOwnElements() {
    for (const [registry, name, factory] of ownElementRegistrations) {
      registry.registerElement(name, factory)
    }
    for (const [name, factory] of ownBigElementRegistrations) {
      shakaControls.registerBigElement(name, factory)
    }
  }

  /** Call once every control is registered. */
  function activateOwnControls() {
    registered = true
    liveCustomControlPlayers.add(reRegisterOwnElements)
  }

  function hasOwnControls() {
    return registered
  }

  /**
   * Runs a rebuild of the controls with this player's factories.
   *
   * Custom controls call Vue render(), which can flush another player's
   * watchers during Shaka's rebuild. Restoring the registry and the entire
   * rebuild stay together so every control belongs to the right player.
   * @param {() => void} rebuild
   */
  function rebuildOwnControls(rebuild) {
    configuringCustomPlayerControls = true
    try {
      reRegisterOwnElements()
      rebuild()
    } finally {
      configuringCustomPlayerControls = false
    }
  }

  function releaseOwnControls() {
    if (!registered) return
    registered = false
    liveCustomControlPlayers.delete(reRegisterOwnElements)

    // Clear exactly what this instance registered, including optional controls.
    for (const [registry, name] of ownElementRegistrations) {
      registry.registerElement(name, defaultShakaElementFactories.get(name) ?? null)
    }
    for (const [name] of ownBigElementRegistrations) {
      shakaControls.registerBigElement(name, null)
    }
    ownElementRegistrations.length = 0
    ownBigElementRegistrations.length = 0

    // Reapply a survivor's factories synchronously so its next ui.configure()
    // never uses a disposed player's closures or a null factory.
    liveCustomControlPlayers.values().next().value?.()
  }

  return {
    registerOwnElement,
    registerOwnBigElement,
    activateOwnControls,
    hasOwnControls,
    rebuildOwnControls,
    releaseOwnControls,
  }
}
