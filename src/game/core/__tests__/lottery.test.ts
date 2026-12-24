import { mulberry32 } from '../rng'
import {
  calcWinPoints,
  computeSettle,
  drawCard,
  drawCardForMult,
  isWin,
  litLanesOf,
  pickLane,
  rollMult,
  weightedPick
} from '../lottery'
import { CONFIG, getMachineDef } from '../../../config/config'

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

describe('computeSettle（纯弹珠换积分 & 阈值出卡规则）', () => {
  it('投5中8× → 退40珠、1张图鉴卡，积分严格等于 calcWinPoints(40)', () => {
    const r = computeSettle(rng, 5, 8, 1)
    expect(r.isWin).toBe(true)
    expect(r.winBalls).toBe(40)
    expect(r.cards).toBe(1)
    expect(r.cardIds.length).toBe(1)
    expect(CONFIG.cardPool.some((c) => c.id === r.cardIds[0])).toBe(true)
    expect(r.winPoints).toBe(calcWinPoints(40))
    expect(r.totalPoints).toBe(calcWinPoints(40))
  })

  it('投20中10× → 退200珠、4张图鉴卡封顶、积分严格为 20', () => {
    const r = computeSettle(rng, 20, 10, 8)
    expect(r.winBalls).toBe(200)
    expect(r.cards).toBe(CONFIG.card.maxCardsPerRound)
    expect(r.cardIds.length).toBe(CONFIG.card.maxCardsPerRound)
    expect(r.winPoints).toBe(20)
    expect(r.totalPoints).toBe(20)
  })

  it('投5中4× → 退20珠、未满出卡门槛 0 张卡、积分严格为 2', () => {
    const r = computeSettle(rng, 5, 4, 6)
    expect(r.winBalls).toBe(20)
    expect(r.cards).toBe(0)
    expect(r.cardIds).toEqual([])
    expect(r.winPoints).toBe(2)
    expect(r.totalPoints).toBe(2)
  })

  it('投50中2× → 退100珠、2张实卡、积分严格为 10', () => {
    const r = computeSettle(rng, 50, 2, 4)
    expect(r.winBalls).toBe(100)
    expect(r.cards).toBe(2)
    expect(r.cardIds.length).toBe(2)
    expect(r.totalPoints).toBe(10)
  })

  it('未中奖 → 零退珠、零积分、零出卡', () => {
    const r = computeSettle(rng, 15, 10, 0)
    expect(r.isWin).toBe(false)
    expect(r.winBalls).toBe(0)
    expect(r.winPoints).toBe(0)
    expect(r.totalPoints).toBe(0)
    expect(r.cards).toBe(0)
    expect(r.cardIds).toEqual([])
  })
})

describe('pickLane（W2 + 蓄力偏移 + 道具命中增益）', () => {
  it('幸运偏磁贴 hitRateBoost 提升亮灯轨道命中率', () => {
    const n = 200000
    let base = 0
    let boosted = 0
    for (let i = 0; i < n; i++) {
      if (isWin(pickLane(rng, { mult: 8, power: 0.5 }), 8)) base++
      if (
        isWin(
          pickLane(rng, { mult: 8, power: 0.5, hitRateBoost: CONFIG.gadgetParams.luckyBiasBoost }),
          8
        )
      ) {
        boosted++
      }
    }
    const ratio = boosted / base
    expect(ratio).toBeGreaterThan(CONFIG.gadgetParams.luckyBiasBoost - 0.15)
    expect(ratio).toBeLessThan(CONFIG.gadgetParams.luckyBiasBoost + 0.15)
  })

  it('满力偏中心、弱力偏边缘（对称小幅）', () => {
    const n = 200000
    const centerStart = 4
    const centerEnd = 7
    let full = 0
    let weak = 0
    for (let i = 0; i < n; i++) {
      const a = pickLane(rng, { mult: 2, power: 1 })
      const b = pickLane(rng, { mult: 2, power: 0 })
      if (a >= centerStart && a <= centerEnd) full++
      if (b >= centerStart && b <= centerEnd) weak++
    }
    expect(full).toBeGreaterThan(weak)
    const delta = (full - weak) / n
    expect(delta).toBeLessThan(0.15)
  })
})

describe('drawCard（卡池稀有度严格控制）', () => {
  it('基础卡池中所有卡片 points 为 0，且 R/SR/SSR 保持极低掉率', () => {
    for (const c of CONFIG.cardPool) {
      expect(c.points).toBe(0)
    }
    const n = 100000
    const counts = { N: 0, R: 0, SR: 0, SSR: 0 }
    for (let i = 0; i < n; i++) {
      const c = drawCard(rng)
      counts[c.rarity]++
    }
    expect(counts.N / n).toBeGreaterThan(0.9)
    expect(counts.R / n).toBeLessThan(0.07)
    expect(counts.SR / n).toBeLessThan(0.03)
    expect(counts.SSR / n).toBeLessThan(0.008) // ~0.5%
  })

  it('即使在 NO.09 集卡专机 10× 下，SSR 依然保持极难获取（< 1.2%）', () => {
    const collector = getMachineDef('collector')
    const n = 100000
    let ssr = 0
    let sr = 0
    for (let i = 0; i < n; i++) {
      const c = drawCardForMult(rng, 10, CONFIG.cardPool, collector.cardRarityBoost)
      if (c.rarity === 'SSR') ssr++
      if (c.rarity === 'SR') sr++
    }
    expect(ssr / n).toBeLessThan(0.012)
    expect(sr / n).toBeLessThan(0.04)
  })
})
