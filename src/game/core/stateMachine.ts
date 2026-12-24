import { CONFIG, type GadgetId } from '../../config/config'
import {
  computeSettle,
  drawCard,
  drawMysteryStakes,
  litLanesOf,
  pickAdjacentUnlitLane,
  pickLane,
  rollHighMult,
  rollMult
} from './lottery'
import type { RNG } from './rng'
import type { GameEvent, GameMode, Phase, RoundContext, SettleResult } from './types'

/**
 * 一局状态机：
 * IDLE → READY → ROLL_MULT → BET_WINDOW → FIRE → PHYSICS → SETTLE → BONUS_CHECK → IDLE
 *
 * 扩展支持：
 * - 老板暗箱免费盲盒局（START_FREE_ROUND）
 * - 5 款积分黑科技道具（APPLY_GADGET：邻灯扩充 / 倍数重摇 / 双球齐发 / 幸运偏磁 / 止损保险丝）
 * - 中奖后翻倍博弈闪电局（START_DOUBLE_ROUND：亮 6 灯 50% 胜率）
 * - 高倍电路过载加灯 & 黄金蘑菇钉 5 格充能
 */

export type MachineListener = (phase: Phase, ctx: RoundContext) => void

export interface MachineDeps {
  rng: RNG
  getMode?: () => GameMode
  now?: () => number
  cfg?: typeof CONFIG
}

const PHYSICS_SAFETY_MS = 8000

function freshCtx(mode: GameMode): RoundContext {
  return {
    betTotal: 0,
    mult: 0,
    litLanes: [],
    targetLane: -1,
    companionTargetLane: -1,
    isWin: false,
    mode,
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
  private getMode: () => GameMode
  private now: () => number
  private listeners: MachineListener[] = []
  version = 0

  constructor(deps: MachineDeps) {
    this.cfg = deps.cfg ?? CONFIG
    this.rng = deps.rng
    this.getMode = deps.getMode ?? (() => 'ball')
    this.now = deps.now ?? Date.now
    this.ctx = freshCtx(this.getMode())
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

  /** 判断当前连黑次数是否触发「老板暗箱免费盲盒局」，若触发则返回 3 个候选免费筹码 */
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

  /** 消费满格的蘑菇钉充能（由引擎在喷泉触发时重置为 0） */
  resetBumperCharge(): void {
    this.ctx.bumperCharge = 0
    this.notify()
  }

  dispatch(e: GameEvent): void {
    switch (e.t) {
      case 'INSERT':
        this.onInsert(e.n)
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
    this.ctx.mode = this.getMode()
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
    this.ctx.mode = 'ball'
    this.ctx.litLanes = [...this.cfg.doubleChallenge.litLanes]
    this.ctx.roundSeq++
    this.enterFire()
  }

  private onApplyGadget(gadget: GadgetId): void {
    if (this.ctx.isDoubleRound) throw new Error('Gadget illegal in double round')
    if (gadget === 'reroll_mult') {
      this.requirePhase('BET_WINDOW')
      const hasExtraLamp = this.ctx.activeGadgets.includes('extra_lamp')
      this.ctx.mult = rollHighMult(this.rng, this.cfg)
      this.ctx.litLanes = this.buildLitLanes(this.ctx.mult, hasExtraLamp)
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

  private onConfirmBet(): void {
    if (this.phase === 'READY') {
      this.ctx.mode = this.getMode()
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

    if (this.ctx.isDoubleRound) {
      this.ctx.targetLane = pickLane(
        this.rng,
        {
          mult: 2,
          power: p,
          mode: 'ball',
          litLanesOverride: this.ctx.litLanes,
          fixedWinChance: this.cfg.doubleChallenge.winChance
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
        mode: this.ctx.mode,
        litLanesOverride: this.ctx.litLanes,
        hitRateBoost: hasLucky ? this.cfg.gadgetParams.luckyBiasBoost : 1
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
    this.ctx.bumperCharge++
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

    // 1. 翻倍博弈闪电局独立结算
    if (this.ctx.isDoubleRound) {
      const win = this.ctx.litLanes.indexOf(lane) >= 0
      const winPoints = win ? Math.max(2, Math.floor(this.ctx.doubleStake / this.cfg.card.ballWinPointsDivisor)) : 0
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

    // 2. 常规 / 免费盲盒 / 双球局结算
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
          this.ctx.mode,
          this.cfg,
          this.ctx.litLanes
        )
      : { isWin: false, winBalls: 0, winPoints: 0, totalPoints: 0, cards: 0, cardIds: [] }

    this.ctx.isWin = settle.isWin
    if (settle.isWin) {
      this.ctx.lossStreak = 0
      this.ctx.comboCount++
      if (this.ctx.comboCount >= this.cfg.combo.feverThreshold) {
        this.ctx.feverActive = true
      }
      if (this.ctx.comboCount > 1 && settle.winBalls > 0) {
        const bonus = Math.floor(settle.winBalls * (this.ctx.comboCount - 1) * this.cfg.combo.bonusPerCombo)
        settle.winBalls += bonus
      }
      // 双球同时命中：1.5× 双星暴击或额外赠卡
      if (doubleHit) {
        settle.doubleHit = true
        if (this.ctx.mode === 'card') {
          const extra = drawCard(this.rng, this.cfg.cardPool)
          settle.cards++
          settle.cardIds.push(extra.id)
          settle.totalPoints = (settle.totalPoints ?? 0) + extra.points
        } else if (settle.winBalls > 0) {
          settle.winBalls = Math.round(settle.winBalls * this.cfg.gadgetParams.twinDoubleHitMult)
        }
      }
    } else {
      this.ctx.comboCount = 0
      this.ctx.feverActive = false
      if (!this.ctx.isFreeRound) {
        this.ctx.lossStreak++
        // 付费局未中奖：按投珠数发放保底参与积分（每 10 珠 +1 分，至少 +1 分）
        if (this.ctx.betTotal > 0) {
          const loyalty = Math.max(1, Math.floor(this.ctx.betTotal / this.cfg.card.missLoyaltyDivisor))
          settle.winPoints = loyalty
          settle.totalPoints = loyalty
        }
      }
      // 止损保险丝：未命中返还 60% 本金
      if (this.ctx.activeGadgets.includes('shield') && !this.ctx.isFreeRound) {
        settle.refundedBalls = Math.max(
          1,
          Math.round(this.ctx.betTotal * this.cfg.gadgetParams.shieldRefundRate)
        )
      }
    }

    this.ctx.lastSettle = settle
    this.ctx.settleStartTs = this.now()
    this.setPhase('SETTLE')
  }

  // ---------- 阶段进入 ----------

  private buildLitLanes(mult: number, includeExtraLamp = false): number[] {
    const lit = [...litLanesOf(mult, this.cfg)]
    if (this.ctx.feverActive && lit.length > 0) {
      const next = pickAdjacentUnlitLane(lit, this.cfg.board.laneCount)
      if (next >= 0) lit.push(next)
    }
    if (includeExtraLamp) {
      const next = pickAdjacentUnlitLane(lit, this.cfg.board.laneCount)
      if (next >= 0) lit.push(next)
    }
    lit.sort((a, b) => a - b)
    return lit
  }

  private enterRollMult(animMs: number): void {
    this.ctx.mult = rollMult(this.rng, this.cfg)
    this.ctx.overloadTriggered = false
    const lit = this.buildLitLanes(this.ctx.mult, false)
    // 突发小惊喜：摇出 8×/10× 单灯档位时有概率触发电路过载多亮 1 灯
    if (
      this.ctx.mult >= 8 &&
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
    this.ctx.litLanes = []
    this.ctx.targetLane = -1
    this.ctx.companionTargetLane = -1
    this.ctx.isWin = false
    this.ctx.charging = false
    this.ctx.isFreeRound = false
    this.ctx.overloadTriggered = false
    this.ctx.isDoubleRound = false
    this.ctx.doubleStake = 0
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
