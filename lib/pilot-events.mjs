// Consume onPilotDispatch lifecycle events from dsh2agy-native-panels event bus.
// Never scans agy-dsh-pilot or GemLatch internal directories.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function resolveNativePanelsDataDir(env = process.env) {
  const custom = String(env.AGY_NATIVE_PANELS_DATA_DIR || '').trim()
  if (custom) return path.resolve(custom)
  return path.join(env.USERPROFILE || env.HOME || os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh2agy-native-panels')
}

function readEventBridge(panelDataDir) {
  const file = path.join(panelDataDir, 'event-bridge.json')
  try {
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const url = String(parsed?.url || '').trim().replace(/\/+$/, '')
    const token = String(parsed?.token || '').trim()
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url) || token.length < 16) return null
    return { url, token }
  } catch {
    return null
  }
}

function readEventsStateFile(panelDataDir) {
  const file = path.join(panelDataDir, 'events-state.json')
  try {
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const entry = parsed?.events?.onPilotDispatch || parsed?.onPilotDispatch
    if (!entry || typeof entry !== 'object') return null
    const ev = entry.event && typeof entry.event === 'object' ? entry.event : entry
    const payload = ev.payload && typeof ev.payload === 'object' ? ev.payload : ev
    return {
      ...payload,
      updatedAtMs: Number(ev.updatedAtMs ?? entry.updatedAtMs ?? payload.updatedAtMs) || 0,
    }
  } catch {
    return null
  }
}

function formatStatus({ active = false, activeCount = 0, via = 'standalone', selectedRole = 'default', catSkinAvailable = false, linkedSkinAutoSwitch = true } = {}) {
  const isLinkedActive = Boolean(active && activeCount > 0)
  const shouldOverride = Boolean(isLinkedActive && linkedSkinAutoSwitch && selectedRole === 'default' && catSkinAvailable)
  return {
    ok: true,
    via,
    active: isLinkedActive,
    activeCount: Math.max(0, Number(activeCount) || 0),
    selectedRole,
    linkedSkinAutoSwitch: linkedSkinAutoSwitch !== false,
    overrideRoleId: shouldOverride ? 'cat_ride_jiang' : null,
    overrideUrl: shouldOverride ? '/xiaojiang/role-image.webp?id=cat_ride_jiang' : null,
  }
}

export async function readPilotDispatchFromPanelBus({
  selectedRole = 'default',
  catSkinAvailable = false,
  linkedSkinAutoSwitch = true,
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = 800,
} = {}) {
  if (!linkedSkinAutoSwitch || selectedRole !== 'default' || !catSkinAvailable) {
    return formatStatus({ active: false, activeCount: 0, via: 'disabled', selectedRole, catSkinAvailable, linkedSkinAutoSwitch })
  }
  const panelDataDir = resolveNativePanelsDataDir(env)
  const bridge = readEventBridge(panelDataDir)
  if (bridge && typeof fetchImpl === 'function') {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    try {
      const res = await fetchImpl(`${bridge.url}/api/events/onPilotDispatch`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${bridge.token}` },
        signal: ctrl.signal,
      })
      if (res.ok) {
        const json = await res.json()
        const payload = json?.event?.payload || json?.payload || null
        if (payload && typeof payload === 'object') {
          const updatedAtMs = Number(json?.event?.updatedAtMs ?? payload.updatedAtMs) || 0
          const stale = updatedAtMs > 0 && Date.now() - updatedAtMs > 6 * 3600 * 1000
          return formatStatus({
            active: !stale && Boolean(payload.active),
            activeCount: stale ? 0 : (Number(payload.activeCount) || (payload.active ? 1 : 0)),
            via: 'panel-event-bus',
            selectedRole,
            catSkinAvailable,
            linkedSkinAutoSwitch,
          })
        }
        return formatStatus({ active: false, activeCount: 0, via: 'panel-event-bus', selectedRole, catSkinAvailable, linkedSkinAutoSwitch })
      }
    } catch {
      // Fall through to persisted events-state.json snapshot.
    } finally {
      clearTimeout(timer)
    }
  }
  const disk = readEventsStateFile(panelDataDir)
  if (disk) {
    const stale = disk.updatedAtMs && Date.now() - Number(disk.updatedAtMs) > 6 * 3600 * 1000
    return formatStatus({
      active: !stale && Boolean(disk.active),
      activeCount: stale ? 0 : (Number(disk.activeCount) || (disk.active ? 1 : 0)),
      via: 'panel-event-state',
      selectedRole,
      catSkinAvailable,
      linkedSkinAutoSwitch,
    })
  }
  return formatStatus({ active: false, activeCount: 0, via: 'standalone', selectedRole, catSkinAvailable, linkedSkinAutoSwitch })
}
