/**
 * Maps items with bounded concurrency. After a mapper fails, no further items
 * start, and the returned promise rejects with the first error once the items
 * in flight have settled, so no mapper outlives the call.
 * @template T, U
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<U>} mapper
 * @returns {Promise<U[]>}
 * @throws {RangeError} If concurrency is not a positive integer
 */
export async function mapConcurrently(items, concurrency, mapper) {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be a positive integer')
  }

  const results = new Array(items.length)
  let nextIndex = 0
  /** @type {{ error: unknown } | null} */
  let failure = null

  const mapNext = async () => {
    while (failure === null && nextIndex < items.length) {
      const index = nextIndex++
      try {
        results[index] = await mapper(items[index], index)
      } catch (error) {
        failure ??= { error }
      }
    }
  }

  const workerCount = Math.min(concurrency, items.length)
  await Promise.all(Array.from({ length: workerCount }, mapNext))

  if (failure !== null) throw failure.error
  return results
}

/**
 * Creates a function that runs at most `concurrency` tasks at once. The others
 * wait for their turn. A task must not wait for another task of the same
 * function, which might never get its turn.
 * @param {number} concurrency
 * @returns {<T>(task: () => Promise<T>) => Promise<T>}
 */
export function limitConcurrency(concurrency) {
  let running = 0
  /** @type {(() => void)[]} */
  const waiting = []

  return async task => {
    if (running < concurrency) running++
    else await /** @type {Promise<void>} */ (new Promise(resolve => waiting.push(resolve)))

    try {
      return await task()
    } finally {
      const startNext = waiting.shift()
      if (startNext) startNext()
      else running--
    }
  }
}
