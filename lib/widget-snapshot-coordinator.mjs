// 控制面板首屏快照：短时缓存、过期后台刷新、写后立即失效，并保证所有写操作串行。
export const DEFAULT_WIDGET_SNAPSHOT_TTL_MS = 10000

export function createWidgetSnapshotCoordinator({ build, ttlMs = DEFAULT_WIDGET_SNAPSHOT_TTL_MS, now = Date.now, onBackgroundError = (err) => console.error('[whale-mcp] background widget refresh error:', err?.message || err), maxRefreshAttempts = 8 } = {}) {
  if (typeof build !== 'function') throw new TypeError('build must be a function')
  let snapshot = null
  let flight = null
  let refreshToken = 0
  let version = 0
  let activeMutations = 0
  let writeTail = Promise.resolve()

  function invalidate() {
    version += 1
    snapshot = null
    flight = null
  }

  async function waitForIdle() {
    while (activeMutations > 0) await writeTail.catch(() => {})
  }

  async function runMutation(task) {
    if (typeof task !== 'function') throw new TypeError('task must be a function')
    activeMutations += 1
    invalidate()
    let release
    const previous = writeTail
    writeTail = new Promise((resolve) => { release = resolve })
    try {
      await previous.catch(() => {})
      return await task()
    } finally {
      activeMutations -= 1
      invalidate()
      release()
    }
  }

  function startRefresh(forceRefresh = false) {
    const ownToken = ++refreshToken
    let refreshFlight
    refreshFlight = (async () => {
      let force = forceRefresh
      for (let attempt = 0; attempt < maxRefreshAttempts; attempt += 1) {
        await waitForIdle()
        const versionAtStart = version
        const result = await build({ refresh: force })
        // 只有当前仍有效的刷新才有资格写回；被写操作作废的旧响应不得覆盖新快照。
        if (activeMutations === 0 && versionAtStart === version) {
          if (ownToken === refreshToken) snapshot = { result, storedAt: now(), version: versionAtStart }
          return result
        }
        // 已有更新的刷新接手时让位，旧响应既不回写也不继续重试。
        if (ownToken !== refreshToken) return result
        force = true
      }
      throw new Error('挂件数据在刷新期间持续变化，请稍后重试')
    })().finally(() => {
      if (flight === refreshFlight) flight = null
    })
    flight = refreshFlight
    return refreshFlight
  }

  function handle(args = {}) {
    if (args?.refresh === true) {
      invalidate()
      return startRefresh(true)
    }
    if (snapshot && snapshot.version === version) {
      const age = now() - snapshot.storedAt
      if (age < ttlMs) return Promise.resolve(snapshot.result)
      if (!flight) {
        void startRefresh(false).catch((err) => { try { onBackgroundError(err) } catch {} })
      }
      return Promise.resolve(snapshot.result)
    }
    if (flight) return flight
    return startRefresh(false)
  }

  return { handle, runMutation, invalidate, waitForIdle }
}
