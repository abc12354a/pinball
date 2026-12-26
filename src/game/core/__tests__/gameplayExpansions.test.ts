import { CONFIG, getMachineDef } from '../../../config/config'
import { mulberry32 } from '../rng'
import { StateMachine } from '../stateMachine'
import { PlinkoWorld } from '../../physics/world'
import { createBoard, laneIndexOf } from '../../render/board'
import {
  applySettle,
  buyGadget,
  consumeGadget,
  createPlayer,
  selectMachine,
  unlockMachine
} from '../../../store/wallet'

function makeMachine(seed = 101) {
  const clock = { t: 1000 }
  const sm = new StateMachine({
    rng: mulberry32(seed),
    now: () => clock.t
  })
  return { sm, clock }
}

describe('玩法扩展：老板暗箱免费局 / 黑科技道具 / 翻倍博弈 / 双球物理', () => {
  it('免费盲盒局：START_FREE_ROUND 零成本开局、自动摇倍、正常结算', () => {
    const { sm, clock } = makeMachine(12)
    sm.dispatch({ t: 'START_FREE_ROUND', bet: 30 })
    expect(sm.phase).toBe('ROLL_MULT')
    expect(sm.ctx.isFreeRound).toBe(true)
    expect(sm.ctx.betTotal).toBe(30)

    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    expect(sm.phase).toBe('BET_WINDOW')

    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.6 })
    expect(sm.phase).toBe('PHYSICS')

    sm.dispatch({ t: 'LANDED', lane: sm.ctx.targetLane })
    expect(sm.phase).toBe('SETTLE')
    sm.dispatch({ t: 'SETTLE_DONE' })
    expect(sm.phase).toBe('IDLE')
    expect(sm.ctx.isFreeRound).toBe(false)
  })

  it('连黑 5 局后 rollMysteryOffer 必出 3 个互不相同的盲盒筹码', () => {
    const { sm } = makeMachine(42)
    sm.ctx.lossStreak = 2
    expect(sm.rollMysteryOffer()).toBeNull()

    sm.ctx.lossStreak = 5
    const offer = sm.rollMysteryOffer()
    expect(offer).not.toBeNull()
    expect(offer!.length).toBe(3)
    expect(new Set(offer!).size).toBe(3)
    for (const v of offer!) {
      expect(CONFIG.mystery.stakePool).toContain(v)
    }
  })

  it('道具：邻灯扩充器(+1灯) / 倍数重摇器(>=4×) / 止损保险丝(60%返还)', () => {
    const { sm, clock } = makeMachine(7)
    sm.dispatch({ t: 'INSERT', n: 20 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    expect(sm.phase).toBe('BET_WINDOW')

    // 重摇倍数保证 >= 4×
    sm.dispatch({ t: 'APPLY_GADGET', gadget: 'reroll_mult' })
    expect(sm.phase).toBe('ROLL_MULT')
    expect(sm.ctx.mult).toBeGreaterThanOrEqual(4)
    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    expect(sm.phase).toBe('BET_WINDOW')

    // 邻灯扩充器额外点亮 1 盏灯
    const beforeLit = sm.ctx.litLanes.length
    sm.dispatch({ t: 'APPLY_GADGET', gadget: 'extra_lamp' })
    expect(sm.ctx.litLanes.length).toBe(beforeLit + 1)

    // 激活止损保险丝
    sm.dispatch({ t: 'APPLY_GADGET', gadget: 'shield' })
    expect(sm.ctx.activeGadgets).toContain('shield')

    // 若落入熄灯轨道，触发 60% 本金返还
    const unlit = Array.from({ length: 12 }, (_, i) => i).find(
      (i) => !sm.ctx.litLanes.includes(i)
    )!
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.5 })
    sm.ctx.targetLane = unlit
    sm.dispatch({ t: 'LANDED', lane: unlit })
    expect(sm.ctx.lastSettle?.isWin).toBe(false)
    expect(sm.ctx.lastSettle?.refundedBalls).toBe(Math.round(20 * CONFIG.gadgetParams.shieldRefundRate))
  })

  it('道具：双球弹射器同时发射 2 球，双命中触发 1.5× 暴击', () => {
    const { sm, clock } = makeMachine(99)
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'APPLY_GADGET', gadget: 'twin_ball' })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.65 })
    expect(sm.ctx.companionTargetLane).toBeGreaterThanOrEqual(0)

    const litLane = sm.ctx.litLanes[0]
    sm.ctx.targetLane = litLane
    sm.ctx.companionTargetLane = litLane
    const expectedBase = 10 * sm.ctx.mult
    sm.dispatch({ t: 'LANDED', lane: litLane, companionLane: litLane })
    expect(sm.ctx.lastSettle?.isWin).toBe(true)
    expect(sm.ctx.lastSettle?.doubleHit).toBe(true)
    expect(sm.ctx.lastSettle?.winBalls).toBe(Math.round(expectedBase * CONFIG.gadgetParams.twinDoubleHitMult))
  })

  it('翻倍博弈闪电局：亮 6 灯，命中返还 2× 奖金，未中归零', () => {
    const { sm } = makeMachine(55)
    sm.dispatch({ t: 'START_DOUBLE_ROUND', stake: 40 })
    expect(sm.phase).toBe('FIRE')
    expect(sm.ctx.isDoubleRound).toBe(true)
    expect(sm.ctx.litLanes.length).toBe(6)

    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.5 })
    const winLane = sm.ctx.litLanes[0]
    sm.ctx.targetLane = winLane
    sm.dispatch({ t: 'LANDED', lane: winLane })
    expect(sm.ctx.lastSettle?.isWin).toBe(true)
    expect(sm.ctx.lastSettle?.winBalls).toBe(80)
    expect(sm.ctx.lastSettle?.isDoubleRound).toBe(true)
  })

  it('双球物理：主球与副球均 100% 纯物理落入目标轨道，零跨洞瞬移', () => {
    const layout = createBoard()
    const world = new PlinkoWorld(layout)
    for (let i = 0; i < 24; i++) {
      const t1 = i % 12
      const t2 = (i + 5) % 12
      let landedPair: [number, number | undefined] | null = null
      world.onLanded = (l1, l2) => {
        landedPair = [l1, l2]
      }
      world.setTargetLane(t1)
      world.setCompanionTargetLane(t2)
      world.launch(0.55)
      let steps = 0
      while (!landedPair && steps < 3500) {
        world.step(1 / 120)
        steps++
      }
      expect(landedPair).toEqual([t1, t2])
      expect(laneIndexOf(layout, world.bx)).toBe(t1)
      expect(laneIndexOf(layout, world.companion!.bx)).toBe(t2)
    }
  })

  it('钱包积分购买与消耗道具、止损返还、未中奖零积分及纯弹珠换积分入账正确', () => {
    const p = createPlayer()
    p.points = 30
    expect(buyGadget(p, 'extra_lamp')).toBe(true)
    expect(p.points).toBe(15)
    expect(consumeGadget(p, 'extra_lamp')).toBe(true)

    const beforeBalls = p.balls
    const beforePts = p.points
    const { sm, clock } = makeMachine(1)
    sm.dispatch({ t: 'INSERT', n: 20 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.5 })
    const unlit = Array.from({ length: 12 }, (_, i) => i).find(
      (i) => !sm.ctx.litLanes.includes(i)
    )!
    sm.ctx.targetLane = unlit
    sm.dispatch({ t: 'LANDED', lane: unlit })
    // 未中奖不产生任何积分
    expect(sm.ctx.lastSettle?.winPoints).toBe(0)
    expect(sm.ctx.lastSettle?.totalPoints).toBe(0)

    applySettle(p, { ...sm.ctx.lastSettle!, refundedBalls: 12 }, sm.ctx)
    expect(p.balls).toBe(beforeBalls + 12)
    expect(p.points).toBe(beforePts)

    // 即使抽中 SSR 卡，积分也严格只按 winBalls 换算
    const ptsBeforeWin = p.points
    applySettle(
      p,
      {
        isWin: true,
        winBalls: 80,
        winPoints: 8,
        totalPoints: 8,
        cards: 1,
        cardIds: ['legend']
      },
      sm.ctx
    )
    expect(p.cards['legend']).toBe(1)
    expect(p.points).toBe(ptsBeforeWin + 8)
  })

  it('第二期：滑动奖励门（Bonus Gate）即时 +2× 倍数，且积分按加倍后总退珠计算', () => {
    const { sm, clock } = makeMachine(77)
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    const baseMult = sm.ctx.mult
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.6 })
    sm.dispatch({ t: 'GATE_HIT' })
    expect(sm.ctx.gateHits).toBe(1)
    expect(sm.ctx.mult).toBe(baseMult + CONFIG.bonusGate.multBonus)

    const litLane = sm.ctx.litLanes[0]
    sm.ctx.targetLane = litLane
    sm.dispatch({ t: 'LANDED', lane: litLane })
    const expectedBalls = 10 * (baseMult + CONFIG.bonusGate.multBonus)
    expect(sm.ctx.lastSettle?.bonusGateTriggered).toBe(true)
    expect(sm.ctx.lastSettle?.winBalls).toBe(expectedBalls)
    expect(sm.ctx.lastSettle?.totalPoints).toBe(
      Math.max(1, Math.floor(expectedBalls / CONFIG.card.ballWinPointsDivisor))
    )
  })

  it('第二期：NO.07 狂暴高倍机（4×-20× + 4颗弹跳钉）全 12 轨零瞬移纯物理', () => {
    const def = getMachineDef('highroller')
    const { sm } = makeMachine(21)
    sm.dispatch({ t: 'SET_MACHINE', machineId: 'highroller' })
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    expect(def.multLevels).toContain(sm.ctx.mult)
    expect(sm.ctx.mult).toBeGreaterThanOrEqual(4)

    // 4 颗弹跳钉布局下全部 12 轨零跨洞瞬移
    const layout = createBoard(560, def.bumperIndices)
    expect(layout.bumperIndices.length).toBe(4)
    const world = new PlinkoWorld(layout)
    for (let lane = 0; lane < 12; lane++) {
      world.setTargetLane(lane)
      world.launch(0.55)
      let entered = -1
      let switched = false
      let s = 0
      while ((world.state === 'flying' || world.state === 'sinking') && s < 3000) {
        world.step(1 / 120)
        if (world.by >= layout.lanes.top) {
          const cur = laneIndexOf(layout, world.bx)
          if (entered === -1) entered = cur
          else if (cur !== entered) switched = true
        }
        s++
      }
      expect(switched).toBe(false)
      expect(entered).toBe(lane)
      expect(world.landedLane).toBe(lane)
    }
  })

  it('第二期：NO.09 集卡专机翡翠抽卡槽（0/11号轨）未中红灯送 1 图鉴卡且不额外加积分', () => {
    const p = createPlayer()
    p.points = 40
    expect(unlockMachine(p, 'collector')).toBe(true)
    expect(p.activeMachine).toBe('collector')
    expect(p.points).toBe(5)
    expect(selectMachine(p, 'classic')).toBe(true)
    expect(selectMachine(p, 'collector')).toBe(true)

    const { sm, clock } = makeMachine(33)
    sm.dispatch({ t: 'SET_MACHINE', machineId: 'collector' })
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.5 })
    // 轨道 0 在经典/集卡亮灯表中为熄灯，但在 NO.09 为翡翠抽卡槽
    sm.ctx.litLanes = [4, 7]
    sm.ctx.targetLane = 0
    sm.dispatch({ t: 'LANDED', lane: 0 })
    expect(sm.ctx.lastSettle?.isWin).toBe(false)
    expect(sm.ctx.lastSettle?.collectorSlotHit).toBe(true)
    expect(sm.ctx.lastSettle?.cards).toBe(1)
    expect(sm.ctx.lastSettle?.cardIds.length).toBe(1)
    expect(sm.ctx.lastSettle?.winPoints).toBe(0)
    expect(sm.ctx.lastSettle?.totalPoints).toBe(0)
  })

  it('第三期：NO.04 鎏金重球（1.5× 暴击 + 保底出卡）与 10 球纯物理 FEVER RUSH', () => {
    const clock = { t: 1000 }
    const sm = new StateMachine({
      rng: mulberry32(404),
      now: () => clock.t,
      isGoldenBallReady: () => true
    })
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    expect(sm.ctx.isGoldenBall).toBe(true)
    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.55 })
    const lit = sm.ctx.litLanes[0]
    sm.ctx.targetLane = lit
    sm.dispatch({ t: 'LANDED', lane: lit })
    expect(sm.ctx.lastSettle?.goldenBallHit).toBe(true)
    expect(sm.ctx.lastSettle?.winBalls).toBe(Math.round(10 * sm.ctx.mult * CONFIG.goldenBall.winMult))
    expect(sm.ctx.lastSettle?.cards).toBeGreaterThanOrEqual(1)

    // 10 球纯物理 FEVER RUSH 全程自然落道不卡死
    const layout = createBoard()
    const world = new PlinkoWorld(layout)
    let landedCount = 0
    let finished = false
    world.onRushBallLanded = () => {
      landedCount++
    }
    world.onRushComplete = () => {
      finished = true
    }
    world.launchRush(10)
    expect(world.isRushActive).toBe(true)
    for (let s = 0; s < 5000 && !finished; s++) {
      world.step(1 / 120)
    }
    expect(finished).toBe(true)
    expect(landedCount).toBe(10)
    expect(world.isRushActive).toBe(false)
  })

  it('第三期：NO.07 累计 JACKPOT 大奖池（单灯高倍 + 穿奖励门 + 命中爆池）', () => {
    const clock = { t: 1000 }
    const sm = new StateMachine({
      rng: mulberry32(707),
      initialMachine: 'highroller',
      now: () => clock.t,
      getJackpotPool: () => 520
    })
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    // 模拟单灯 16× 高倍档
    sm.ctx.baseMult = 16
    sm.ctx.mult = 16
    sm.ctx.litLanes = [1]
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.5 })
    sm.dispatch({ t: 'GATE_HIT' }) // 穿奖励门 → 18×
    sm.ctx.targetLane = 1
    sm.dispatch({ t: 'LANDED', lane: 1 })
    expect(sm.ctx.lastSettle?.jackpotWon).toBe(520)
    expect(sm.ctx.lastSettle?.winBalls).toBe(10 * 18 + 520)
    expect(sm.ctx.lastSettle?.totalPoints).toBe(
      Math.floor((10 * 18 + 520) / CONFIG.card.ballWinPointsDivisor)
    )
  })

  it('第三期：NO.09 赏金电弧钉三连撞引爆 +15 珠 & 赠卡，且积分按退珠换算', () => {
    const clock = { t: 1000 }
    const sm = new StateMachine({
      rng: mulberry32(909),
      initialMachine: 'collector',
      now: () => clock.t
    })
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    expect(sm.ctx.bountyPegIndices.length).toBe(CONFIG.bountyPegs.count)
    clock.t += CONFIG.mult.rollAnimMs + 5
    sm.tick()
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.5 })
    for (const peg of sm.ctx.bountyPegIndices) {
      sm.dispatch({ t: 'BOUNTY_PEG_HIT', pegIndex: peg })
    }
    const unlit = [2, 3, 4, 5, 6, 7, 8, 9].find((l) => !sm.ctx.litLanes.includes(l))!
    sm.ctx.targetLane = unlit
    sm.dispatch({ t: 'LANDED', lane: unlit })
    expect(sm.ctx.lastSettle?.bountyComboTriggered).toBe(true)
    expect(sm.ctx.lastSettle?.winBalls).toBe(CONFIG.bountyPegs.comboBonusBalls)
    expect(sm.ctx.lastSettle?.cards).toBe(1)
    expect(sm.ctx.lastSettle?.totalPoints).toBe(1)
  })

  it('第三期：NO.13 命运改装机随机词条 + 稀有图鉴永久光环 + 20 局冲榜赛沙盒隔离', async () => {
    const { GameStore } = await import('../../../store/gameStore')
    const p = createPlayer()
    p.cards['lucky'] = 1
    p.cards['epic'] = 1
    p.cards['legend'] = 1
    p.points = 100
    const store = new GameStore(p)
    expect(store.relics).toEqual({ wideGate: true, fastOverdrive: true, koiAura: true })

    // 解锁 NO.13 命运改装机
    expect(store.unlockMachine('chaos').ok).toBe(true)
    const clock = { t: 1000 }
    const sm = new StateMachine({
      rng: mulberry32(1313),
      initialMachine: 'chaos',
      now: () => clock.t,
      getRelics: () => store.relics
    })
    store.attach(sm)
    // SR 光环使充能目标 5 → 4
    expect(sm.bumperChargeTarget).toBe(4)

    // 开启 20 局冲榜赛，主钱包余额不受影响
    const mainBallsBefore = store.player.balls
    expect(store.startArcadeRun().ok).toBe(true)
    expect(store.effectiveBalls).toBe(CONFIG.arcadeRun.startBalls)
    expect(store.insert(10).ok).toBe(true)
    expect(store.effectiveBalls).toBe(90)
    expect(store.player.balls).toBe(mainBallsBefore)

    sm.dispatch({ t: 'CONFIRM_BET' })
    expect(sm.ctx.activeModifier).not.toBeNull()
    expect(CONFIG.modifiers.some((m) => m.id === sm.ctx.activeModifier)).toBe(true)
  })

  it('NO.13 肉鸽 2.0：3 选 1 平衡抽牌、3 局双槽联动周期与蓄力甜蜜点/双刃剑/连撞彩蛋', () => {
    const clock = { t: 1000 }
    const sm = new StateMachine({
      rng: mulberry32(202613),
      initialMachine: 'chaos',
      now: () => clock.t
    })

    // 1. 开局前需要 3 选 1 抽牌，且覆盖 risk / physics / skill 三类
    expect(sm.needsModifierDraft).toBe(true)
    const draft1 = sm.rollModifierDraftChoices()
    expect(draft1).toHaveLength(3)
    expect(new Set(draft1.map((c) => c.category)).size).toBe(3)

    // 2. 选定第 1 张：蓄力甜蜜点
    sm.dispatch({ t: 'SELECT_MODIFIER', modifierId: 'sweet_spot' })
    expect(sm.ctx.activeModifiers).toEqual(['sweet_spot'])
    expect(sm.needsModifierDraft).toBe(false)

    // 第 1 局开球 → 精准命中甜蜜点区间 → 倍数即时 +2×
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += 2000
    sm.tick()
    expect(sm.ctx.sweetSpotRange).not.toBeNull()
    const [sMin, sMax] = sm.ctx.sweetSpotRange!
    const multBefore = sm.ctx.mult
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: (sMin + sMax) / 2 })
    expect(sm.ctx.sweetSpotHit).toBe(true)
    expect(sm.ctx.mult).toBe(multBefore + CONFIG.roguelike.sweetSpotMultBonus)

    // 结束第 1 局 → 进入第 2 局前触发第 2 张词条抽牌（排除 sweet_spot）
    sm.dispatch({ t: 'LANDED', lane: sm.ctx.targetLane })
    sm.dispatch({ t: 'SETTLE_DONE' })
    expect(sm.ctx.modifierCycleRound).toBe(1)
    expect(sm.needsModifierDraft).toBe(true)
    const draft2 = sm.rollModifierDraftChoices()
    expect(draft2.some((c) => c.id === 'sweet_spot')).toBe(false)

    // 3. 追加第 2 张：超级橡胶钉，验证 16 次撞钉触发 +10 珠连撞彩蛋
    sm.dispatch({ t: 'SELECT_MODIFIER', modifierId: 'super_bounce' })
    expect(sm.ctx.activeModifiers).toEqual(['sweet_spot', 'super_bounce'])
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += 2000
    sm.tick()
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.1 })
    for (let i = 0; i < CONFIG.roguelike.superBounceComboHits; i++) {
      sm.dispatch({ t: 'PEG_HIT' })
    }
    const unlit = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].find((l) => !sm.ctx.litLanes.includes(l))!
    sm.ctx.targetLane = unlit
    sm.dispatch({ t: 'LANDED', lane: unlit })
    expect(sm.ctx.lastSettle?.pinComboTriggered).toBe(true)
    expect(sm.ctx.lastSettle?.winBalls).toBe(CONFIG.roguelike.superBounceComboBalls)
    sm.dispatch({ t: 'SETTLE_DONE' })

    // 4. 第 3 局不弹窗，直接用 2 张联动打完，满 3 局自动清盘重抽
    expect(sm.ctx.modifierCycleRound).toBe(2)
    expect(sm.needsModifierDraft).toBe(false)
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += 2000
    sm.tick()
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.5 })
    sm.dispatch({ t: 'LANDED', lane: sm.ctx.targetLane })
    sm.dispatch({ t: 'SETTLE_DONE' })
    expect(sm.ctx.modifierCycleRound).toBe(0)
    expect(sm.ctx.activeModifiers).toEqual([])
    expect(sm.needsModifierDraft).toBe(true)
  })

  it('NO.18 破核打砖块机：跨局 Boss 晶核扣血掉碎片、Lv.1→2→3→1 破核爆仓与冲榜赛隔离', async () => {
    const { GameStore } = await import('../../../store/gameStore')
    const p = createPlayer()
    p.points = 100
    const store = new GameStore(p)
    expect(store.unlockMachine('breaker').ok).toBe(true)
    expect(store.player.activeMachine).toBe('breaker')

    // 初始 Lv.1 晶核 6 HP
    expect(store.effectiveCoreState.level).toBe(1)
    expect(store.effectiveCoreState.hp).toBe(CONFIG.coreBreaker.tiers[0].maxHp)

    // 前 5 次撞击：扣血 +2 碎片珠，未爆核
    const startBalls = store.player.balls
    for (let i = 0; i < CONFIG.coreBreaker.tiers[0].maxHp - 1; i++) {
      const hit = store.handleCoreHit()
      expect(hit.shattered).toBe(false)
      expect(hit.shardBalls).toBe(CONFIG.coreBreaker.hitShardBalls)
    }
    expect(store.player.breakerCoreHp).toBe(1)
    expect(store.player.balls).toBe(startBalls + (CONFIG.coreBreaker.tiers[0].maxHp - 1) * CONFIG.coreBreaker.hitShardBalls)

    // 第 6 次撞击：破核爆仓，升级至 Lv.2 炽焰晶核
    const shatter1 = store.handleCoreHit()
    expect(shatter1.shattered).toBe(true)
    expect(shatter1.shatterBalls).toBe(CONFIG.coreBreaker.tiers[0].shatterBalls)
    expect(store.player.breakerCoreLevel).toBe(2)
    expect(store.player.breakerCoreHp).toBe(CONFIG.coreBreaker.tiers[1].maxHp)

    // 冲榜赛模式隔离 Boss 晶核状态，不影响主钱包晶核等级
    expect(store.startArcadeRun().ok).toBe(true)
    expect(store.effectiveCoreState.level).toBe(1)
    store.handleCoreHit()
    expect(store.effectiveCoreState.hp).toBe(CONFIG.coreBreaker.tiers[0].maxHp - 1)
    expect(store.player.breakerCoreLevel).toBe(2)
  })

  it('NO.21 量子传送门机：PORTAL_WARP 每次跃迁即时 +2×（上限 2 次）并计入结算', () => {
    const clock = { t: 1000 }
    const sm = new StateMachine({
      rng: mulberry32(2121),
      initialMachine: 'portal',
      now: () => clock.t
    })
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += 2000
    sm.tick()
    const baseMult = sm.ctx.mult
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.55 })

    // 触发 2 次跃迁 → +4×，第 3 次被上限拦截
    sm.dispatch({ t: 'PORTAL_WARP' })
    sm.dispatch({ t: 'PORTAL_WARP' })
    sm.dispatch({ t: 'PORTAL_WARP' })
    expect(sm.ctx.portalWarps).toBe(CONFIG.quantumPortal.maxWarpsPerBall)
    expect(sm.ctx.mult).toBe(baseMult + CONFIG.quantumPortal.warpMultBonus * 2)

    const lit = sm.ctx.litLanes[0]
    sm.ctx.targetLane = lit
    sm.dispatch({ t: 'LANDED', lane: lit })
    expect(sm.ctx.lastSettle?.isWin).toBe(true)
    expect(sm.ctx.lastSettle?.portalWarps).toBe(2)
    expect(sm.ctx.lastSettle?.winBalls).toBe(10 * (baseMult + CONFIG.quantumPortal.warpMultBonus * 2))
  })

  it('NO.24 脉冲微操机：targetLane=-1 纯自由落道 + 压哨电磁上挑即时 +2×', () => {
    const clock = { t: 1000 }
    const sm = new StateMachine({
      rng: mulberry32(2424),
      initialMachine: 'flipper',
      now: () => clock.t
    })
    sm.dispatch({ t: 'INSERT', n: 10 })
    sm.dispatch({ t: 'CONFIRM_BET' })
    clock.t += 2000
    sm.tick()
    const baseMult = sm.ctx.mult
    sm.dispatch({ t: 'CHARGE_START' })
    sm.dispatch({ t: 'CHARGE_END', power: 0.6 })
    // 纯自由物理模式：targetLane 必为 -1
    expect(sm.ctx.targetLane).toBe(-1)

    // 压哨区触发电磁上挑 → 倍数 +2×，且每局仅限 1 次
    sm.dispatch({ t: 'ACTIVE_PULSE', isClutch: true })
    sm.dispatch({ t: 'ACTIVE_PULSE', isClutch: true })
    expect(sm.ctx.activePulseUsed).toBe(true)
    expect(sm.ctx.clutchPulseHit).toBe(true)
    expect(sm.ctx.mult).toBe(baseMult + CONFIG.activePulse.clutchMultBonus)

    // 任意自然落入的亮灯轨均可合法中奖结算
    const naturalLit = sm.ctx.litLanes[0]
    sm.dispatch({ t: 'LANDED', lane: naturalLit })
    expect(sm.ctx.lastSettle?.isWin).toBe(true)
    expect(sm.ctx.lastSettle?.clutchPulseHit).toBe(true)
    expect(sm.ctx.lastSettle?.winBalls).toBe(10 * (baseMult + CONFIG.activePulse.clutchMultBonus))
  })
})


