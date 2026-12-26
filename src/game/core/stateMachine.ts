import {
  CONFIG,
  getMachineDef,
  type GadgetId,
  type MachineDef,
  type MachineId,
  type ModifierDef,
  type ModifierId
} from '../../config/config'
import {
  calcWinPoints,
  computeSettle,
  drawCardForMult,
  drawModifierChoices,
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
 * - NO.13 命运改装机：3 局肉鸽改装契约（3 选 1 抽牌，最多 2 张联动，10 张平衡词条含双刃剑/物理变异/蓄力甜蜜点）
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
const EXTENDED_PHYSICS_SAFETY_MS = 12000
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
    activeModifiers: [],
    modifierCycleRound: 0,
    crosswindDir: 0,
    sweetSpotRange: null,
    sweetSpotHit: false,
    pegHits: 0,
    portalWarps: 0,
    activePulseUsed: false,
    clutchPulseHit: false,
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
  private skippedSecondModifier = false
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

  /** 判断 NO.13 当前是否持有指定词条 */
  hasModifier(id: ModifierId): boolean {
    return this.ctx.activeModifiers.includes(id)
  }

  /** NO.13 是否需要在本局开球前弹出「3 选 1 改装抽牌」 */
  get needsModifierDraft(): boolean {
    if (this.machineDef.signatureFeature !== 'modifiers') return false
    if (this.phase !== 'IDLE' && this.phase !== 'READY') return false
    if (this.ctx.activeModifiers.length === 0) return true
    if (
      this.ctx.modifierCycleRound === 1 &&
      this.ctx.activeModifiers.length < this.cfg.roguelike.maxActiveModifiers &&
      !this.skippedSecondModifier
    ) {
      return true
    }
    return false
  }

  /** 为 NO.13 生成 3 选 1 候选改装词条（自动排除当前已持有词条） */
  rollModifierDraftChoices(): ModifierDef[] {
    return drawModifierChoices(this.rng, this.ctx.activeModifiers, this.cfg)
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

  /** 冲榜赛开启或结束时重置连胜、盘面计数与 NO.13 改装周期 */
  resetSessionState(): void {
    if (this.phase !== 'IDLE') return
    this.ctx.comboCount = 0
    this.ctx.feverActive = false
    this.ctx.lossStreak = 0
    this.ctx.bumperCharge = 0
    this.ctx.lastSettle = null
    this.clearModifierCycle()
    this.notify()
  }

  private clearModifierCycle(): void {
    this.ctx.activeModifiers = []
    this.ctx.activeModifier = null
    this.ctx.modifierCycleRound = 0
    this.ctx.crosswindDir = 0
    this.ctx.sweetSpotRange = null
    this.ctx.sweetSpotHit = false
    this.skippedSecondModifier = false
  }

  dispatch(e: GameEvent): void {
    switch (e.t) {
      case 'INSERT':
        this.onInsert(e.n)
        break
      case 'SET_MACHINE':
        this.onSetMachine(e.machineId)
        break
      case 'SELECT_MODIFIER':
        this.onSelectModifier(e.modifierId)
        break
      case 'SKIP_SECOND_MODIFIER':
        this.onSkipSecondModifier()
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
      case 'PEG_HIT':
        this.onPegHit()
        break
      case 'PORTAL_WARP':
        this.onPortalWarp()
        break
      case 'ACTIVE_PULSE':
        this.onActivePulse(e.isClutch)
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
      case 'PHYSICS': {
        const feat = this.machineDef.signatureFeature
        const extended =
          this.hasModifier('low_gravity') || feat === 'quantum_portal' || feat === 'active_pulse'
        const limit = extended ? EXTENDED_PHYSICS_SAFETY_MS : PHYSICS_SAFETY_MS
        if (nowMs - this.ctx.physicsStartTs > limit) {
          const fallbackLane = this.ctx.targetLane >= 0 ? this.ctx.targetLane : 5
          this.onLanded(
            fallbackLane,
            this.ctx.companionTargetLane >= 0 ? this.ctx.companionTargetLane : undefined
          )
        }
        break
      }
    }
  }

  // ---------- 事件处理 ----------

  private onSetMachine(machineId: MachineId): void {
    this.requirePhase('IDLE')
    this.ctx.machineId = machineId
    this.clearModifierCycle()
    this.ctx.bountyPegIndices = []
    this.ctx.bountyPegHits = []
    this.ctx.isGoldenBall = false
    this.notify()
  }

  /** NO.13 玩家从 3 选 1 改装面板选定词条 */
  private onSelectModifier(modifierId: ModifierId): void {
    if (this.machineDef.signatureFeature !== 'modifiers') return
    if (this.phase !== 'IDLE' && this.phase !== 'READY') return
    if (!this.cfg.modifiers.some((m) => m.id === modifierId)) return
    if (this.ctx.activeModifiers.includes(modifierId)) return

    const next = [...this.ctx.activeModifiers, modifierId].slice(
      -this.cfg.roguelike.maxActiveModifiers
    )
    this.ctx.activeModifiers = next
    this.ctx.activeModifier = next[0] ?? null
    this.notify()
  }

  private onSkipSecondModifier(): void {
    if (this.machineDef.signatureFeature !== 'modifiers') return
    this.skippedSecondModifier = true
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
    this.ctx.sweetSpotRange = null
    this.ctx.sweetSpotHit = false
    this.ctx.crosswindDir = 0
    this.ctx.roundSeq++
    this.enterFire()
  }

  /** 根据基础倍数与当前激活的 NO.13 词条组合计算最终倍数与亮灯轨道 */
  private applyModifiersToMultAndLamps(
    rawMult: number,
    includeExtraLampGadget: boolean
  ): { mult: number; lit: number[] } {
    const rl = this.cfg.roguelike
    let mult = rawMult
    if (this.hasModifier('glass_cannon')) {
      mult = Math.ceil(mult * rl.glassCannonMultScale)
    }
    if (this.hasModifier('edge_ambush')) {
      mult += rl.edgeAmbushMultBonus
    }

    const baseLitCount = litLanesOf(rawMult, this.cfg, this.machineDef).length
    const extraLamps = this.hasModifier('crosswind') && baseLitCount <= 2 ? 1 : 0
    let lit = this.buildLitLanes(rawMult, includeExtraLampGadget, extraLamps)

    // 玻璃大炮代价：亮 >=2 灯时熄灭 1 盏（从中间位置移除，减少高权重轨）
    if (this.hasModifier('glass_cannon') && lit.length >= 2) {
      const removeIdx = Math.floor(lit.length / 2)
      lit.splice(removeIdx, 1)
    }

    // 边缘奇袭：压缩并转移至最外侧 1/12 号边缘轨（高倍单灯保留 1 盏）
    if (this.hasModifier('edge_ambush') && lit.length > 0) {
      const count = lit.length >= 2 ? Math.min(2, rl.edgeLanesPriority.length) : 1
      lit = rl.edgeLanesPriority.slice(0, count).sort((a, b) => a - b)
    }

    return { mult, lit }
  }

  private onApplyGadget(gadget: GadgetId): void {
    if (this.ctx.isDoubleRound) throw new Error('Gadget illegal in double round')
    const m = this.machineDef
    if (gadget === 'reroll_mult') {
      this.requirePhase('BET_WINDOW')
      const hasExtraLamp = this.ctx.activeGadgets.includes('extra_lamp')
      const raw = rollHighMult(this.rng, this.cfg, m)
      this.ctx.baseMult = raw
      const applied = this.applyModifiersToMultAndLamps(raw, hasExtraLamp)
      this.ctx.mult = applied.mult
      this.ctx.litLanes = applied.lit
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

  /** 球穿过顶部滑动奖励门：即时 +2× 倍数（NO.13 双门巡航可连穿 +4×） */
  private onGateHit(): void {
    if (this.phase !== 'PHYSICS' || this.ctx.isDoubleRound) return
    this.ctx.gateHits++
    this.ctx.mult += this.cfg.bonusGate.multBonus
    this.notify()
  }

  /** 记录本局普通钉碰撞次数（用于 NO.13 超级橡胶钉连撞彩蛋） */
  private onPegHit(): void {
    if (this.phase !== 'PHYSICS' || this.ctx.isDoubleRound) return
    this.ctx.pegHits++
  }

  /** NO.21 量子传送门机：穿越传送门即时 +2× 倍数（每局最多叠加 maxWarpsPerBall 次） */
  private onPortalWarp(): void {
    if (this.phase !== 'PHYSICS' || this.ctx.isDoubleRound) return
    if (this.ctx.portalWarps >= this.cfg.quantumPortal.maxWarpsPerBall) return
    this.ctx.portalWarps++
    this.ctx.mult += this.cfg.quantumPortal.warpMultBonus
    this.notify()
  }

  /** NO.24 脉冲微操机：空中电磁上挑救球（压哨区命中即时 +2×） */
  private onActivePulse(isClutch: boolean): void {
    if (this.phase !== 'PHYSICS' || this.ctx.activePulseUsed) return
    this.ctx.activePulseUsed = true
    if (isClutch && !this.ctx.isDoubleRound) {
      this.ctx.clutchPulseHit = true
      this.ctx.mult += this.cfg.activePulse.clutchMultBonus
    }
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

    // NO.13 蓄力甜蜜点：精准松手命中黄金区间即时 +2× 倍数！
    if (
      !this.ctx.isDoubleRound &&
      this.hasModifier('sweet_spot') &&
      this.ctx.sweetSpotRange &&
      p >= this.ctx.sweetSpotRange[0] &&
      p <= this.ctx.sweetSpotRange[1]
    ) {
      this.ctx.sweetSpotHit = true
      this.ctx.mult += this.cfg.roguelike.sweetSpotMultBonus
    }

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
    } else if (m.signatureFeature === 'active_pulse') {
      // NO.24 脉冲微操机：100% 纯自由物理模式（targetLane = -1，完全由蓄力与空中脉冲救球决定落道）
      this.ctx.targetLane = -1
      const hasTwin = this.ctx.activeGadgets.includes('twin_ball')
      this.ctx.companionTargetLane = hasTwin ? -2 : -1
    } else {
      const hasLucky = this.ctx.activeGadgets.includes('lucky_bias')
      const hasTwin = this.ctx.activeGadgets.includes('twin_ball') || this.hasModifier('twin_split')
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
    const chargeInc = this.hasModifier('low_gravity') ? 2 : 1
    this.ctx.bumperCharge += chargeInc
    this.notify()
  }

  private onLanded(lane: number, companionLane?: number): void {
    this.requirePhase('PHYSICS')
    // 非自由物理模式严格校验预定落点一致性；NO.24 自由物理模式（targetLane === -1）接受真实自然落道
    if (this.ctx.targetLane >= 0 && lane !== this.ctx.targetLane) {
      throw new Error(`LANDED lane ${lane} !== target ${this.ctx.targetLane}`)
    }
    const compTarget = this.ctx.companionTargetLane
    if (compTarget >= 0 && companionLane !== undefined && companionLane !== compTarget) {
      throw new Error(`LANDED companionLane ${companionLane} !== target ${compTarget}`)
    }
    if (this.ctx.targetLane < 0) {
      this.ctx.targetLane = lane
    }
    const resolvedCompLane =
      compTarget >= 0
        ? compTarget
        : compTarget === -2 && companionLane !== undefined
          ? companionLane
          : -1

    const m = this.machineDef
    const relics = this.relics
    const rl = this.cfg.roguelike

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
    const compWin = resolvedCompLane >= 0 && this.ctx.litLanes.indexOf(resolvedCompLane) >= 0
    const anyWin = primaryWin || compWin
    const doubleHit = primaryWin && compWin

    const winningLane = primaryWin ? lane : compWin ? resolvedCompLane : lane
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
    if (this.ctx.sweetSpotHit) {
      settle.sweetSpotHit = true
    }
    if (this.ctx.portalWarps > 0) {
      settle.portalWarps = this.ctx.portalWarps
    }
    if (this.ctx.clutchPulseHit) {
      settle.clutchPulseHit = true
    }

    // NO.09 / NO.13 赏金电弧钉三连撞过载（无论是否中红灯均发放；NO.09 额外抽 1 张图鉴卡）
    if (this.ctx.bountyPegHits.length >= this.cfg.bountyPegs.comboTarget) {
      settle.bountyComboTriggered = true
      const comboBalls =
        m.signatureFeature === 'modifiers'
          ? rl.bountyStormComboBalls
          : this.cfg.bountyPegs.comboBonusBalls
      settle.winBalls += comboBalls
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

    // NO.13 超级橡胶钉：单局普通钉累计撞击 >= 16 次解锁 +8 珠连撞彩蛋
    if (this.hasModifier('super_bounce') && this.ctx.pegHits >= rl.superBounceComboHits) {
      settle.pinComboTriggered = true
      settle.winBalls += rl.superBounceComboBalls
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

      // 双球结算：若是 NO.13「双珠折半」且未消耗双球道具，单中 0.55× / 双中 1.4×
      const isTwinSplitOnly =
        this.hasModifier('twin_split') && !this.ctx.activeGadgets.includes('twin_ball')
      if (doubleHit) {
        settle.doubleHit = true
        if (settle.winBalls > 0) {
          const multFactor = isTwinSplitOnly
            ? rl.twinSplitDoubleScale
            : this.cfg.gadgetParams.twinDoubleHitMult
          settle.winBalls = Math.round(settle.winBalls * multFactor)
        }
      } else if (isTwinSplitOnly && settle.winBalls > 0) {
        settle.winBalls = Math.max(1, Math.round(settle.winBalls * rl.twinSplitSingleScale))
      }

      // NO.13 孤注一掷：命中亮灯退珠额外 ×1.18
      if (this.hasModifier('all_in') && settle.winBalls > 0) {
        settle.winBalls = Math.round(settle.winBalls * rl.allInWinScale)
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
        (resolvedCompLane >= 0 && m.cardSlotLanes.indexOf(resolvedCompLane) >= 0)
      if (hitCollectorSlot) {
        const slotCard = drawCardForMult(this.rng, this.ctx.mult, this.cfg.cardPool, m.cardRarityBoost)
        settle.collectorSlotHit = true
        settle.cards++
        settle.cardIds.push(slotCard.id)
      }
      // NO.13「孤注一掷」禁用止损返还
      if (
        this.ctx.activeGadgets.includes('shield') &&
        !this.ctx.isFreeRound &&
        !this.hasModifier('all_in')
      ) {
        settle.refundedBalls = Math.max(
          1,
          Math.round(this.ctx.betTotal * this.cfg.gadgetParams.shieldRefundRate)
        )
      }
    }

    // 积分严格按最终获得的弹珠数换算（含暴击 / 奖池 / 电弧三连撞 / 连撞彩蛋退珠；未获弹珠则严格为 0 分）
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
    this.ctx.bountyPegIndices = []
    this.ctx.bountyPegHits = []
    this.ctx.isGoldenBall = false
    this.ctx.sweetSpotHit = false
    this.ctx.sweetSpotRange = null
    this.ctx.crosswindDir = 0
    this.ctx.pegHits = 0
    this.ctx.portalWarps = 0
    this.ctx.activePulseUsed = false
    this.ctx.clutchPulseHit = false

    // NO.04 经典均衡机：满充能自动升级鎏金重球
    if (
      m.signatureFeature === 'golden_rush' &&
      !this.ctx.isFreeRound &&
      this.isGoldenBallReady()
    ) {
      this.ctx.isGoldenBall = true
    }

    // NO.13 命运改装机：若尚未通过 3 选 1 选定词条，自动兜底抽取 1 张
    if (m.signatureFeature === 'modifiers') {
      if (this.ctx.activeModifiers.length === 0) {
        const rolled = rollModifier(this.rng, this.cfg).id
        this.ctx.activeModifiers = [rolled]
        this.ctx.activeModifier = rolled
      } else {
        this.ctx.activeModifier = this.ctx.activeModifiers[0] ?? null
      }
      if (this.hasModifier('crosswind')) {
        this.ctx.crosswindDir = this.rng() < 0.5 ? -1 : 1
      }
      if (this.hasModifier('sweet_spot')) {
        const w = this.cfg.roguelike.sweetSpotWidth
        const start = Number((0.3 + this.rng() * (0.88 - w - 0.3)).toFixed(2))
        this.ctx.sweetSpotRange = [start, Number((start + w).toFixed(2))]
      }
    } else {
      this.ctx.activeModifiers = []
      this.ctx.activeModifier = null
    }

    // NO.09（固定 3 颗）与 NO.13 电弧风暴词条（4 颗）：随机点亮赏金电弧钉
    const bountyCount = this.hasModifier('bounty_storm')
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

    const applied = this.applyModifiersToMultAndLamps(rawMult, false)
    this.ctx.mult = applied.mult
    const lit = applied.lit

    // 高倍单灯档位小概率触发电路过载多亮 1 灯（NO.13 电弧风暴词条禁用过载加灯以平衡 EV）
    if (
      lit.length === 1 &&
      !this.ctx.feverActive &&
      !this.hasModifier('bounty_storm') &&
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
    const wasDouble = this.ctx.isDoubleRound
    this.setPhase('BONUS_CHECK')
    this.resetRound(wasDouble)
    this.setPhase('IDLE')
  }

  private resetRound(wasDoubleRound = false): void {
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
    this.ctx.bountyPegIndices = []
    this.ctx.bountyPegHits = []
    this.ctx.gateHits = 0
    this.ctx.activeGadgets = []
    this.ctx.bumperHits = 0
    this.ctx.pegHits = 0
    this.ctx.portalWarps = 0
    this.ctx.activePulseUsed = false
    this.ctx.clutchPulseHit = false
    this.ctx.crosswindDir = 0
    this.ctx.sweetSpotRange = null
    this.ctx.sweetSpotHit = false

    // NO.13 推进 3 局改装契约周期（满 3 局后自动清盘，下局重新 3 选 1 构筑）
    if (this.machineDef.signatureFeature === 'modifiers' && !wasDoubleRound) {
      this.ctx.modifierCycleRound++
      if (this.ctx.modifierCycleRound >= this.cfg.roguelike.cycleRounds) {
        this.clearModifierCycle()
      }
    } else if (this.machineDef.signatureFeature !== 'modifiers') {
      this.clearModifierCycle()
    }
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
