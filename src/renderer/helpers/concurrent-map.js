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
 * Slots that let at most `count` tasks run at once. The others wait in order.
 * @param {number} count
 */
export function createSlots(count) {
  let free = count
  /** @type {(() => void)[]} */
  const waiting = []

  /** @returns {Promise<void>} */
  const acquire = () => new Promise(resolve => {
    if (free > 0) {
      free--
      resolve()
    } else {
      waiting.push(resolve)
    }
  })
  const release = () => {
    const startNext = waiting.shift()
    if (startNext) startNext()
    else free++
  }

  return {
    /**
     * Runs a task in a slot.
     * @template T
     * @param {() => Promise<T>} task
     * @returns {Promise<T>}
     */
    async run(task) {
      await acquire()
      try {
        return await task()
      } finally {
        release()
      }
    },
    /**
     * Gives the slot of the task that calls this to others while `task` runs.
     * @template T
     * @param {() => Promise<T>} task
     * @returns {Promise<T>}
     */
    async runWithoutSlot(task) {
      release()
      try {
        return await task()
      } finally {
        await acquire()
      }
    }
  }
}
