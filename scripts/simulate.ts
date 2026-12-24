/**
 * 蒙特卡洛 RTP / 积分 / 稀有卡掉率验证。
 *
 * 验证项：
 * 1. 各档倍数命中率 / EV / 出现占比
 * 2. 总 RTP（基础）与纯弹珠换积分产出
 * 3. 分力度 RTP —— 无"必胜力道"（5 档极差 < 0.06）
 * 4. 落道频率 vs W2 —— 采样器与概率表一致性（误差 < 1%）
 * 5. 图鉴卡与稀有卡（R/SR/SSR）实测掉率验证
 *
 * 运行：npm run sim [-- --n 200000]
 */
import { CONFIG } from '../src/config/config'
import { mulberry32 } from '../src/game/core/rng'
import { computeSettle, pickLane, rollMult } from '../src/game/core/lottery'

const N = parseInt(process.argv.find((_a, i, arr) => arr[i - 1] === '--n') ?? String(100000), 10)
const rng = mulberry32(20260921)

interface MultStat {
  count: number
  hits: number
  bet: number
  win: number
}

const multStats = new Map<number, MultStat>()
for (const m of CONFIG.mult.levels) multStats.set(m, { count: 0, hits: 0, bet: 0, win: 0 })

let totalBet = 0
let totalWin = 0
let totalPoints = 0
let totalCards = 0
const rarityCounts = { N: 0, R: 0, SR: 0, SSR: 0 }
const laneCounts = new Array(CONFIG.board.laneCount).fill(0)

// 分力度统计
const BANDS = 5
const bandBet = new Array(BANDS).fill(0)
const bandWin = new Array(BANDS).fill(0)

function playRound(band?: number): void {
  const bet = 5 * (1 + Math.floor(rng() * 4)) // 5/10/15/20 常见投注
  const mult = rollMult(rng)
  const power = band !== undefined ? (band + 0.5) / BANDS : 0.15 + rng() * 0.85
  const lane = pickLane(rng, { mult, power })
  const settle = computeSettle(rng, bet, mult, lane)
  const st = multStats.get(mult)!
  st.count++
  st.bet += bet
  if (settle.isWin) st.hits++
  st.win += settle.winBalls
  totalBet += bet
  totalWin += settle.winBalls
  totalPoints += settle.totalPoints ?? 0
  totalCards += settle.cards
  if (band === undefined) {
    laneCounts[lane]++
    for (const id of settle.cardIds) {
      const def = CONFIG.cardPool.find((c) => c.id === id)
      if (def) rarityCounts[def.rarity]++
    }
  } else {
    bandBet[band] += bet
    bandWin[band] += settle.winBalls
  }
}

// ---------- 主循环 ----------
for (let i = 0; i < N; i++) playRound()

console.log(`\n═══ 弹珠核心局（N=${N}，基础 RTP & 纯弹珠换积分） ═══`)
console.log('倍数 |  出现率 | 命中率 |   EV   | 局数')
for (const m of CONFIG.mult.levels) {
  const st = multStats.get(m)!
  const appear = st.count / N
  const hit = st.count ? st.hits / st.count : 0
  const ev = st.bet ? st.win / st.bet : 0
  console.log(
    ` ${String(m).padStart(2)}× | ${appear.toFixed(3).padStart(6)} | ${hit.toFixed(3).padStart(6)} | ${ev.toFixed(3).padStart(6)} | ${st.count}`
  )
}
const rtp = totalWin / totalBet
console.log(`\n总 RTP = ${rtp.toFixed(4)}（目标 ${CONFIG.targetRTP}±0.03）`)
console.log(`均积分/局 = ${(totalPoints / N).toFixed(3)}（纯退珠换算：每 ${CONFIG.card.ballWinPointsDivisor} 珠 = 1 分）`)
console.log(`均卡/局 = ${(totalCards / N).toFixed(3)}（每赢 ${CONFIG.card.perCard} 珠出 1 卡）`)

// ---------- 分力度 ----------
console.log(`\n═══ 分力度 RTP（防"必胜力道"） ═══`)
const bandRtps: number[] = []
for (let b = 0; b < BANDS; b++) {
  for (let i = 0; i < Math.floor(N / BANDS); i++) playRound(b)
  const r = bandWin[b] / bandBet[b]
  bandRtps.push(r)
  console.log(` 力度 ${(b / BANDS).toFixed(1)}–${((b + 1) / BANDS).toFixed(1)}: RTP = ${r.toFixed(4)}`)
}
const spread = Math.max(...bandRtps) - Math.min(...bandRtps)
console.log(` 力度间 RTP 极差 = ${spread.toFixed(4)}（应 < 0.06）`)

// ---------- 落道频率 vs W2 ----------
console.log(`\n═══ 落道频率 vs W2（采样一致性） ═══`)
const laneTotal = laneCounts.reduce((a, b) => a + b, 0)
const w2 = CONFIG.lanes.weights
const w2Sum = w2.reduce((a, b) => a + b, 0)
let maxErr = 0
for (let i = 0; i < laneCounts.length; i++) {
  const actual = laneCounts[i] / laneTotal
  const expect = w2[i] / w2Sum
  const err = Math.abs(actual - expect)
  if (err > maxErr) maxErr = err
  console.log(
    ` lane ${String(i).padStart(2)}: 实测 ${actual.toFixed(4)} | W2 ${expect.toFixed(4)} | Δ ${err.toFixed(4)}`
  )
}
console.log(` 最大偏差 = ${maxErr.toFixed(4)}（应 < 0.01）`)

// ---------- 稀有卡实测掉率 ----------
const drawn = rarityCounts.N + rarityCounts.R + rarityCounts.SR + rarityCounts.SSR
console.log(`\n═══ 图鉴卡稀有度分布（实测出卡 ${drawn} 张） ═══`)
console.log(
  ` N: ${((rarityCounts.N / drawn) * 100).toFixed(2)}% | R: ${((rarityCounts.R / drawn) * 100).toFixed(2)}% | SR: ${((rarityCounts.SR / drawn) * 100).toFixed(2)}% | SSR: ${((rarityCounts.SSR / drawn) * 100).toFixed(2)}%`
)
console.log(
  ` 折合平均需打 ${rarityCounts.SSR > 0 ? Math.round(N / rarityCounts.SSR) : '∞'} 局才能出 1 张 SSR 锦鲤卡`
)

console.log('\n✅ 模拟完成')
