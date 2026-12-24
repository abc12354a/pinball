import { CONFIG, type CardDef } from '../../config/config'
import type { GameMode, SettleResult } from './types'
import type { RNG } from './rng'

/**
 * 概率核心：纯函数，无副作用。
 * 与 scripts/simulate.ts 共用 —— 基础模式保持严格 RTP=0.83，
 * 并支持自定义亮灯集合（邻灯扩充/过载/FEVER）与临时偏磁增益（幸运偏磁贴/翻倍决胜球）。
 */

export function weightedPick(rng: RNG, weights: readonly number[]): number {
  let total = 0
  for (let i = 0; i < weights.length; i++) total += weights[i]
  let r = rng() * total
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]
    if (r < 0) return i
  }
  return weights.length - 1
}

export function rollMult(rng: RNG, cfg: typeof CONFIG = CONFIG): number {
  return cfg.mult.levels[weightedPick(rng, cfg.mult.weights)]
}

/** 重摇倍数道具专用：从 >= 4× 档位按原相对权重抽取 */
export function rollHighMult(rng: RNG, cfg: typeof CONFIG = CONFIG): number {
  const levels: number[] = []
  const weights: number[] = []
  for (let i = 0; i < cfg.mult.levels.length; i++) {
    if (cfg.mult.levels[i] >= 4) {
      levels.push(cfg.mult.levels[i])
      weights.push(cfg.mult.weights[i])
    }
  }
  return levels[weightedPick(rng, weights)]
}

export function litLanesOf(mult: number, cfg: typeof CONFIG = CONFIG): number[] {
  return cfg.lanes.litPatternByMult[mult] ?? []
}

export function isWin(
  lane: number,
  mult: number,
  cfg: typeof CONFIG = CONFIG,
  customLit?: readonly number[]
): boolean {
  const lit = customLit ?? litLanesOf(mult, cfg)
  return lit.indexOf(lane) >= 0
}

/** 寻找一个贴近当前亮灯轨的未亮相邻轨道（用于 FEVER / 邻灯扩充 / 过载加灯） */
export function pickAdjacentUnlitLane(
  lit: readonly number[],
  laneCount: number = CONFIG.board.laneCount
): number {
  const candidates: number[] = []
  for (const l of lit) {
    if (l - 1 >= 0 && lit.indexOf(l - 1) < 0 && candidates.indexOf(l - 1) < 0) {
      candidates.push(l - 1)
    }
    if (l + 1 < laneCount && lit.indexOf(l + 1) < 0 && candidates.indexOf(l + 1) < 0) {
      candidates.push(l + 1)
    }
  }
  if (candidates.length > 0) return candidates[0]
  for (let i = 0; i < laneCount; i++) {
    if (lit.indexOf(i) < 0) return i
  }
  return -1
}

export interface PickLaneOpts {
  mult: number
  power: number
  mode: GameMode
  /** 若提供，覆盖默认 W3 亮灯位（用于 FEVER / 道具加灯 / 翻倍局） */
  litLanesOverride?: readonly number[]
  /** 额外命中率倍率（幸运偏磁贴） */
  hitRateBoost?: number
  /** 强制固定命中率（翻倍博弈 50% 闪电局） */
  fixedWinChance?: number
}

export function pickLane(
  rng: RNG,
  opts: PickLaneOpts,
  cfg: typeof CONFIG = CONFIG
): number {
  const base = cfg.lanes.weights
  const n = base.length
  const lit = opts.litLanesOverride ? [...opts.litLanesOverride] : litLanesOf(opts.mult, cfg)
  const bias = cfg.lanes.powerBiasMax * (2 * opts.power - 1)
  const center = (n - 1) / 2

  const weights: number[] = new Array(n)
  let litTotal = 0
  let offTotal = 0
  for (let i = 0; i < n; i++) {
    const d = Math.abs(i - center) / center
    const w = base[i] * (1 + bias * (1 - d))
    weights[i] = w
    if (lit.indexOf(i) >= 0) litTotal += w
    else offTotal += w
  }

  if (opts.fixedWinChance !== undefined && lit.length > 0 && litTotal > 0) {
    return pickInGroup(rng, weights, lit, rng() < opts.fixedWinChance)
  }

  let totalBoost = 1
  if (opts.mode === 'card') totalBoost *= cfg.card.cardModeRateBoost
  if (opts.hitRateBoost && opts.hitRateBoost > 1) totalBoost *= opts.hitRateBoost

  if (totalBoost > 1 && lit.length > 0 && litTotal > 0) {
    const H = litTotal / (litTotal + offTotal)
    const boosted = Math.min(H * totalBoost, 0.95)
    return pickInGroup(rng, weights, lit, rng() < boosted)
  }
  return weightedPick(rng, weights)
}

function pickInGroup(rng: RNG, weights: number[], lit: number[], inLit: boolean): number {
  if (!inLit && offTotalOf(weights, lit) === 0) inLit = true
  let total = 0
  for (let i = 0; i < weights.length; i++) {
    if ((lit.indexOf(i) >= 0) === inLit) total += weights[i]
  }
  let r = rng() * total
  for (let i = 0; i < weights.length; i++) {
    if ((lit.indexOf(i) >= 0) !== inLit) continue
    r -= weights[i]
    if (r < 0) return i
  }
  return inLit ? lit[0] : 0
}

function offTotalOf(weights: number[], lit: number[]): number {
  let t = 0
  for (let i = 0; i < weights.length; i++) {
    if (lit.indexOf(i) < 0) t += weights[i]
  }
  return t
}

export function computeSettle(
  rng: RNG,
  bet: number,
  mult: number,
  lane: number,
  mode: GameMode,
  cfg: typeof CONFIG = CONFIG,
  customLit?: readonly number[]
): SettleResult {
  const win = isWin(lane, mult, cfg, customLit)
  if (!win) {
    return { isWin: false, winBalls: 0, cards: 0, cardIds: [] }
  }
  if (mode === 'card') {
    const count = 1 + Math.floor(rng() * cfg.card.cardModeMaxDraw)
    const cardIds: string[] = []
    for (let i = 0; i < count; i++) cardIds.push(drawCard(rng, cfg.cardPool).id)
    return { isWin: true, winBalls: 0, cards: count, cardIds }
  }
  const winBalls = bet * mult
  const cards = Math.min(Math.floor(winBalls / cfg.card.perCard), cfg.card.maxCardsPerRound)
  return { isWin: true, winBalls, cards, cardIds: [] }
}

export function drawCard(rng: RNG, pool: readonly CardDef[] = CONFIG.cardPool): CardDef {
  const idx = weightedPick(rng, pool.map((c) => c.weight))
  return pool[idx]
}

/** 抽取 3 个互不相同的盲盒免费投珠选项 */
export function drawMysteryStakes(rng: RNG, cfg: typeof CONFIG = CONFIG): number[] {
  const pool = [...cfg.mystery.stakePool]
  const picked: number[] = []
  while (picked.length < 3 && pool.length > 0) {
    const idx = Math.floor(rng() * pool.length)
    picked.push(pool.splice(idx, 1)[0])
  }
  return picked
}
