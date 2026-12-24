import { createPlayer, type PlayerState } from './wallet'

/**
 * Web localStorage 持久化：防抖落盘 + 安全版本合并。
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
    const { energyLamps: _l, energyProgress: _p, mode: _m, ...rest } = data as Record<string, unknown>
    const merged = { ...fresh, ...rest } as PlayerState
    return {
      ...merged,
      cards: { ...(data.cards ?? {}) },
      // 老存档升级：首次接入黑科技道具系统时补发体验道具
      gadgets: data.gadgets ? { ...data.gadgets } : { ...fresh.gadgets },
      unlockedMachines: Array.isArray(data.unlockedMachines)
        ? data.unlockedMachines
        : fresh.unlockedMachines,
      activeMachine: data.activeMachine ?? fresh.activeMachine,
      goldenBallCharge:
        typeof data.goldenBallCharge === 'number' && Number.isFinite(data.goldenBallCharge)
          ? Math.max(0, data.goldenBallCharge)
          : fresh.goldenBallCharge,
      jackpotPool:
        typeof data.jackpotPool === 'number' && Number.isFinite(data.jackpotPool)
          ? Math.max(fresh.jackpotPool, data.jackpotPool)
          : fresh.jackpotPool,
      arcadeRunRecords: Array.isArray(data.arcadeRunRecords) ? data.arcadeRunRecords : [],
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
      // ignore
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
