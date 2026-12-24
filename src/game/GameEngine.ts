import { CONFIG } from '../config/config'
import { StateMachine } from './core/stateMachine'
import { createRng } from './core/rng'
import type { GameMode, Phase, RoundContext, SettleResult } from './core/types'
import { PlinkoWorld } from './physics/world'
import { createBoard, type BoardLayout } from './render/board'
import { Renderer } from './render/renderer'
import { soundManager } from '../audio/soundManager'

/**
 * GameEngine —— 原生 Web Canvas 2D 引擎粘合层：
 * 状态机 + 120Hz 双球纯物理 + 高清 DPR 渲染 + 黄金钉充能喷泉 + 奇遇/翻倍钩子。
 */

export interface EngineHooks {
  onSettle?: (result: SettleResult, ctx: RoundContext) => void
  onBumperReward?: (balls: number) => void
  onBumperOverdrive?: (balls: number) => void
  onOverload?: (mult: number) => void
  onRoundComplete?: (lastSettle: SettleResult | null, ctx: RoundContext) => void
  getMode?: () => GameMode
}

const CHARGE_PERIOD_MS = 1600
const SETTLE_WIN_MS = 1550
const SETTLE_LOSE_MS = 900
const MAX_FRAME_DT_MS = 50

export class GameEngine {
  readonly sm: StateMachine
  readonly world: PlinkoWorld
  readonly renderer: Renderer
  readonly layout: BoardLayout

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
  private physW = 0
  private physH = 0
  /** 记录刚结束的一局摘要（供 SETTLE -> IDLE 完成后判定翻倍/盲盒奇遇） */
  private pendingComplete: { settle: SettleResult | null; wasFree: boolean; wasDouble: boolean; mode: GameMode } | null = null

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

    const safeW = Math.max(240, cssWidth)
    const safeH = Math.max(320, cssHeight)
    const targetH = Math.round((CONFIG.board.width * safeH) / safeW)
    this.layout = createBoard(targetH)
    this.world = new PlinkoWorld(this.layout)
    this.sm = new StateMachine({ rng: this.rng, getMode: hooks.getMode })
    this.renderer = new Renderer(ctx2d, this.layout, this.world, this.sm)

    this.resize(safeW, safeH)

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

      // 黄金蘑菇钉 5 格充能满格 → 引爆「弹珠喷泉 +25 珠」
      if (this.sm.ctx.bumperCharge >= CONFIG.bumpers.chargeTarget) {
        this.sm.resetBumperCharge()
        const bonus = CONFIG.bumpers.overdriveRewardBalls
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

    this.renderer.onFeederArrive = () => soundManager.playRollTick(1.18)
    this.sm.subscribe((phase, ctx) => {
      this.onPhaseChange(phase, ctx)
    })
  }

  resize(cssWidth: number, cssHeight: number): void {
    const w = Math.max(240, cssWidth)
    const h = Math.max(320, cssHeight)
    const dpr = Math.min(window.devicePixelRatio || 2, 3)
    this.canvas.width = Math.round(w * dpr)
    this.canvas.height = Math.round(h * dpr)
    this.physW = this.canvas.width
    this.physH = this.canvas.height

    const scale = Math.min(w / this.layout.width, h / this.layout.height)
    const ox = (w - this.layout.width * scale) / 2
    const oy = (h - this.layout.height * scale) / 2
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

  private frame(dtMs: number): void {
    const now = Date.now()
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

    if (this.sm.ctx.charging) {
      this.renderer.chargePower = this.chargePowerNow()
    }
    this.renderer.step(dtMs / 1000)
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
        // 携带结算快照交由外层决定是否弹出「翻倍挑战」或「连黑盲盒奇遇」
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
