import { CONFIG, type CardDef, type MachineDef } from '../../config/config'
import type { SettleResult } from './types'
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

/** 积分换算唯一规则：仅按获得的弹珠数换算积分 */
export function calcWinPoints(winBalls: number, cfg: typeof CONFIG = CONFIG): number {
  if (winBalls <= 0) return 0
  return Math.max(1, Math.floor(winBalls / cfg.card.ballWinPointsDivisor))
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

  const totalBoost = opts.hitRateBoost && opts.hitRateBoost > 1 ? opts.hitRateBoost : 1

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

/** 根据倍数与机台稀有度微幅倍率加权抽卡（R/SR/SSR 仍保持高难度） */
export function drawCardForMult(
  rng: RNG,
  mult: number,
  pool: readonly CardDef[] = CONFIG.cardPool,
  machineRarityBoost = 1
): CardDef {
  const multBoost = mult >= 16 ? 1.35 : mult >= 10 ? 1.2 : mult >= 8 ? 1.1 : 1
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
  cfg: typeof CONFIG = CONFIG,
  customLit?: readonly number[],
  machine?: MachineDef
): SettleResult {
  const win = isWin(lane, mult, cfg, customLit, machine)
  if (!win) {
    return { isWin: false, winBalls: 0, winPoints: 0, totalPoints: 0, cards: 0, cardIds: [] }
  }

  const rarityBoost = machine?.cardRarityBoost ?? 1
  const winBalls = bet * mult
  const baseCards = Math.floor(winBalls / cfg.card.perCard)
  const cards =
    baseCards > 0
      ? Math.min(baseCards + (machine?.cardBonusDraw ?? 0), cfg.card.maxCardsPerRound)
      : 0
  const cardIds: string[] = []
  for (let i = 0; i < cards; i++) {
    const card = drawCardForMult(rng, mult, cfg.cardPool, rarityBoost)
    cardIds.push(card.id)
  }
  const winPoints = calcWinPoints(winBalls, cfg)
  return {
    isWin: true,
    winBalls,
    winPoints,
    totalPoints: winPoints,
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

/** NO.13 命运改装机：随机抽取 1 个 Roguelike 机械词条（兜底用） */
export function rollModifier(rng: RNG, cfg: typeof CONFIG = CONFIG) {
  const list = cfg.modifiers
  return list[Math.floor(rng() * list.length)]
}

/**
 * NO.13 命运改装机：3 选 1 改装抽牌（尽量保证 1 高危双刃剑 + 1 物理变异 + 1 技巧机关，
 * 且自动排除当前周期已持有的词条）。
 */
export function drawModifierChoices(
  rng: RNG,
  excludeIds: readonly string[] = [],
  cfg: typeof CONFIG = CONFIG
) {
  const excluded = new Set(excludeIds)
  const available = cfg.modifiers.filter((m) => !excluded.has(m.id))
  const categories = ['risk', 'physics', 'skill'] as const
  const picked: (typeof cfg.modifiers)[number][] = []

  for (const cat of categories) {
    const pool = available.filter((m) => m.category === cat && !picked.includes(m))
    if (pool.length > 0) {
      picked.push(pool[Math.floor(rng() * pool.length)])
    }
  }

  // 若某一分类被排除光，从剩余可用词条补足至 3 张
  const rest = available.filter((m) => !picked.includes(m))
  while (picked.length < 3 && rest.length > 0) {
    const idx = Math.floor(rng() * rest.length)
    picked.push(rest.splice(idx, 1)[0])
  }
  return picked
}

/** 从非弹跳钉候选池中随机抽取不重复的赏金电弧钉索引 */
export function pickBountyPegIndices(
  rng: RNG,
  candidateIndices: readonly number[],
  count: number
): number[] {
  const pool = [...candidateIndices]
  const picked: number[] = []
  while (picked.length < count && pool.length > 0) {
    const idx = Math.floor(rng() * pool.length)
    picked.push(pool.splice(idx, 1)[0])
  }
  picked.sort((a, b) => a - b)
  return picked
}
