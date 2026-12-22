import { createPlayer, type PlayerState } from './wallet'

/**
 * Web localStorage 持久化：防抖落盘 + 安全版本合并。
 * 兼容 SSR / Node 测试环境（无 localStorage 时静默降级）。
 */

const KEY = 'pinball:player:v1'
const SAVE_DEBOUNCE_MS = 450

let saveTimer: ReturnType<typeof setTimeout> | null = null

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    // 隐私模式或禁用存储
  }
  return null
}

export function loadPlayer(): PlayerState {
  try {
    const storage = getStorage()
    if (!storage) return createPlayer()
    const raw = storage.getItem(KEY)
    if (!raw) return createPlayer()
    const data = JSON.parse(raw) as Partial<PlayerState>
    if (!data || data.version !== 1) return createPlayer()
    const fresh = createPlayer()
    const { energyLamps: _l, energyProgress: _p, ...rest } = data as Record<string, unknown>
    const merged = { ...fresh, ...rest } as PlayerState
    return {
      ...merged,
      cards: { ...(data.cards ?? {}) },
      unlockedSkins: Array.isArray(data.unlockedSkins) ? data.unlockedSkins : fresh.unlockedSkins,
      activeSkin: data.activeSkin ?? fresh.activeSkin,
      dailyMissions: { ...fresh.dailyMissions, ...(data.dailyMissions ?? {}) },
      achievements: { ...fresh.achievements, ...(data.achievements ?? {}) },
      stats: { ...fresh.stats, ...(data.stats ?? {}) }
    }
  } catch {
    return createPlayer()
  }
}

export function savePlayer(p: PlayerState): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    try {
      getStorage()?.setItem(KEY, JSON.stringify(p))
    } catch {
      // 存储满时静默忽略
    }
  }, SAVE_DEBOUNCE_MS)
}

export function flushPlayer(p: PlayerState): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  try {
    getStorage()?.setItem(KEY, JSON.stringify(p))
  } catch {
    // ignore
  }
}

export function clearPlayer(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  try {
    getStorage()?.removeItem(KEY)
  } catch {
    // ignore
  }
}
