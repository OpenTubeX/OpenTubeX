// @ts-check
import { cancelMetadataRepair, historyRepairState, metadataRepairBusy, repairCookiesConfigured, startHistoryRepair } from '../../renderer/helpers/historyRepair'
import { playlistRepairState, startPlaylistRepair } from '../../renderer/helpers/playlistRepair'
import { formatNumber, t } from '../format/text.js'

/** Above this many videos, YouTube may limit requests without the user's cookies. */
export const REPAIR_COOKIE_HINT_COUNT = 500

/** @param {string} phase */
function phaseText(phase) {
  switch (phase) {
    case 'waiting': return t('History.Repair Waiting')
    case 'retrying': return t('History.Repair Retrying')
    case 'finished': return t('History.Repair Finished')
    case 'stopped': return t('History.Repair Stopped')
    default: return t('History.Repair Checking')
  }
}

/**
 * The status card of a repair of missing titles, channels and lengths, null while there is none.
 * @param {'history' | 'playlists'} kind
 */
export function repairStatus(kind) {
  const state = kind === 'history' ? historyRepairState : playlistRepairState
  if (!state.started) return null
  const { checked, total, repaired, failed, running, phase, error } = state
  return {
    running,
    phase: phaseText(phase),
    progress: t('History.Repair Progress', { checked: formatNumber(checked), total: formatNumber(total), repaired: formatNumber(repaired), failed: formatNumber(failed) }),
    // The share is only known while entries are checked, not while the repair waits.
    fraction: running && phase !== 'checking' ? null : total > 0 ? checked / total : 0,
    error: error || null,
  }
}

export function repairOptions() {
  return { busy: metadataRepairBusy.value, cookies: Boolean(repairCookiesConfigured.value) }
}

export const repairApi = {
  /** @param {{ kind: 'history' | 'playlists', playlistIds?: string[], useCookies?: boolean }} input */
  'repair.start': ({ kind, playlistIds = [], useCookies = false }) => {
    if (metadataRepairBusy.value) return
    const cookies = useCookies && Boolean(repairCookiesConfigured.value)
    // Runs on its own, and reports through the status.
    if (kind === 'history') startHistoryRepair({ useCookies: cookies })
    else if (playlistIds.length > 0) startPlaylistRepair({ playlistIds: [...playlistIds], useCookies: cookies })
  },
  'repair.cancel': () => cancelMetadataRepair(),
  /** Closes the status card of a finished repair. @param {{ kind: 'history' | 'playlists' }} input */
  'repair.close': ({ kind }) => {
    const state = kind === 'history' ? historyRepairState : playlistRepairState
    if (!state.running) state.started = false
  },
}
