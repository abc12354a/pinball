import { CONFIG, type CardDef, type MachineDef } from '../../config/config'
import type { GameMode, SettleResult } from './types'
import type { RNG } from './rng'

/**
 * 概率核心：纯函数，无副作用。
 * 支持多机台差异化赔率（NO.04 均衡 / NO.07 狂暴高倍 / NO.09 集卡专机）与道具增益。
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

export function rollMult(
  rng: RNG,
  cfg: typeof CONFIG = CONFIG,
  machine?: MachineDef
): number {
  const levels = machine ? machine.multLevels : cfg.mult.levels
  const weights = machine ? machine.multWeights : cfg.mult.weights
  return levels[weightedPick(rng, weights)]
}

/** 重摇倍数道具专用：自动剔除当前机台最低档，保底中高倍 */
export function rollHighMult(
  rng: RNG,
  cfg: typeof CONFIG = CONFIG,
  machine?: MachineDef
): number {
  const srcLevels = machine ? machine.multLevels : cfg.mult.levels
  const srcWeights = machine ? machine.multWeights : cfg.mult.weights
  const minLevel = srcLevels[0]
  const levels: number[] = []
  const weights: number[] = []
  for (let i = 0; i < srcLevels.length; i++) {
    if (srcLevels[i] > minLevel) {
      levels.push(srcLevels[i])
      weights.push(srcWeights[i])
    }
  }
  return levels[weightedPick(rng, weights)]
}

export function litLanesOf(
  mult: number,
  cfg: typeof CONFIG = CONFIG,
  machine?: MachineDef
): number[] {
  const table = machine ? machine.litPatternByMult : cfg.lanes.litPatternByMult
  return table[mult] ?? []
}

export function isWin(
  lane: number,
  mult: number,
  cfg: typeof CONFIG = CONFIG,
  customLit?: readonly number[],
  machine?: MachineDef
): boolean {
  const lit = customLit ?? litLanesOf(mult, cfg, machine)
  return lit.indexOf(lane) >= 0
}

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
  litLanesOverride?: readonly number[]
  hitRateBoost?: number
  fixedWinChance?: number
  machine?: MachineDef
}

export function pickLane(
  rng: RNG,
  opts: PickLaneOpts,
  cfg: typeof CONFIG = CONFIG
): number {
  const base = cfg.lanes.weights
  const n = base.length
  const lit = opts.litLanesOverride
    ? [...opts.litLanesOverride]
    : litLanesOf(opts.mult, cfg, opts.machine)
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

/** 根据倍数与机台稀有度倍率加权抽卡 */
export function drawCardForMult(
  rng: RNG,
  mult: number,
  pool: readonly CardDef[] = CONFIG.cardPool,
  machineRarityBoost = 1
): CardDef {
  const multBoost = mult >= 10 ? 2.0 : mult >= 8 ? 1.6 : mult >= 6 ? 1.35 : 1
  const rareBoost = multBoost * machineRarityBoost
  if (rareBoost <= 1) return drawCard(rng, pool)
  const weights = pool.map((c) => (c.rarity === 'N' ? c.weight : c.weight * rareBoost))
  return pool[weightedPick(rng, weights)]
}

export function computeSettle(
  rng: RNG,
  bet: number,
  mult: number,
  lane: number,
  mode: GameMode,
  cfg: typeof CONFIG = CONFIG,
  customLit?: readonly number[],
  machine?: MachineDef
): SettleResult {
  const win = isWin(lane, mult, cfg, customLit, machine)
  if (!win) {
    return { isWin: false, winBalls: 0, winPoints: 0, totalPoints: 0, cards: 0, cardIds: [] }
  }

  const rarityBoost = machine?.cardRarityBoost ?? 1

  if (mode === 'card') {
    const baseMin = bet >= 30 ? 3 : bet >= 15 ? 2 : 1
    const rawCount = baseMin + (rng() < 0.5 ? 1 : 0) + (machine?.cardBonusDraw ?? 0)
    const count = Math.min(cfg.card.maxCardsPerRound, rawCount)
    const cardIds: string[] = []
    let cardPts = 0
    for (let i = 0; i < count; i++) {
      const card = drawCardForMult(rng, mult, cfg.cardPool, rarityBoost)
      cardIds.push(card.id)
      cardPts += card.points
    }
    const winPoints = Math.max(1, Math.floor((bet * mult) / cfg.card.cardWinPointsDivisor))
    return {
      isWin: true,
      winBalls: 0,
      winPoints,
      totalPoints: winPoints + cardPts,
      cards: count,
      cardIds
    }
  }

  const winBalls = bet * mult
  const cards = Math.min(Math.floor(winBalls / cfg.card.perCard), cfg.card.maxCardsPerRound)
  const cardIds: string[] = []
  let cardPts = 0
  for (let i = 0; i < cards; i++) {
    const card = drawCardForMult(rng, mult, cfg.cardPool, rarityBoost)
    cardIds.push(card.id)
    cardPts += card.points
  }
  const winPoints = Math.max(1, Math.floor(winBalls / cfg.card.ballWinPointsDivisor))
  return {
    isWin: true,
    winBalls,
    winPoints,
    totalPoints: winPoints + cardPts,
    cards,
    cardIds
  }
}

export function drawCard(rng: RNG, pool: readonly CardDef[] = CONFIG.cardPool): CardDef {
  const idx = weightedPick(rng, pool.map((c) => c.weight))
  return pool[idx]
}

export function drawMysteryStakes(rng: RNG, cfg: typeof CONFIG = CONFIG): number[] {
  const pool = [...cfg.mystery.stakePool]
  const picked: number[] = []
  while (picked.length < 3 && pool.length > 0) {
    const idx = Math.floor(rng() * pool.length)
    picked.push(pool.splice(idx, 1)[0])
  }
  return picked
}
