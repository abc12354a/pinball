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

import { StateMachine } from '../src/game/core/stateMachine'

console.log('\n═══ NO.13 命运改装机 · 10 词条单卡 RTP 公平性校验（各 10,000 局） ═══')
console.log('词条 ID        | 名称       | 胜率   |  RTP')
let chaosTotalBet = 0
let chaosTotalWin = 0
const PER_MOD = Math.max(5000, Math.floor(N / CONFIG.modifiers.length))
for (const mod of CONFIG.modifiers) {
  let modBet = 0
  let modWin = 0
  let modWins = 0
  let clock = 1000
  const modRng = mulberry32(20261300 + CONFIG.modifiers.indexOf(mod) * 97)
  const sm = new StateMachine({
    rng: modRng,
    initialMachine: 'chaos',
    now: () => clock
  })
  for (let i = 0; i < PER_MOD; i++) {
    // 强制每局固定测试当前单张词条，清空连胜以测纯净单卡 EV
    sm.ctx.comboCount = 0
    sm.ctx.feverActive = false
    sm.ctx.activeModifiers = [mod.id]
    sm.ctx.activeModifier = mod.id
    sm.ctx.modifierCycleRound = 0

    const bet = 10
    sm.dispatch({ t: 'INSERT', n: bet })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock += 2000
    sm.tick()
    sm.dispatch({ t: 'CHARGE_START' })
    // 模拟真实玩家：15% 黄金甜蜜区约 35% 概率精准松手命中
    let p = 0.15 + modRng() * 0.8
    if (mod.id === 'sweet_spot' && sm.ctx.sweetSpotRange && modRng() < 0.35) {
      p = (sm.ctx.sweetSpotRange[0] + sm.ctx.sweetSpotRange[1]) * 0.5
    }
    sm.dispatch({ t: 'CHARGE_END', power: p })
    // 模拟真实物理：双门巡航窄门约 12% 单穿、超级橡胶钉约 18% 达到 >=16 次撞钉、电弧风暴约 10% 三连撞
    if (mod.id === 'dual_gate' && modRng() < 0.14) sm.dispatch({ t: 'GATE_HIT' })
    if (mod.id === 'super_bounce' && modRng() < 0.18) {
      for (let h = 0; h < CONFIG.roguelike.superBounceComboHits; h++) sm.dispatch({ t: 'PEG_HIT' })
    }
    if (mod.id === 'bounty_storm' && modRng() < 0.1) {
      for (const peg of sm.ctx.bountyPegIndices.slice(0, 3)) {
        sm.dispatch({ t: 'BOUNTY_PEG_HIT', pegIndex: peg })
      }
    }
    sm.dispatch({
      t: 'LANDED',
      lane: sm.ctx.targetLane,
      companionLane: sm.ctx.companionTargetLane >= 0 ? sm.ctx.companionTargetLane : undefined
    })
    const res = sm.ctx.lastSettle!
    modBet += bet
    modWin += res.winBalls
    if (res.isWin) modWins++
    sm.dispatch({ t: 'SETTLE_DONE' })
  }
  chaosTotalBet += modBet
  chaosTotalWin += modWin
  const modRtp = modWin / modBet
  console.log(
    ` ${mod.id.padEnd(13)} | ${mod.name.padEnd(6, '　')} | ${(modWins / PER_MOD).toFixed(3)} | ${modRtp.toFixed(4)}`
  )
}
console.log(
  `\nNO.13 综合单卡均值 RTP = ${(chaosTotalWin / chaosTotalBet).toFixed(4)}（基准目标 ${CONFIG.targetRTP}±0.05）`
)

import { PlinkoWorld } from '../src/game/physics/world'
import { createBoard } from '../src/game/render/board'
import { getMachineDef } from '../src/config/config'

console.log('\n═══ 新机台实测 RTP 审计（NO.18 / NO.21 / NO.24，含真实物理引擎） ═══')

// 1. NO.18 破核打砖块机（真实物理碰撞晶核率 + 跨局破核爆仓折算）
{
  const def = getMachineDef('breaker')
  const layout = createBoard(560, def.bumperIndices)
  const world = new PlinkoWorld(layout)
  world.setPhysicsModifiers({
    gravityScale: 1,
    pegRestitution: CONFIG.physics.pegRestitution,
    crosswindAccel: 0,
    coreBreakerActive: true,
    portalActive: false
  })
  const simRng = mulberry32(181818)
  const ROUNDS = 1200
  let betSum = 0
  let baseWin = 0
  let coreHits = 0
  let coreBonusBalls = 0
  let tierIdx = 0
  let hp = CONFIG.coreBreaker.tiers[0].maxHp
  world.onCoreHit = () => {
    coreHits++
    coreBonusBalls += CONFIG.coreBreaker.hitShardBalls
    hp--
    if (hp <= 0) {
      coreBonusBalls += CONFIG.coreBreaker.tiers[tierIdx].shatterBalls
      tierIdx = (tierIdx + 1) % CONFIG.coreBreaker.tiers.length
      hp = CONFIG.coreBreaker.tiers[tierIdx].maxHp
    }
  }
  const sm = new StateMachine({ rng: simRng, initialMachine: 'breaker', now: () => 1000 })
  for (let i = 0; i < ROUNDS; i++) {
    sm.ctx.comboCount = 0
    sm.ctx.feverActive = false
    const bet = 10
    sm.dispatch({ t: 'INSERT', n: bet })
    sm.dispatch({ t: 'CONFIRM_BET' })
    sm.ctx.rollEndTs = 0
    sm.tick(2000)
    sm.dispatch({ t: 'CHARGE_START' })
    const p = 0.15 + simRng() * 0.8
    sm.dispatch({ t: 'CHARGE_END', power: p })
    world.setTargetLane(sm.ctx.targetLane)
    world.launch(p)
    let s = 0
    while ((world.state === 'flying' || world.state === 'sinking') && s < 3500) {
      world.step(1 / 120)
      s++
    }
    sm.dispatch({ t: 'LANDED', lane: world.landedLane })
    betSum += bet
    baseWin += sm.ctx.lastSettle?.winBalls ?? 0
    sm.dispatch({ t: 'SETTLE_DONE' })
  }
  console.log(
    ` NO.18 破核机 (${ROUNDS}局): 均撞核/局=${(coreHits / ROUNDS).toFixed(2)} | 基础RTP=${(baseWin / betSum).toFixed(4)} | 含晶核总RTP=${((baseWin + coreBonusBalls) / betSum).toFixed(4)}`
  )
}

// 2. NO.21 量子传送门机（真实物理触发蓝门跃迁频率 + 跃迁 +2× 结算）
{
  const def = getMachineDef('portal')
  const layout = createBoard(560, def.bumperIndices)
  const world = new PlinkoWorld(layout)
  world.setPhysicsModifiers({
    gravityScale: 1,
    pegRestitution: CONFIG.physics.pegRestitution,
    crosswindAccel: 0,
    coreBreakerActive: false,
    portalActive: true
  })
  const simRng = mulberry32(212121)
  const ROUNDS = 1200
  let betSum = 0
  let winSum = 0
  let totalWarps = 0
  let warpedRounds = 0
  let curRoundWarps = 0
  const sm = new StateMachine({ rng: simRng, initialMachine: 'portal', now: () => 1000 })
  world.onPortalWarp = () => {
    curRoundWarps++
    totalWarps++
    sm.dispatch({ t: 'PORTAL_WARP' })
  }
  for (let i = 0; i < ROUNDS; i++) {
    curRoundWarps = 0
    sm.ctx.comboCount = 0
    sm.ctx.feverActive = false
    const bet = 10
    sm.dispatch({ t: 'INSERT', n: bet })
    sm.dispatch({ t: 'CONFIRM_BET' })
    sm.ctx.rollEndTs = 0
    sm.tick(2000)
    sm.dispatch({ t: 'CHARGE_START' })
    const p = 0.15 + simRng() * 0.8
    sm.dispatch({ t: 'CHARGE_END', power: p })
    world.setTargetLane(sm.ctx.targetLane)
    world.launch(p)
    let s = 0
    while ((world.state === 'flying' || world.state === 'sinking') && s < 4500) {
      world.step(1 / 120)
      s++
    }
    if (curRoundWarps > 0) warpedRounds++
    sm.dispatch({ t: 'LANDED', lane: world.landedLane })
    betSum += bet
    winSum += sm.ctx.lastSettle?.winBalls ?? 0
    sm.dispatch({ t: 'SETTLE_DONE' })
  }
  console.log(
    ` NO.21 传送门 (${ROUNDS}局): 跃迁局率=${((warpedRounds / ROUNDS) * 100).toFixed(1)}% (均${(totalWarps / ROUNDS).toFixed(2)}次/局) | 实测RTP=${(winSum / betSum).toFixed(4)}`
  )
}

// 3. NO.24 脉冲微操机（100% 纯自由物理落道：无操作 vs 玩家主动压哨救球）
{
  const def = getMachineDef('flipper')
  const layout = createBoard(560, def.bumperIndices)
  const world = new PlinkoWorld(layout)
  const ROUNDS = 1500
  for (const usePulse of [false, true]) {
    const simRng = mulberry32(242424)
    let betSum = 0
    let winSum = 0
    let wins = 0
    const sm = new StateMachine({ rng: simRng, initialMachine: 'flipper', now: () => 1000 })
    for (let i = 0; i < ROUNDS; i++) {
      sm.ctx.comboCount = 0
      sm.ctx.feverActive = false
      const bet = 10
      sm.dispatch({ t: 'INSERT', n: bet })
      sm.dispatch({ t: 'CONFIRM_BET' })
      sm.ctx.rollEndTs = 0
      sm.tick(2000)
      sm.dispatch({ t: 'CHARGE_START' })
      const p = 0.12 + simRng() * 0.85
      sm.dispatch({ t: 'CHARGE_END', power: p })
      world.setTargetLane(-1)
      world.launch(p)
      let pulsed = false
      let s = 0
      while ((world.state === 'flying' || world.state === 'sinking') && s < 4500) {
        world.step(1 / 120)
        // 模拟熟练玩家：球落入压哨区且未正对亮灯时触发电磁上挑
        if (
          usePulse &&
          !pulsed &&
          world.state === 'flying' &&
          world.by >= layout.lanes.top - 52 &&
          !sm.ctx.litLanes.includes(Math.floor((world.bx - layout.lanes.left) / layout.lanes.width))
        ) {
          const res = world.triggerActivePulse(sm.ctx.litLanes)
          if (res.fired) {
            sm.dispatch({ t: 'ACTIVE_PULSE', isClutch: res.isClutch })
            pulsed = true
          }
        }
        s++
      }
      sm.dispatch({ t: 'LANDED', lane: world.landedLane })
      const r = sm.ctx.lastSettle!
      betSum += bet
      winSum += r.winBalls
      if (r.isWin) wins++
      sm.dispatch({ t: 'SETTLE_DONE' })
    }
    console.log(
      ` NO.24 脉冲机 (${usePulse ? '主动压哨上挑' : '纯自由无操作'}, ${ROUNDS}局): 胜率=${((wins / ROUNDS) * 100).toFixed(1)}% | 实测RTP=${(winSum / betSum).toFixed(4)}`
    )
  }
}

console.log('\n✅ 模拟完成')


