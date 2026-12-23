import { ref } from 'vue'

const showDays = ref(false)

/** @param {boolean} value the "Show days in long durations" setting */
export function setShowDaysInDurations(value) {
  showDays.value = value
}

/**
 * This formats the duration of a video in seconds into a user friendly timestamp.
 * It will return strings like LIVE or UPCOMING, without making any changes
 * @param {string|number} lengthSeconds the video duration in seconds or the strings LIVE or UPCOMING
 * @returns {string} timestamp or LIVE or UPCOMING
 */
export function formatDurationAsTimestamp(lengthSeconds) {
  if (typeof lengthSeconds === 'string') {
    return lengthSeconds
  }

  // Media durations can include milliseconds; timestamps display whole seconds.
  lengthSeconds = Math.floor(lengthSeconds)

  // The player's time display does the same (see buildTimeString in the shaka-player patch).
  const days = showDays.value ? Math.floor(lengthSeconds / 86400) : 0
  const parts = [
    days,
    Math.floor((lengthSeconds - days * 86400) / 3600),
    Math.floor(lengthSeconds / 60) % 60,
    lengthSeconds % 60
  ]
  // Drop leading zero units but always keep minutes and seconds.
  while (parts.length > 2 && parts[0] === 0) {
    parts.shift()
  }

  return parts.map((part, index) => index === 0 ? part : String(part).padStart(2, '0')).join(':')
}
