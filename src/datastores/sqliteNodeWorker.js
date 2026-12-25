// Runs the desktop library databases off the main process.
import { parentPort } from 'node:worker_threads'
import { createNodeSqliteDriver } from './sqliteNodeDriver.js'

const drivers = new Map()

function driver(filename, backupDirectory, kind) {
  let instance = drivers.get(filename)
  if (!instance) {
    instance = createNodeSqliteDriver(filename, backupDirectory, kind)
    drivers.set(filename, instance)
  }
  return instance
}

parentPort.on('message', async ({ id, method, filename, backupDirectory, kind, statements, transaction }) => {
  try {
    const target = driver(filename, backupDirectory, kind)
    const result = method === 'execute' ? await target.execute(statements, transaction) : await target[method](statements)
    if (method === 'drop' || method === 'close') drivers.delete(filename)
    parentPort.postMessage({ id, result })
  } catch (error) {
    parentPort.postMessage({ id, error: { message: error?.message ?? String(error), code: error?.code } })
  }
})
