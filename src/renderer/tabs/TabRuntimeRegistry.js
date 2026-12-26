const runtimes = new Map()

function getOrCreateRuntime(tabId) {
  let runtime = runtimes.get(tabId)
  if (runtime) {
    return runtime
  }

  runtime = {
    root: null,
    mountedRevision: 0,
    mountSucceeded: false,
    mountWaiters: new Set()
  }
  runtimes.set(tabId, runtime)
  return runtime
}

/**
 * Registry for non-serializable logical-tab renderer state.
 */
export const tabRuntimeRegistry = {
  registerRoot(tabId, root) {
    const runtime = getOrCreateRuntime(tabId)
    runtime.root = root

    return () => {
      if (runtime.root === root) {
        runtime.root = null
      }
    }
  },

  getRoot(tabId) {
    return runtimes.get(tabId)?.root ?? null
  },

  settleMount(tabId, mountRevision, succeeded) {
    const runtime = getOrCreateRuntime(tabId)
    if (mountRevision < runtime.mountedRevision) return

    runtime.mountedRevision = mountRevision
    runtime.mountSucceeded = succeeded
    for (const waiter of runtime.mountWaiters) {
      if (waiter.mountRevision <= mountRevision) {
        runtime.mountWaiters.delete(waiter)
        waiter.resolve(succeeded)
      }
    }
  },

  waitForMount(tabId, mountRevision) {
    const runtime = getOrCreateRuntime(tabId)
    if (runtime.mountedRevision >= mountRevision) {
      return Promise.resolve(runtime.mountSucceeded)
    }

    return new Promise(resolve => {
      runtime.mountWaiters.add({ mountRevision, resolve })
    })
  },

  dispose(tabId) {
    const runtime = runtimes.get(tabId)
    if (!runtime) {
      return
    }

    for (const waiter of runtime.mountWaiters) {
      waiter.resolve(false)
    }
    runtime.mountWaiters.clear()
    runtimes.delete(tabId)
  }
}
