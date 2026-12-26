import { DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS } from '../../../constants.js'

/**
 * The saved quick playback speeds, or the defaults if none of them is valid.
 * @param {string} value the setting's JSON
 * @returns {readonly { id?: string, speed: number, name: string }[]}
 */
export function parseQuickPlaybackSpeedOptions(value) {
  try {
    const saved = JSON.parse(value || '[]')
    const options = (Array.isArray(saved) ? saved : [])
      .map(option => ({
        id: typeof option?.id === 'string' ? option.id : '',
        speed: Number.parseFloat(option?.speed),
        name: typeof option?.name === 'string' ? option.name : '',
      }))
      .filter(option => Number.isFinite(option.speed) && option.speed > 0)
    if (options.length > 0) return options
  } catch (error) {
    console.error('Failed to parse quick playback speed bar options:', error)
  }
  return DEFAULT_QUICK_PLAYBACK_SPEED_BAR_OPTIONS
}

/**
 * Labels a quick playback speed bar option the way the player shows it.
 * @param {number} speed
 * @param {string | undefined} name
 * @param {(key: string) => string} t
 */
export function getQuickPlaybackRateLabel(speed, name, t) {
  if (typeof name === 'string' && name.trim() !== '') {
    return name.trim()
  }

  if (Math.abs(speed - 1) < 0.01) {
    return t('Video.Player.Normal')
  }

  if (speed < 1) {
    return `${Math.round(speed * 100)}%`
  }

  return `${speed}x`
}
