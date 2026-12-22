import { readFileSync } from 'node:fs'
import { compileFunction } from 'node:vm'
import * as channels from '../../src/renderer/helpers/watchStatsChannels.js'

const source = readFileSync(new URL('../../src/renderer/helpers/sync-watch-stats.js', import.meta.url), 'utf8')
const compiled = compileFunction(
  source.replace(/^import .*\n/gm, '').replaceAll('export ', '') +
    '\nreturn { createWatchStatsReset, containsWatchStatsDevice, mergeWatchStats, replaceWatchStatsDevice, syncWatchStats, persistUploadedWatchStatsReset, savedWatchStatsReset, watchStatsDeviceDays, watchSecondsForDevice, watchChannelsForDevice, limitWatchSecondsByDate }',
  ['DBWatchStatsHandlers', 'getCurrentSyncServerDeviceInfo', ...Object.keys(channels)]
)

export function createWatchStatsHelpers(DBWatchStatsHandlers, getCurrentSyncServerDeviceInfo) {
  return compiled(DBWatchStatsHandlers, getCurrentSyncServerDeviceInfo, ...Object.values(channels))
}
