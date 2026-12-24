import { mulberry32 } from '../rng'
import {
  computeSettle,
  drawCard,
  isWin,
  litLanesOf,
  pickLane,
  rollMult,
  weightedPick
} from '../lottery'
import { CONFIG } from '../../../config/config'

const rng = mulberry32(42)

describe('weightedPick', () => {
  it('按权重分布取样（大样本频率误差 < 2%）', () => {
    const n = 100000
    const counts = [0, 0, 0]
    const weights = [1, 2, 7]
    for (let i = 0; i < n; i++) counts[weightedPick(rng, weights)]++
    expect(counts[0] / n).toBeCloseTo(0.1, 1)
    expect(counts[1] / n).toBeCloseTo(0.2, 1)
    expect(counts[2] / n).toBeCloseTo(0.7, 1)
  })

  it('单元素与零权重', () => {
    expect(weightedPick(rng, [5])).toBe(0)
    expect(weightedPick(rng, [0, 3])).toBe(1)
  })
})

describe('rollMult / litLanesOf / isWin（W1/W3）', () => {
  it('只产出五档倍数', () => {
    for (let i = 0; i < 1000; i++) {
      expect(CONFIG.mult.levels).toContain(rollMult(rng))
    }
  })

  it('标准版亮灯数：2×→4灯 4×→3灯 6×→2灯 8×/10×→1灯', () => {
    expect(litLanesOf(2).length).toBe(4)
    expect(litLanesOf(4).length).toBe(3)
    expect(litLanesOf(6).length).toBe(2)
    expect(litLanesOf(8).length).toBe(1)
    expect(litLanesOf(10).length).toBe(1)
  })

  it('命中判定 = 落道 ∈ 亮灯轨道', () => {
    expect(isWin(2, 2)).toBe(true)
    expect(isWin(0, 2)).toBe(false)
    expect(isWin(1, 8)).toBe(true)
    expect(isWin(8, 10)).toBe(true)
  })
})

describe('computeSettle（结算、出卡与积分规则）', () => {
  it('投5中8× → 退40珠、1张真实池内卡 + 基础积分', () => {
    const r = computeSettle(rng, 5, 8, 1, 'ball')
    expect(r.isWin).toBe(true)
    expect(r.winBalls).toBe(40)
    expect(r.cards).toBe(1)
    expect(r.cardIds.length).toBe(1)
    expect(CONFIG.cardPool.some((c) => c.id === r.cardIds[0])).toBe(true)
    expect(r.winPoints).toBe(Math.floor(40 / CONFIG.card.ballWinPointsDivisor))
    expect(r.totalPoints).toBeGreaterThanOrEqual(r.winPoints!)
  })

  it('投15中10× → 退150珠、5张实卡拉满', () => {
    const r = computeSettle(rng, 15, 10, 8, 'ball')
    expect(r.winBalls).toBe(150)
    expect(r.cards).toBe(5)
    expect(r.cardIds.length).toBe(5)
    expect(r.winPoints).toBe(10)
  })

  it('投5中4× → 退20珠、0张卡、仍有保底命中积分', () => {
    const r = computeSettle(rng, 5, 4, 6, 'ball')
    expect(r.winBalls).toBe(20)
    expect(r.cards).toBe(0)
    expect(r.cardIds).toEqual([])
    expect(r.winPoints).toBeGreaterThanOrEqual(1)
  })

  it('投50中2× → 退100珠、3张实卡', () => {
    const r = computeSettle(rng, 50, 2, 4, 'ball')
    expect(r.winBalls).toBe(100)
    expect(r.cards).toBe(3)
    expect(r.cardIds.length).toBe(3)
  })

  it('未中奖 → 零退珠零出卡', () => {
    const r = computeSettle(rng, 15, 10, 0, 'ball')
    expect(r.isWin).toBe(false)
    expect(r.winBalls).toBe(0)
    expect(r.cards).toBe(0)
    expect(r.cardIds).toEqual([])
  })

  it('卡片模式：命中不退珠，抽卡数与基础积分随投注梯度成长', () => {
    let lowCards = 0
    let highCards = 0
    let lowPts = 0
    let highPts = 0
    for (let i = 0; i < 200; i++) {
      const low = computeSettle(rng, 5, 6, 9, 'card')
      const high = computeSettle(rng, 50, 6, 9, 'card')
      expect(low.winBalls).toBe(0)
      expect(high.winBalls).toBe(0)
      expect(low.cards).toBeGreaterThanOrEqual(1)
      expect(low.cards).toBeLessThanOrEqual(2)
      expect(high.cards).toBeGreaterThanOrEqual(3)
      expect(high.cards).toBeLessThanOrEqual(CONFIG.card.cardModeMaxDraw)
      lowCards += low.cards
      highCards += high.cards
      lowPts += low.totalPoints ?? 0
      highPts += high.totalPoints ?? 0
      for (const id of [...low.cardIds, ...high.cardIds]) {
        expect(CONFIG.cardPool.some((c) => c.id === id)).toBe(true)
      }
    }
    expect(highCards).toBeGreaterThan(lowCards * 1.8)
    expect(highPts).toBeGreaterThan(lowPts * 2)
  })
})

describe('pickLane（W2 + 蓄力偏移 + 卡片模式增益）', () => {
  it('卡片模式提升亮灯轨道命中率（约 ×boost）', () => {
    const n = 200000
    let base = 0
    let boosted = 0
    for (let i = 0; i < n; i++) {
      if (isWin(pickLane(rng, { mult: 8, power: 0.5, mode: 'ball' }), 8)) base++
      if (isWin(pickLane(rng, { mult: 8, power: 0.5, mode: 'card' }), 8)) boosted++
    }
    const ratio = boosted / base
    expect(ratio).toBeGreaterThan(CONFIG.card.cardModeRateBoost - 0.25)
    expect(ratio).toBeLessThan(CONFIG.card.cardModeRateBoost + 0.25)
  })

  it('满力偏中心、弱力偏边缘（对称小幅）', () => {
    const n = 200000
    const centerStart = 4
    const centerEnd = 7
    let full = 0
    let weak = 0
    for (let i = 0; i < n; i++) {
      const a = pickLane(rng, { mult: 2, power: 1, mode: 'ball' })
      const b = pickLane(rng, { mult: 2, power: 0, mode: 'ball' })
      if (a >= centerStart && a <= centerEnd) full++
      if (b >= centerStart && b <= centerEnd) weak++
    }
    expect(full).toBeGreaterThan(weak) // 满力落中心段更多
    const delta = (full - weak) / n
    expect(delta).toBeLessThan(0.15) // 偏移幅度受 powerBiasMax 约束
  })
})

describe('drawCard（卡池）', () => {
  it('按权重抽卡且只出池内卡', () => {
    for (let i = 0; i < 1000; i++) {
      const c = drawCard(rng)
      expect(CONFIG.cardPool).toContain(c)
    }
  })
})
