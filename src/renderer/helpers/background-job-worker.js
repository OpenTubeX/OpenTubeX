import './polyfills.js'
import { executeBackgroundJob } from './background-job-operations.js'
import { receiveJobValue, sendJobValue } from './background-job-transfer.js'

const inputs = new Map()
self.addEventListener('message', async ({ data }) => {
  if (!data || !Number.isSafeInteger(data.id)) return
  try {
    if (data.type === 'value' || data.type === 'chunk') {
      if (!inputs.has(data.id)) inputs.set(data.id, {})
      receiveJobValue(inputs.get(data.id), data)
      return
    }
    if (data.type !== 'run') return
    const input = inputs.get(data.id)?.value
    inputs.delete(data.id)
    // Production Electron builds already ship this shared browser bundle. Load
    // it only when a cold player needs parsing, without adding another copy to
    // the worker. Development and web builds bundle youtubei.js and do not emit
    // it, so the operation imports its own copy there.
    if (process.env.IS_ELECTRON && process.env.NODE_ENV !== 'development' &&
        (data.operation === 'extractPlayer' || data.operation === 'processSubscriptionFeed') && !self.OpenTubeXYouTube) {
      self.importScripts(new URL('./youtubei.js', self.location.href).href)
    }
    const result = await executeBackgroundJob(data.operation, input)
    await sendJobValue(message => self.postMessage(message), data.id, result)
    self.postMessage({ type: 'done', id: data.id })
  } catch (error) {
    inputs.delete(data.id)
    self.postMessage({
      type: 'error',
      id: data.id,
      error: {
        name: error.name,
        message: error.message,
        details: error.name === 'SyncServerDataLossError' ? error.details : undefined,
      }
    })
  }
})
