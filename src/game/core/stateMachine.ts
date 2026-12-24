import {
  CONFIG,
  getMachineDef,
  type GadgetId,
  type MachineDef,
  type MachineId
} from '../../config/config'
import {
  calcWinPoints,
  computeSettle,
  drawCardForMult,
  drawMysteryStakes,
  litLanesOf,
  pickAdjacentUnlitLane,
  pickBountyPegIndices,
  pickLane,
  rollHighMult,
  rollModifier,
  rollMult
} from './lottery'
import type { RNG } from './rng'
import type { CardRelics, GameEvent, Phase, RoundContext, SettleResult } from './types'

/**
 * 一局状态机：
 * IDLE → READY → ROLL_MULT → BET_WINDOW → FIRE → PHYSICS → SETTLE → BONUS_CHECK → IDLE
 *
 * 完整支持 4 台专属机台与全局系统：
 * - NO.04 经典均衡机：鎏金重球（150 珠充能 1.5× 暴击 + 保底出卡）+ 3 连胜 FEVER 十连珠狂潮
 * - NO.07 狂暴高倍机：4×–20× + 4 颗弹跳钉 + 机械翻牌 JACKPOT 累计大奖池
 * - NO.09 集卡专机：双翡翠抽卡槽 + 3 颗随机赏金电弧钉（三连撞炸 +15 珠 + 赠卡）
 * - NO.13 命运改装机：每局随机 Roguelike 机械词条（双门 / 倍增×1.5 / 宽灯+2 / 电弧风暴 / 弹跳狂潮）
 * - 全局：高倍听牌慢动作 / 稀有图鉴永久被动光环 / 顶部滑动奖励门 / 5 款黑科技道具 / 翻倍博弈
 */

export type MachineListener = (phase: Phase, ctx: RoundContext) => void

export interface MachineDeps {
  rng: RNG
  initialMachine?: MachineId
  getRelics?: () => CardRelics
  isGoldenBallReady?: () => boolean
  getJackpotPool?: () => number
  getBountyCandidates?: () => number[]
  now?: () => number
  cfg?: typeof CONFIG
}

const PHYSICS_SAFETY_MS = 8000
const DEFAULT_RELICS: CardRelics = { wideGate: false, fastOverdrive: false, koiAura: false }

function defaultBountyCandidates(machine: MachineDef): number[] {
  const out: number[] = []
  for (let i = 10; i <= 54; i++) {
    if (!machine.bumperIndices.includes(i)) out.push(i)
  }
  return out
}

function freshCtx(machineId: MachineId): RoundContext {
  return {
    machineId,
    betTotal: 0,
    mult: 0,
    baseMult: 0,
    litLanes: [],
    targetLane: -1,
    companionTargetLane: -1,
    isWin: false,
    charging: false,
    chargeStartTs: 0,
    rollEndTs: 0,
    windowEndTs: 0,
    physicsStartTs: 0,
    settleStartTs: 0,
    lastSettle: null,
    comboCount: 0,
    feverActive: false,
    lossStreak: 0,
    isFreeRound: false,
    overloadTriggered: false,
    isDoubleRound: false,
    doubleStake: 0,
    isGoldenBall: false,
    activeModifier: null,
    bountyPegIndices: [],
    bountyPegHits: [],
    gateHits: 0,
    activeGadgets: [],
    bumperCharge: 0,
    bumperHits: 0,
    roundSeq: 0
  }
}

export class StateMachine {
  phase: Phase = 'IDLE'
  ctx: RoundContext
  private cfg: typeof CONFIG
  private rng: RNG
  private getRelics: () => CardRelics
  private isGoldenBallReady: () => boolean
  private getJackpotPool: () => number
  private getBountyCandidates?: () => number[]
  private now: () => number
  private listeners: MachineListener[] = []
  version = 0

  constructor(deps: MachineDeps) {
    this.cfg = deps.cfg ?? CONFIG
    this.rng = deps.rng
    this.getRelics = deps.getRelics ?? (() => DEFAULT_RELICS)
    this.isGoldenBallReady = deps.isGoldenBallReady ?? (() => false)
    this.getJackpotPool = deps.getJackpotPool ?? (() => this.cfg.jackpot.initialBalls)
    this.getBountyCandidates = deps.getBountyCandidates
    this.now = deps.now ?? Date.now
    this.ctx = freshCtx(deps.initialMachine ?? 'classic')
  }

  get machineDef(): MachineDef {
    return getMachineDef(this.ctx.machineId)
  }

  get relics(): CardRelics {
    return this.getRelics()
  }

  /** 当前机台与图鉴光环下的弹跳钉充能目标次数（SR 光环 5→4） */
  get bumperChargeTarget(): number {
    const base = this.cfg.bumpers.chargeTarget
    return this.relics.fastOverdrive
      ? Math.max(2, base - this.cfg.relics.epicBumperChargeReduction)
      : base
  }

  subscribe(fn: MachineListener): () => void {
    this.listeners.push(fn)
    return () => {
      const i = this.listeners.indexOf(fn)
      if (i >= 0) this.listeners.splice(i, 1)
    }
  }

  get canStart(): boolean {
    return this.phase === 'READY'
  }

  rollMysteryOffer(): number[] | null {
    const table = this.cfg.mystery.triggerChanceByLoss
    const idx = Math.min(this.ctx.lossStreak, table.length - 1)
    const chance = table[idx] ?? 0
    if (chance <= 0) return null
    if (this.rng() < chance) {
      return drawMysteryStakes(this.rng, this.cfg)
    }
    return null
  }

  resetBumperCharge(): void {
    this.ctx.bumperCharge = 0
    this.notify()
  }

  /** 冲榜赛开启或结束时重置连胜与盘面计数 */
  resetSessionState(): void {
    if (this.phase !== 'IDLE') return
    this.ctx.comboCount = 0
    this.ctx.feverActive = false
    this.ctx.lossStreak = 0
    this.ctx.bumperCharge = 0
    this.ctx.lastSettle = null
    this.notify()
  }

  dispatch(e: GameEvent): void {
    switch (e.t) {
      case 'INSERT':
        this.onInsert(e.n)
        break
      case 'SET_MACHINE':
        this.onSetMachine(e.machineId)
        break
      case 'START_FREE_ROUND':
        this.onStartFreeRound(e.bet)
        break
      case 'START_DOUBLE_ROUND':
        this.onStartDoubleRound(e.stake)
        break
      case 'APPLY_GADGET':
        this.onApplyGadget(e.gadget)
        break
      case 'GATE_HIT':
        this.onGateHit()
        break
      case 'BOUNTY_PEG_HIT':
        this.onBountyPegHit(e.pegIndex)
        break
      case 'CONFIRM_BET':
        this.onConfirmBet()
        break
      case 'WINDOW_TIMEOUT':
        this.requirePhase('BET_WINDOW')
        this.enterFire()
        break
      case 'CHARGE_START':
        this.onChargeStart()
        break
      case 'CHARGE_END':
        this.onChargeEnd(e.power)
        break
      case 'BUMPER_HIT':
        this.onBumperHit(e.index)
        break
      case 'LANDED':
        this.onLanded(e.lane, e.companionLane)
        break
      case 'SETTLE_DONE':
        this.requirePhase('SETTLE')
        this.afterSettle()
        break
    }
  }

  tick(nowMs: number = this.now()): void {
    switch (this.phase) {
      case 'ROLL_MULT':
        if (nowMs >= this.ctx.rollEndTs) {
          this.enterBetWindow(nowMs)
        }
        break
      case 'BET_WINDOW':
        if (nowMs >= this.ctx.windowEndTs) this.enterFire()
        break
      case 'PHYSICS':
        if (nowMs - this.ctx.physicsStartTs > PHYSICS_SAFETY_MS) {
          this.onLanded(
            this.ctx.targetLane,
            this.ctx.companionTargetLane >= 0 ? this.ctx.companionTargetLane : undefined
          )
        }
        break
    }
  }

  // ---------- 事件处理 ----------

  private onSetMachine(machineId: MachineId): void {
    this.requirePhase('IDLE')
    this.ctx.machineId = machineId
    this.ctx.activeModifier = null
    this.ctx.bountyPegIndices = []
    this.ctx.bountyPegHits = []
    this.ctx.isGoldenBall = false
    this.notify()
  }

  private onInsert(n: number): void {
    if (this.phase !== 'IDLE' && this.phase !== 'READY' && this.phase !== 'BET_WINDOW') return
    if (this.ctx.isFreeRound || this.ctx.isDoubleRound) return
    if (n <= 0) return
    this.ctx.betTotal = Math.min(this.ctx.betTotal + n, this.cfg.bet.max)
    if (this.phase === 'IDLE' && this.ctx.betTotal >= this.cfg.bet.min) {
      this.setPhase('READY')
    } else {
      this.notify()
    }
  }

  private onStartFreeRound(bet: number): void {
    this.requirePhase('IDLE')
    const clamped = Math.max(this.cfg.bet.min, Math.min(this.cfg.bet.max, Math.round(bet)))
    this.ctx.betTotal = clamped
    this.ctx.isFreeRound = true
    this.ctx.lossStreak = 0
    this.ctx.roundSeq++
    this.enterRollMult(this.cfg.mult.rollAnimMs)
  }

  private onStartDoubleRound(stake: number): void {
    this.requirePhase('IDLE')
    if (stake <= 0) throw new Error('START_DOUBLE_ROUND requires positive stake')
    this.ctx.isDoubleRound = true
    this.ctx.doubleStake = stake
    this.ctx.betTotal = stake
    this.ctx.mult = 2
    this.ctx.baseMult = 2
    this.ctx.litLanes = [...this.cfg.doubleChallenge.litLanes]
    this.ctx.roundSeq++
    this.enterFire()
  }

  private onApplyGadget(gadget: GadgetId): void {
    if (this.ctx.isDoubleRound) throw new Error('Gadget illegal in double round')
    const m = this.machineDef
    if (gadget === 'reroll_mult') {
      this.requirePhase('BET_WINDOW')
      const hasExtraLamp = this.ctx.activeGadgets.includes('extra_lamp')
      const raw = rollHighMult(this.rng, this.cfg, m)
      this.ctx.baseMult = raw
      this.ctx.mult =
        this.ctx.activeModifier === 'overclock_mult' ? Math.ceil(raw * 1.5) : raw
      this.ctx.litLanes = this.buildLitLanes(
        raw,
        hasExtraLamp,
        this.ctx.activeModifier === 'wide_lamps' ? 2 : 0
      )
      this.ctx.rollEndTs = this.now() + Math.round(this.cfg.mult.rollAnimMs * 0.72)
      this.setPhase('ROLL_MULT')
      return
    }
    if (gadget === 'extra_lamp') {
      if (this.phase !== 'BET_WINDOW' && this.phase !== 'FIRE') {
        throw new Error(`extra_lamp illegal in ${this.phase}`)
      }
      const nextLane = pickAdjacentUnlitLane(this.ctx.litLanes, this.cfg.board.laneCount)
      if (nextLane >= 0) {
        this.ctx.litLanes = [...this.ctx.litLanes, nextLane].sort((a, b) => a - b)
      }
      if (!this.ctx.activeGadgets.includes('extra_lamp')) {
        this.ctx.activeGadgets = [...this.ctx.activeGadgets, 'extra_lamp']
      }
      this.notify()
      return
    }
    if (this.phase !== 'READY' && this.phase !== 'BET_WINDOW' && this.phase !== 'FIRE') {
      throw new Error(`${gadget} illegal in ${this.phase}`)
    }
    if (!this.ctx.activeGadgets.includes(gadget)) {
      this.ctx.activeGadgets = [...this.ctx.activeGadgets, gadget]
      this.notify()
    }
  }

  /** 球穿过顶部滑动奖励门：即时 +2× 倍数（NO.13 双门齐开可多次触发） */
  private onGateHit(): void {
    if (this.phase !== 'PHYSICS' || this.ctx.isDoubleRound) return
    this.ctx.gateHits++
    this.ctx.mult += this.cfg.bonusGate.multBonus
    this.notify()
  }

  /** NO.09 / NO.13 撞击通电赏金电弧钉（每颗钉单局最多计 1 次） */
  private onBountyPegHit(pegIndex: number): void {
    if (this.phase !== 'PHYSICS' || this.ctx.isDoubleRound) return
    if (!this.ctx.bountyPegIndices.includes(pegIndex)) return
    if (this.ctx.bountyPegHits.includes(pegIndex)) return
    this.ctx.bountyPegHits = [...this.ctx.bountyPegHits, pegIndex]
    this.notify()
  }

  private onConfirmBet(): void {
    if (this.phase === 'READY') {
      this.ctx.roundSeq++
      this.enterRollMult(this.cfg.mult.rollAnimMs)
    } else if (this.phase === 'BET_WINDOW') {
      this.enterFire()
    } else {
      throw new Error(`CONFIRM_BET illegal in ${this.phase}`)
    }
  }

  private onChargeStart(): void {
    if (this.phase === 'BET_WINDOW') {
      this.enterFire()
    }
    if (this.phase !== 'FIRE') {
      throw new Error(`CHARGE_START illegal in ${this.phase}`)
    }
    this.ctx.charging = true
    this.ctx.chargeStartTs = this.now()
    this.notify()
  }

  private onChargeEnd(power: number): void {
    this.requirePhase('FIRE')
    if (!this.ctx.charging) throw new Error('CHARGE_END without CHARGE_START')
    const p = Math.max(0, Math.min(1, power))
    const m = this.machineDef

    if (this.ctx.isDoubleRound) {
      this.ctx.targetLane = pickLane(
        this.rng,
        {
          mult: 2,
          power: p,
          litLanesOverride: this.ctx.litLanes,
          fixedWinChance: this.cfg.doubleChallenge.winChance,
          machine: m
        },
        this.cfg
      )
      this.ctx.companionTargetLane = -1
    } else {
      const hasLucky = this.ctx.activeGadgets.includes('lucky_bias')
      const hasTwin = this.ctx.activeGadgets.includes('twin_ball')
      const opts = {
        mult: this.ctx.mult,
        power: p,
        litLanesOverride: this.ctx.litLanes,
        hitRateBoost: hasLucky ? this.cfg.gadgetParams.luckyBiasBoost : 1,
        machine: m
      }
      this.ctx.targetLane = pickLane(this.rng, opts, this.cfg)
      this.ctx.companionTargetLane = hasTwin
        ? pickLane(this.rng, { ...opts, power: Math.min(1, p + 0.08) }, this.cfg)
        : -1
    }

    this.ctx.charging = false
    this.ctx.physicsStartTs = this.now()
    this.setPhase('PHYSICS')
  }

  private onBumperHit(_index: number): void {
    this.ctx.bumperHits++
    const chargeInc = this.ctx.activeModifier === 'bumper_frenzy' ? 2 : 1
    this.ctx.bumperCharge += chargeInc
    this.notify()
  }

  private onLanded(lane: number, companionLane?: number): void {
    this.requirePhase('PHYSICS')
    if (lane !== this.ctx.targetLane) {
      throw new Error(`LANDED lane ${lane} !== target ${this.ctx.targetLane}`)
    }
    const compTarget = this.ctx.companionTargetLane
    if (compTarget >= 0 && companionLane !== undefined && companionLane !== compTarget) {
      throw new Error(`LANDED companionLane ${companionLane} !== target ${compTarget}`)
    }

    const m = this.machineDef
    const relics = this.relics

    // 1. 翻倍博弈闪电局（按净增弹珠数 doubleStake 换算积分，避免重复计分）
    if (this.ctx.isDoubleRound) {
      const win = this.ctx.litLanes.indexOf(lane) >= 0
      const winPoints = win ? calcWinPoints(this.ctx.doubleStake, this.cfg) : 0
      const settle: SettleResult = {
        isWin: win,
        winBalls: win ? this.ctx.doubleStake * 2 : 0,
        winPoints,
        totalPoints: winPoints,
        isDoubleRound: true,
        doubleStake: this.ctx.doubleStake,
        cards: 0,
        cardIds: []
      }
      this.ctx.isWin = win
      this.ctx.lastSettle = settle
      this.ctx.settleStartTs = this.now()
      this.setPhase('SETTLE')
      return
    }

    // 2. 常规 / 免费盲盒 / 双球局
    const primaryWin = this.ctx.litLanes.indexOf(lane) >= 0
    const compWin = compTarget >= 0 && this.ctx.litLanes.indexOf(compTarget) >= 0
    const anyWin = primaryWin || compWin
    const doubleHit = primaryWin && compWin

    const winningLane = primaryWin ? lane : compWin ? compTarget : lane
    const settle: SettleResult = anyWin
      ? computeSettle(
          this.rng,
          this.ctx.betTotal,
          this.ctx.mult,
          winningLane,
          this.cfg,
          this.ctx.litLanes,
          m
        )
      : { isWin: false, winBalls: 0, winPoints: 0, totalPoints: 0, cards: 0, cardIds: [] }

    if (this.ctx.gateHits > 0) {
      settle.bonusGateTriggered = true
    }

    // NO.09 / NO.13 赏金电弧钉三连撞过载（无论是否中红灯均发放 +15 珠；NO.09 额外抽 1 张图鉴卡）
    if (this.ctx.bountyPegHits.length >= this.cfg.bountyPegs.comboTarget) {
      settle.bountyComboTriggered = true
      settle.winBalls += this.cfg.bountyPegs.comboBonusBalls
      if (m.signatureFeature === 'bounty_slots') {
        const bonusCard = drawCardForMult(
          this.rng,
          this.ctx.mult,
          this.cfg.cardPool,
          m.cardRarityBoost
        )
        settle.cards++
        settle.cardIds.push(bonusCard.id)
      }
    }

    this.ctx.isWin = settle.isWin
    if (settle.isWin) {
      this.ctx.lossStreak = 0
      this.ctx.comboCount++
      if (this.ctx.comboCount >= this.cfg.combo.feverThreshold) {
        this.ctx.feverActive = true
        // NO.04 经典机专属：达成 3 连胜（或每满 3 连胜倍数）触发 FEVER 十连珠狂潮！
        if (
          m.signatureFeature === 'golden_rush' &&
          this.ctx.comboCount % this.cfg.combo.feverThreshold === 0
        ) {
          settle.feverRushTriggered = true
        }
      }
      if (this.ctx.comboCount > 1 && settle.winBalls > 0) {
        const bonus = Math.floor(
          settle.winBalls * (this.ctx.comboCount - 1) * this.cfg.combo.bonusPerCombo
        )
        settle.winBalls += bonus
      }
      if (doubleHit) {
        settle.doubleHit = true
        if (settle.winBalls > 0) {
          settle.winBalls = Math.round(settle.winBalls * this.cfg.gadgetParams.twinDoubleHitMult)
        }
      }
      // NO.04 鎏金重球：命中享 1.5× 暴击 + 保底至少 1 张图鉴卡
      if (this.ctx.isGoldenBall) {
        settle.goldenBallHit = true
        settle.winBalls = Math.round(settle.winBalls * this.cfg.goldenBall.winMult)
        if (settle.cards < this.cfg.goldenBall.guaranteedCards) {
          const card = drawCardForMult(
            this.rng,
            this.ctx.mult,
            this.cfg.cardPool,
            m.cardRarityBoost
          )
          settle.cards++
          settle.cardIds.push(card.id)
        }
      }
      // SSR 御守锦鲤卡永久光环：中奖退珠额外 +5%
      if (relics.koiAura && settle.winBalls > 0) {
        settle.winBalls += Math.max(1, Math.round(settle.winBalls * this.cfg.relics.legendWinBallsBonus))
      }
      // NO.07 狂暴高倍机专属：单灯高倍档（≥12×）穿过顶部奖励门并命中亮灯 → 清空机械 JACKPOT 奖池！
      if (
        m.signatureFeature === 'jackpot' &&
        this.ctx.gateHits > 0 &&
        this.ctx.baseMult >= this.cfg.jackpot.minSingleLampMult
      ) {
        const pool = Math.max(0, Math.floor(this.getJackpotPool()))
        if (pool > 0) {
          settle.jackpotWon = pool
          settle.winBalls += pool
        }
      }
    } else {
      this.ctx.comboCount = 0
      this.ctx.feverActive = false
      if (!this.ctx.isFreeRound) {
        this.ctx.lossStreak++
      }
      // NO.09 集卡专机特权：落入翡翠抽卡槽（1/12 号轨）未中红灯也可抽 1 张图鉴卡（不额外加积分）
      const hitCollectorSlot =
        m.cardSlotLanes.indexOf(lane) >= 0 ||
        (compTarget >= 0 && m.cardSlotLanes.indexOf(compTarget) >= 0)
      if (hitCollectorSlot) {
        const slotCard = drawCardForMult(this.rng, this.ctx.mult, this.cfg.cardPool, m.cardRarityBoost)
        settle.collectorSlotHit = true
        settle.cards++
        settle.cardIds.push(slotCard.id)
      }
      if (this.ctx.activeGadgets.includes('shield') && !this.ctx.isFreeRound) {
        settle.refundedBalls = Math.max(
          1,
          Math.round(this.ctx.betTotal * this.cfg.gadgetParams.shieldRefundRate)
        )
      }
    }

    // 积分严格按最终获得的弹珠数换算（含暴击 / 奖池 / 电弧三连撞退珠；未获弹珠则严格为 0 分）
    const finalPts = calcWinPoints(settle.winBalls, this.cfg)
    settle.winPoints = finalPts
    settle.totalPoints = finalPts

    this.ctx.lastSettle = settle
    this.ctx.settleStartTs = this.now()
    this.setPhase('SETTLE')
  }

  private buildLitLanes(
    baseMult: number,
    includeExtraLamp = false,
    extraBonusCount = 0
  ): number[] {
    const lit = [...litLanesOf(baseMult, this.cfg, this.machineDef)]
    if (this.ctx.feverActive && lit.length > 0) {
      const next = pickAdjacentUnlitLane(lit, this.cfg.board.laneCount)
      if (next >= 0) lit.push(next)
    }
    if (includeExtraLamp) {
      const next = pickAdjacentUnlitLane(lit, this.cfg.board.laneCount)
      if (next >= 0) lit.push(next)
    }
    for (let i = 0; i < extraBonusCount; i++) {
      const next = pickAdjacentUnlitLane(lit, this.cfg.board.laneCount)
      if (next >= 0) lit.push(next)
    }
    lit.sort((a, b) => a - b)
    return lit
  }

  private enterRollMult(animMs: number): void {
    const m = this.machineDef
    const rawMult = rollMult(this.rng, this.cfg, m)
    this.ctx.baseMult = rawMult
    this.ctx.overloadTriggered = false
    this.ctx.activeModifier = null
    this.ctx.bountyPegIndices = []
    this.ctx.bountyPegHits = []
    this.ctx.isGoldenBall = false

    // NO.04 经典均衡机：满充能自动升级鎏金重球
    if (
      m.signatureFeature === 'golden_rush' &&
      !this.ctx.isFreeRound &&
      this.isGoldenBallReady()
    ) {
      this.ctx.isGoldenBall = true
    }

    // NO.13 命运改装机：每局自动翻出 1 张 Roguelike 机械词条
    if (m.signatureFeature === 'modifiers') {
      this.ctx.activeModifier = rollModifier(this.rng, this.cfg).id
    }

    // NO.09（固定 3 颗）与 NO.13 电弧风暴词条（4 颗）：随机点亮赏金电弧钉
    const bountyCount =
      this.ctx.activeModifier === 'bounty_storm'
        ? this.cfg.bountyPegs.stormCount
        : m.signatureFeature === 'bounty_slots'
          ? this.cfg.bountyPegs.count
          : 0
    if (bountyCount > 0) {
      const candidates = this.getBountyCandidates
        ? this.getBountyCandidates()
        : defaultBountyCandidates(m)
      this.ctx.bountyPegIndices = pickBountyPegIndices(this.rng, candidates, bountyCount)
    }

    this.ctx.mult =
      this.ctx.activeModifier === 'overclock_mult' ? Math.ceil(rawMult * 1.5) : rawMult

    const extraLampsFromMod = this.ctx.activeModifier === 'wide_lamps' ? 2 : 0
    const lit = this.buildLitLanes(rawMult, false, extraLampsFromMod)

    // 高倍单灯档位小概率触发电路过载多亮 1 灯
    if (
      lit.length === 1 &&
      !this.ctx.feverActive &&
      this.rng() < this.cfg.mystery.highMultOverloadChance
    ) {
      const bonusLane = pickAdjacentUnlitLane(lit, this.cfg.board.laneCount)
      if (bonusLane >= 0) {
        lit.push(bonusLane)
        lit.sort((a, b) => a - b)
        this.ctx.overloadTriggered = true
      }
    }
    this.ctx.litLanes = lit
    this.ctx.rollEndTs = this.now() + animMs
    this.setPhase('ROLL_MULT')
  }

  private enterBetWindow(nowMs: number): void {
    this.ctx.windowEndTs = nowMs + this.cfg.bet.windowMs
    this.setPhase('BET_WINDOW')
  }

  private enterFire(): void {
    this.setPhase('FIRE')
  }

  private afterSettle(): void {
    this.setPhase('BONUS_CHECK')
    this.resetRound()
    this.setPhase('IDLE')
  }

  private resetRound(): void {
    this.ctx.betTotal = 0
    this.ctx.mult = 0
    this.ctx.baseMult = 0
    this.ctx.litLanes = []
    this.ctx.targetLane = -1
    this.ctx.companionTargetLane = -1
    this.ctx.isWin = false
    this.ctx.charging = false
    this.ctx.isFreeRound = false
    this.ctx.overloadTriggered = false
    this.ctx.isDoubleRound = false
    this.ctx.doubleStake = 0
    this.ctx.isGoldenBall = false
    this.ctx.activeModifier = null
    this.ctx.bountyPegIndices = []
    this.ctx.bountyPegHits = []
    this.ctx.gateHits = 0
    this.ctx.activeGadgets = []
    this.ctx.bumperHits = 0
  }

  private requirePhase(p: Phase): void {
    if (this.phase !== p) throw new Error(`event illegal in ${this.phase} (expect ${p})`)
  }

  private setPhase(p: Phase): void {
    this.phase = p
    this.notify()
  }

  private notify(): void {
    this.version++
    for (let i = 0; i < this.listeners.length; i++) {
      this.listeners[i](this.phase, this.ctx)
    }
  }
}
