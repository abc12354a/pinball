import { CONFIG, getMachineDef, type MachineId } from '../config/config'
import { StateMachine } from './core/stateMachine'
import { createRng } from './core/rng'
import type { GameMode, Phase, RoundContext, SettleResult } from './core/types'
import { PlinkoWorld } from './physics/world'
import { createBoard, type BoardLayout } from './render/board'
import { Renderer } from './render/renderer'
import { soundManager } from '../audio/soundManager'

/**
 * GameEngine —— 原生 Web Canvas 2D 引擎粘合层：
 * 状态机 + 120Hz 双球纯物理 + 顶部滑动奖励门（Bonus Gate）+ 多机台热切换 + 充能喷泉。
 */

export interface EngineHooks {
  onSettle?: (result: SettleResult, ctx: RoundContext) => void
  onBumperReward?: (balls: number) => void
  onBumperOverdrive?: (balls: number) => void
  onOverload?: (mult: number) => void
  onGateHit?: (mode: GameMode) => void
  onRoundComplete?: (lastSettle: SettleResult | null, ctx: RoundContext) => void
  getMode?: () => GameMode
  initialMachine?: MachineId
}

const CHARGE_PERIOD_MS = 1600
const SETTLE_WIN_MS = 1550
const SETTLE_LOSE_MS = 900
const MAX_FRAME_DT_MS = 50

export class GameEngine {
  readonly sm: StateMachine
  world: PlinkoWorld
  renderer: Renderer
  layout: BoardLayout

  private canvas: HTMLCanvasElement
  private ctx2d: CanvasRenderingContext2D
  private rng = createRng()
  private rafId: number | null = null
  private lastTs = 0
  private acc = 0
  private power = 0.5
  private settleDoneAt = 0
  private lastRollTickAt = 0
  private prevPhase: Phase = 'IDLE'
  private pausedAt = 0
  private hooks: EngineHooks
  private cssW = 375
  private cssH = 560
  private physW = 0
  private physH = 0
  /** 顶部滑动奖励门巡航相位 & 本局单球/副球触发标记 */
  private gatePhase = 0
  private gateX = 187.5
  private primaryGateChecked = false
  private companionGateChecked = false
  private pendingComplete: {
    settle: SettleResult | null
    wasFree: boolean
    wasDouble: boolean
    mode: GameMode
  } | null = null

  constructor(
    canvas: HTMLCanvasElement,
    cssWidth: number,
    cssHeight: number,
    hooks: EngineHooks = {}
  ) {
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) {
      throw new Error('2D canvas context unavailable')
    }
    this.canvas = canvas
    this.ctx2d = ctx2d
    this.hooks = hooks
    this.cssW = Math.max(240, cssWidth)
    this.cssH = Math.max(320, cssHeight)

    const initialMachine = hooks.initialMachine ?? 'classic'
    const machineDef = getMachineDef(initialMachine)
    const targetH = Math.round((CONFIG.board.width * this.cssH) / this.cssW)
    this.layout = createBoard(targetH, machineDef.bumperIndices)
    this.world = new PlinkoWorld(this.layout)
    this.sm = new StateMachine({
      rng: this.rng,
      getMode: hooks.getMode,
      initialMachine
    })
    this.renderer = new Renderer(ctx2d, this.layout, this.world, this.sm)

    this.resize(this.cssW, this.cssH)
    this.bindWorldHooks()

    this.renderer.onFeederArrive = () => soundManager.playRollTick(1.18)
    this.sm.subscribe((phase, ctx) => {
      this.onPhaseChange(phase, ctx)
    })
  }

  private bindWorldHooks(): void {
    this.world.onPegHit = (x, y, nx, ny, depthRatio, speed) => {
      const impactTrauma = Math.min(0.32, 0.07 + speed * 0.00028)
      this.renderer.shake.addTrauma(impactTrauma)
      this.renderer.particles.spark(x, y, nx, ny, 4)
      soundManager.playBounce(depthRatio)
    }

    this.world.onBumperHit = (index) => {
      this.sm.dispatch({ t: 'BUMPER_HIT', index })
      const px = this.layout.pegs[index * 3]
      const py = this.layout.pegs[index * 3 + 1]
      this.renderer.celebrateBumper(px, py)
      soundManager.playBumper()
      this.hooks.onBumperReward?.(CONFIG.bumpers.rewardBalls)

      if (this.sm.ctx.bumperCharge >= CONFIG.bumpers.chargeTarget) {
        this.sm.resetBumperCharge()
        const bonus = this.sm.machineDef.overdriveRewardBalls
        this.renderer.celebrateOverdrive(bonus)
        soundManager.playFever()
        soundManager.playPayoutStream(10)
        this.hooks.onBumperOverdrive?.(bonus)
      }
    }

    this.world.onLanded = (lane, companionLane) => {
      if (this.sm.phase === 'PHYSICS') {
        this.sm.dispatch({ t: 'LANDED', lane, companionLane })
      }
    }
  }

  /** 热切换机台（重建对应弹跳钉布局与物理世界，保留状态机与当前皮肤） */
  applyMachineLayout(machineId: MachineId): void {
    const def = getMachineDef(machineId)
    const targetH = Math.round((CONFIG.board.width * this.cssH) / this.cssW)
    const skin = this.renderer.ballSkin
    this.layout = createBoard(targetH, def.bumperIndices)
    this.world = new PlinkoWorld(this.layout)
    this.bindWorldHooks()
    this.renderer.rebind(this.layout, this.world)
    this.renderer.ballSkin = skin
    this.resize(this.cssW, this.cssH)
  }

  resize(cssWidth: number, cssHeight: number): void {
    this.cssW = Math.max(240, cssWidth)
    this.cssH = Math.max(320, cssHeight)
    const dpr = Math.min(window.devicePixelRatio || 2, 3)
    this.canvas.width = Math.round(this.cssW * dpr)
    this.canvas.height = Math.round(this.cssH * dpr)
    this.physW = this.canvas.width
    this.physH = this.canvas.height

    const scale = Math.min(this.cssW / this.layout.width, this.cssH / this.layout.height)
    const ox = (this.cssW - this.layout.width * scale) / 2
    const oy = (this.cssH - this.layout.height * scale) / 2
    this.ctx2d.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy)
  }

  start(): void {
    if (this.rafId !== null) return
    this.lastTs = 0
    const tick = (ts: number) => {
      if (this.rafId === null) return
      const rawDt = this.lastTs ? ts - this.lastTs : 16.67
      this.lastTs = ts
      this.frame(Math.min(Math.max(rawDt, 1), MAX_FRAME_DT_MS))
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  pause(): void {
    this.pausedAt = Date.now()
    this.destroy()
  }

  resume(): void {
    const awayMs = this.pausedAt ? Date.now() - this.pausedAt : 0
    if (this.sm.phase === 'PHYSICS' && awayMs > 3000) {
      this.sm.dispatch({
        t: 'LANDED',
        lane: this.sm.ctx.targetLane,
        companionLane:
          this.sm.ctx.companionTargetLane >= 0 ? this.sm.ctx.companionTargetLane : undefined
      })
    }
    this.pausedAt = 0
    this.start()
  }

  handleChargeStart(): void {
    if (this.sm.phase === 'FIRE' || this.sm.phase === 'BET_WINDOW') {
      if (!this.sm.ctx.charging) {
        this.sm.dispatch({ t: 'CHARGE_START' })
      }
    }
  }

  handleChargeEnd(): void {
    if (this.sm.ctx.charging && this.sm.phase === 'FIRE') {
      this.power = this.chargePowerNow()
      this.sm.dispatch({ t: 'CHARGE_END', power: this.power })
    }
  }

  setExternalPower(power: number | null): void {
    if (power === null) {
      this.renderer.externalCharging = false
      return
    }
    this.renderer.externalCharging = true
    this.renderer.chargePower = Math.max(0, Math.min(1, power))
  }

  launchWithPower(power: number): void {
    if (this.sm.phase === 'FIRE' || this.sm.phase === 'BET_WINDOW') {
      this.renderer.externalCharging = false
      this.power = Math.max(0.1, Math.min(1, power))
      if (!this.sm.ctx.charging) {
        this.sm.dispatch({ t: 'CHARGE_START' })
      }
      this.sm.dispatch({ t: 'CHARGE_END', power: this.power })
    }
  }

  triggerFeeder(count = 1): void {
    this.renderer.triggerFeederAnimation(count)
    soundManager.playFeederRoll()
  }

  setBallSkin(color: string, glow: string): void {
    this.renderer.ballSkin = { color, glow }
  }

  private chargePowerNow(): number {
    const held = Date.now() - this.sm.ctx.chargeStartTs
    const ph = (held % CHARGE_PERIOD_MS) / (CHARGE_PERIOD_MS / 2)
    return Math.max(0, Math.min(1, ph <= 1 ? ph : 2 - ph))
  }

  /** 推进顶部滑动奖励门并检测主球/副球是否穿越门框 */
  private updateBonusGate(dtSec: number): void {
    const L = this.layout
    const halfGate = CONFIG.bonusGate.width / 2
    const minX = L.lanes.left + L.lanes.width + halfGate + 10
    const maxX = L.lanes.left + L.lanes.width * (L.lanes.count - 1) - halfGate - 10
    const midX = (minX + maxX) * 0.5
    const amp = (maxX - minX) * 0.5

    this.gatePhase += CONFIG.bonusGate.speedRad * dtSec
    this.gateX = midX + Math.sin(this.gatePhase) * amp
    this.renderer.gateX = this.gateX

    if (this.sm.phase !== 'PHYSICS' || this.sm.ctx.isDoubleRound) return

    const hitSpan = halfGate + L.ballRadius * 0.4
    // 主球过门判定（一次下落最多触发一次）
    if (!this.primaryGateChecked && this.world.state === 'flying' && this.world.by >= L.gateY) {
      this.primaryGateChecked = true
      if (Math.abs(this.world.bx - this.gateX) <= hitSpan) {
        this.triggerGateReward()
      }
    }
    // 副球过门判定
    const comp = this.world.companion
    if (
      !this.companionGateChecked &&
      comp &&
      comp.delay <= 0 &&
      comp.state === 'flying' &&
      comp.by >= L.gateY
    ) {
      this.companionGateChecked = true
      if (Math.abs(comp.bx - this.gateX) <= hitSpan) {
        this.triggerGateReward()
      }
    }
  }

  private triggerGateReward(): void {
    this.sm.dispatch({ t: 'GATE_HIT' })
    const mode = this.sm.ctx.mode
    const label =
      mode === 'card'
        ? `奖励门 +${CONFIG.bonusGate.cardBonus} 赠卡!`
        : `奖励门 +${CONFIG.bonusGate.multBonus}×!`
    this.renderer.celebrateGate(this.gateX, this.layout.gateY, label)
    soundManager.playBumper()
    soundManager.playCoin()
    this.hooks.onGateHit?.(mode)
  }

  private frame(dtMs: number): void {
    const now = Date.now()
    const dtSec = dtMs / 1000
    this.sm.tick(now)

    if (this.sm.phase === 'ROLL_MULT') {
      const total = CONFIG.mult.rollAnimMs
      const elapsed = Math.max(0, total - Math.max(0, this.sm.ctx.rollEndTs - now))
      if (now - this.lastRollTickAt >= 110) {
        this.lastRollTickAt = now
        soundManager.playRollTick(0.9 + 0.52 * Math.min(1, elapsed / total))
      }
    }

    if (this.sm.phase === 'SETTLE' && now >= this.settleDoneAt) {
      this.sm.dispatch({ t: 'SETTLE_DONE' })
    }

    const fixedMs = CONFIG.physics.fixedDt * 1000
    this.acc = Math.min(this.acc + dtMs, fixedMs * CONFIG.physics.maxSubSteps)
    let steps = 0
    while (this.acc >= fixedMs && steps < CONFIG.physics.maxSubSteps) {
      this.world.step(CONFIG.physics.fixedDt)
      this.acc -= fixedMs
      steps++
    }

    this.updateBonusGate(dtSec)

    if (this.sm.ctx.charging) {
      this.renderer.chargePower = this.chargePowerNow()
    }
    this.renderer.step(dtSec)
    this.renderer.draw(this.physW, this.physH)
  }

  private onPhaseChange(phase: Phase, ctx: RoundContext): void {
    const changed = phase !== this.prevPhase
    const prev = this.prevPhase
    this.prevPhase = phase
    if (!changed) return

    if (phase === 'ROLL_MULT') {
      this.lastRollTickAt = 0
    }

    if (phase === 'BET_WINDOW' && prev === 'ROLL_MULT') {
      soundManager.playRollTick(1.85)
      if (ctx.overloadTriggered) {
        this.hooks.onOverload?.(ctx.mult)
      }
    }

    if (phase === 'PHYSICS') {
      soundManager.playLaunch()
      this.primaryGateChecked = false
      this.companionGateChecked = false
      this.world.setTargetLane(ctx.targetLane)
      this.world.setCompanionTargetLane(ctx.companionTargetLane)
      this.world.launch(this.power)
      return
    }

    if (phase === 'SETTLE') {
      const r = ctx.lastSettle
      this.pendingComplete = {
        settle: r,
        wasFree: ctx.isFreeRound,
        wasDouble: ctx.isDoubleRound,
        mode: ctx.mode
      }
      if (r && r.isWin) {
        const winLane =
          ctx.litLanes.indexOf(ctx.targetLane) >= 0
            ? ctx.targetLane
            : ctx.companionTargetLane >= 0
              ? ctx.companionTargetLane
              : ctx.targetLane
        const customLabel = r.isDoubleRound
          ? `翻倍成功 +${r.winBalls} 珠!`
          : r.doubleHit
            ? `双星暴击 +${r.winBalls} 珠!`
            : undefined
        this.renderer.celebrate(winLane, r.winBalls, customLabel)
        soundManager.playWin()
        if (r.winBalls > 0) {
          soundManager.playPayoutStream(Math.min(10, Math.max(3, Math.floor(r.winBalls / 5))))
        }
        if (ctx.feverActive || r.doubleHit || r.isDoubleRound) soundManager.playFever()
      } else if (r && r.collectorSlotHit) {
        this.renderer.celebrateCollectorSlot(ctx.targetLane)
        soundManager.playCardFlip()
      } else if (r && r.refundedBalls && r.refundedBalls > 0) {
        this.renderer.celebrateRefund(r.refundedBalls)
        soundManager.playCoin()
      }
      if (this.hooks.onSettle && r) this.hooks.onSettle(r, ctx)
      const dur = r && r.isWin ? SETTLE_WIN_MS : SETTLE_LOSE_MS
      this.settleDoneAt = Date.now() + dur
      return
    }

    if (phase === 'IDLE' && prev !== 'IDLE') {
      this.world.reset()
      if (this.pendingComplete) {
        const snap = this.pendingComplete
        this.pendingComplete = null
        this.hooks.onRoundComplete?.(snap.settle, {
          ...ctx,
          isFreeRound: snap.wasFree,
          isDoubleRound: snap.wasDouble,
          mode: snap.mode
        })
      }
    }
  }
}
