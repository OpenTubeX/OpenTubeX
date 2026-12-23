import { isMobileWeb, usesMobilePlayer } from './mobilePlayer.js'

// Buttons at the end of the player's control bar. Phones always use the
// compact layout, which never shows the desktop-only buttons. Capacitor tablets
// and TVs use the full control bar, which also shows the app-only buttons.
// The chapters button stays next to the time, wherever it is in the order.
export const CONTROL_BAR_BUTTON_DEFINITIONS = Object.freeze([
  { id: 'chapters', labelKey: 'Chapters.Chapters', icon: ['fas', 'list'] },
  { id: 'quality', labelKey: 'Settings.Interface Customizer.Resolution', icon: ['fas', 'sliders'], desktopOnly: true },
  { id: 'audioTracks', labelKey: 'Video.Player.Audio Tracks', icon: ['fas', 'podcast'], desktopOnly: true },
  { id: 'playbackRate', labelKey: 'Settings.Player Settings.Playback Speed', icon: ['fas', 'gauge'], desktopOnly: true },
  { id: 'loop', labelKey: 'Settings.Interface Customizer.Loop', icon: ['fas', 'retweet'], desktopOnly: true },
  { id: 'screenshot', labelKey: 'Video.Player.Take Screenshot', icon: ['fas', 'camera'], desktopOnly: true },
  { id: 'timestampNote', labelKey: 'Video.Player.Timestamp Notes.Take Note', icon: ['fas', 'note-sticky'], desktopOnly: true },
  // Phones can add it too, for marking moments without opening the menu
  { id: 'timestampMarker', labelKey: 'Video.Player.Timestamp Notes.Add Marker', icon: ['fas', 'flag'] },
  { id: 'autoplay', labelKey: 'Video.Autoplay', icon: ['fas', 'autoplay'], desktopOnly: true },
  { id: 'hideVideo', labelKey: 'Video.Player.Hide Video', icon: ['fas', 'video-slash'], desktopOnly: true },
  { id: 'captions', labelKey: 'Settings.Player Settings.Caption Appearance.Captions', icon: ['fas', 'closed-captioning'] },
  { id: 'menu', labelKey: 'Settings.Interface Customizer.Player Menu', icon: ['fas', 'gear'], required: true },
  { id: 'pictureInPicture', labelKey: 'Settings.Player Settings.Default Viewing Mode.Picture in Picture', icon: ['fas', 'picture-in-picture'] },
  { id: 'theatreMode', labelKey: 'Video.Player.Theatre Mode', icon: ['fas', 'theatre-mode'], desktopOnly: true },
  { id: 'fullWindow', labelKey: 'Video.Player.Full Window', icon: ['fas', 'full-window'], desktopOnly: true },
  // Only in fullscreen, while its Player Controls setting is on
  { id: 'rotateScreen', labelKey: 'Video.Player.Rotate Screen', icon: ['fas', 'screen-rotation'], appOnly: true },
  { id: 'fullscreen', labelKey: 'Settings.Interface Customizer.Fullscreen', icon: ['fas', 'fullscreen'] },
])

const IS_APP = !!process.env.IS_CAPACITOR

/**
 * @param {boolean} mobile
 * @param {boolean} web whether the mobile player runs in a browser
 */
export function getControlBarButtonDefinitions(mobile = usesMobilePlayer, web = isMobileWeb) {
  return CONTROL_BAR_BUTTON_DEFINITIONS.filter(({ desktopOnly, appOnly }) => mobile ? !desktopOnly && !(web && appOnly) : !appOnly)
}

/**
 * Matches the layout each platform had before the buttons were customizable.
 * Mobile browsers show the apps' order, see getShownControlBarButtons().
 * @param {boolean} app
 * @param {boolean} mobileWeb
 */
export function getDefaultControlBarButtons(app = IS_APP, mobileWeb = isMobileWeb) {
  return app
    ? ['chapters', 'captions', 'pictureInPicture', 'menu', 'rotateScreen', 'fullscreen']
    : ['chapters', 'screenshot', 'autoplay', 'captions', ...(mobileWeb ? ['pictureInPicture', 'menu'] : ['menu', 'pictureInPicture']), 'theatreMode', 'fullWindow', 'fullscreen']
}

export const DEFAULT_CONTROL_BAR_BUTTONS = Object.freeze(getDefaultControlBarButtons())
const SHOWN_CONTROL_BAR_BUTTONS = getControlBarButtonDefinitions().map(({ id }) => id)

/**
 * Buttons of the full control bar that are not on it, which the player menu
 * offers instead. Capacitor tablets and TVs also use the full control bar,
 * although their customizer only offers the compact buttons, so the
 * desktop-only buttons that they support stay reachable this way.
 * @param {string[]} controlBarButtons
 * @param {boolean} capacitor
 */
export function getRemovedControlBarButtons(controlBarButtons, capacitor = IS_APP) {
  return CONTROL_BAR_BUTTON_DEFINITIONS
    .filter(({ id, appOnly }) => !controlBarButtons.includes(id) && (capacitor ? id !== 'fullWindow' : !appOnly))
    .map(({ id }) => id)
}

/**
 * Removed control bar buttons that the Interface Customizer previews in the
 * player menu, in their definition order. Captions have their own menu entry,
 * and fullscreen has none. On Capacitor, phones use the compact menu, which
 * always has autoplay but no theatre mode, and tablets and TVs only show theatre
 * mode in wide players, so the preview leaves it out there.
 * @param {string[]} controlBarButtons
 * @param {boolean} capacitor
 */
export function getPreviewMenuControlBarButtons(controlBarButtons, capacitor = IS_APP) {
  return getRemovedControlBarButtons(controlBarButtons, capacitor)
    .filter(id => id !== 'captions' && id !== 'fullscreen' && !(capacitor && id === 'theatreMode'))
}

/**
 * Removes unknown and duplicate buttons while preserving the selected order.
 * The player menu holds every other control, so it is always kept.
 * Mobile browsers can request the desktop site, which shares their settings,
 * so they keep the buttons that only the desktop player shows.
 * @param {unknown} value
 * @param {boolean} app
 */
export function normalizeControlBarButtons(value, app = IS_APP) {
  if (!Array.isArray(value)) return getDefaultControlBarButtons(app)
  const ids = new Set(getControlBarButtonDefinitions(app, false).map(({ id }) => id))
  const buttons = [...new Set(value.filter(id => ids.has(id)))]
  return buttons.includes('menu') ? buttons : [...buttons, 'menu']
}

/**
 * The saved buttons that this player can show.
 * @param {unknown} saved
 * @param {string[]} definitions
 */
export function getShownControlBarButtons(saved, definitions = SHOWN_CONTROL_BAR_BUTTONS) {
  return normalizeControlBarButtons(saved).filter(id => definitions.includes(id))
}

/**
 * Saves an edit of the shown buttons without moving or losing the others.
 * @param {unknown} saved
 * @param {string[]} shown
 * @param {string[]} definitions
 */
export function replaceShownControlBarButtons(saved, shown, definitions = SHOWN_CONTROL_BAR_BUTTONS) {
  const remaining = [...shown]
  const buttons = normalizeControlBarButtons(saved)
    .filter(id => !definitions.includes(id) || shown.includes(id))
    .map(id => definitions.includes(id) ? remaining.shift() : id)
  return [...buttons, ...remaining]
}
