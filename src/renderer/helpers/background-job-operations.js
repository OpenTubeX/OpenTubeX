import { mergeHistory, applyRemoteHistoryChanges, updateHistorySnapshot } from './sync-history-merge.js'
import * as privacy from './sync-server-privacy-crypto.js'
import { createUnifiedBackup, readUnifiedBackup } from './unifiedBackup.js'
import { readNewPipeBackup } from './import/newpipe.js'

export async function executeBackgroundJob(operation, input) {
  switch (operation) {
    case 'extractPlayer': {
      const { Player } = globalThis.OpenTubeXYouTube ?? await import('youtubei.js')
      const player = await Player.create(undefined, async () => new Response(input.source), undefined, input.playerId)
      return { signature_timestamp: player.signature_timestamp, data: player.data }
    }
    case 'mergeHistory': return mergeHistory(input)
    case 'updateHistorySnapshot': return updateHistorySnapshot(input)
    case 'applyRemoteHistoryChanges': return applyRemoteHistoryChanges(input)
    case 'encryptSyncDocument': return privacy.encryptSyncDocument(input.data, input.exportedKey, input.salt, input.context, input.options)
    case 'decryptSyncDocument': return privacy.decryptSyncDocument(input.payload, input.exportedKey, input.context)
    case 'decryptLegacySyncDocument': return privacy.decryptLegacySyncDocument(input.payload, input.exportedKey)
    case 'createUnifiedBackup': return createUnifiedBackup(input)
    case 'readUnifiedBackup': return readUnifiedBackup(input)
    case 'readNewPipeBackup': return readNewPipeBackup(input)
    case 'stringify': return JSON.stringify(input.value)
    case 'clone': return structuredClone(input.value)
    // Only Capacitor runs this in a worker. Electron parses feeds in its
    // utility process, and its worker cannot load the shared youtubei.js.
    case 'processSubscriptionFeed': {
      const { processSubscriptionFeed } = await import('../../subscriptionFeedProcessing.js')
      if (input.file === undefined) return processSubscriptionFeed(input)
      // A closed-app result on Android, whose large response only this worker reads
      const { readAndroidSubscriptionRefreshPayload } = await import('./androidSubscriptionRefreshPayload.js')
      const { file, ...options } = input
      const payload = await readAndroidSubscriptionRefreshPayload(file.url, file.id)
      if (payload === null) return { replaced: true }
      const backgroundFormat = payload?.backgroundFormat
      if (backgroundFormat === 'entries') return { entries: payload.entries, backgroundFormat }
      return { ...processSubscriptionFeed({ ...options, payload }), backgroundFormat }
    }
    default: throw new Error('Unknown background operation')
  }
}
