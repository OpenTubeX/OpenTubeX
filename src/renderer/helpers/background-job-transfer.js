const CHUNK_SIZE = 256

/** Transfer large collections in bounded messages instead of one blocking clone. */
export async function sendJobValue(postMessage, id, value) {
  let deadline = performance.now() + 4
  async function send(path, value) {
    if (typeof value === 'string' && value.length > 65_536) {
      postMessage({ type: 'value', id, path, value: '' })
      for (let offset = 0; offset < value.length; offset += 65_536) {
        postMessage({ type: 'chunk', id, path, text: value.slice(offset, offset + 65_536) })
        await yieldIfNeeded()
      }
    } else if (Array.isArray(value)) {
      postMessage({ type: 'value', id, path, value: [] })
      for (let offset = 0; offset < value.length; offset += CHUNK_SIZE) {
        postMessage({ type: 'chunk', id, path, items: value.slice(offset, offset + CHUNK_SIZE) })
        await yieldIfNeeded()
      }
    } else if (value instanceof Date || value instanceof Blob) {
      postMessage({ type: 'value', id, path, value })
    } else if (value !== null && typeof value === 'object') {
      const keys = Object.keys(value)
      postMessage({ type: 'value', id, path, value: {} })
      if (path.length < 2 && keys.length <= CHUNK_SIZE) {
        for (const key of keys) await send([...path, key], value[key])
      } else {
        for (let offset = 0; offset < keys.length; offset += CHUNK_SIZE) {
          const entries = keys.slice(offset, offset + CHUNK_SIZE).map(key => [key, value[key]])
          postMessage({ type: 'chunk', id, path, entries })
          await yieldIfNeeded()
        }
      }
    } else {
      postMessage({ type: 'value', id, path, value })
    }
    await yieldIfNeeded()
  }
  async function yieldIfNeeded() {
    if (performance.now() < deadline) return
    await new Promise(resolve => setTimeout(resolve, 0))
    deadline = performance.now() + 4
  }
  await send([], value)
}

/** Reassemble a collection without interpreting application-controlled keys. */
export function receiveJobValue(state, message) {
  const path = ['value', ...message.path]
  const key = path.pop()
  let parent = state
  for (const step of path) parent = parent[step]
  if (message.type === 'value') defineValue(parent, key, message.value)
  else if (typeof message.text === 'string') parent[key] += message.text
  else if (message.items) parent[key].push(...message.items)
  else for (const [entryKey, value] of message.entries) defineValue(parent[key], entryKey, value)
}

function defineValue(target, key, value) {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true })
}
