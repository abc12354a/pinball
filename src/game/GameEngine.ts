import { CONFIG, getMachineDef, type MachineId, type ModifierId } from '../config/config'
import { StateMachine } from './core/stateMachine'
import { createRng } from './core/rng'
import type { CardRelics, Phase, RoundContext, SettleResult } from './core/types'
import { PlinkoWorld } from './physics/world'
import { createBoard, laneCenterX, laneIndexOf, type BoardLayout } from './render/board'
import { Renderer } from './render/renderer'
import { soundManager } from '../audio/soundManager'

/**
 * GameEngine —— 原生 Web Canvas 2D 引擎粘合层：
 * 状态机 + 120Hz 双球 & 10 球狂潮纯物理 + 听牌慢动作 + 赏金电弧钉 + 双滑动奖励门 + 4 机台热切换。
 */

export interface EngineHooks {
  onSettle?: (result: SettleResult, ctx: RoundContext) => void
  onBumperReward?: (balls: number) => void
  onBumperOverdrive?: (balls: number) => void
  onBountyPegReward?: (balls: number, totalHits: number) => void
  onOverload?: (mult: number) => void
  onModifierRolled?: (modifierId: ModifierId) => void
  onSweetSpotHit?: (bonusMult: number) => void
  onPinCombo?: (bonusBalls: number) => void
  onCoreHit?: (x: number, y: number) => {
    shardBalls: number
    shattered: boolean
    shatterBalls: number
    shatteredTierName: string
  }
  onPortalWarp?: (warpsUsed: number) => void
  onActivePulse?: (isClutch: boolean) => void
  onGateHit?: () => void
  onJackpotWon?: (poolBalls: number) => void
  onRushStart?: () => void
  onRushComplete?: (totalBalls: number, hitCount: number) => void
  onRoundComplete?: (lastSettle: SettleResult | null, ctx: RoundContext) => void
  getRelics?: () => CardRelics
  isGoldenBallReady?: () => boolean
  getGoldenCharge?: () => number
  getJackpotPool?: () => number
  getCoreState?: () => { level: number; hp: number; maxHp: number; name: string }
  initialMachine?: MachineId
}

const CHARGE_PERIOD_MS = 1600
const SETTLE_WIN_MS = 1550
const SETTLE_LOSE_MS = 900
const MAX_FRAME_DT_MS = 50
const REACH_TIME_SCALE = 0.38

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
  private lastReachBeatAt = 0
  private prevPhase: Phase = 'IDLE'
  private pausedAt = 0
  private hooks: EngineHooks
  private cssW = 375
  private cssH = 560
  private physW = 0
  private physH = 0
  /** 顶部滑动奖励门（支持 NO.13 双门齐开） */
  private gatePhase = 0
  private gateX = 187.5
  private secondGateX = 187.5
  private primaryGate1Checked = false
  private primaryGate2Checked = false
  private companionGate1Checked = false
  private companionGate2Checked = false
  /** NO.04 FEVER 十连珠狂潮统计 */
  private rushHitCount = 0
  private rushTotalBalls = 0
  private pendingRush = false
  private pendingComplete: {
    settle: SettleResult | null
    wasFree: boolean
    wasDouble: boolean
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
      initialMachine,
      getRelics: hooks.getRelics,
      isGoldenBallReady: hooks.isGoldenBallReady,
      getJackpotPool: hooks.getJackpotPool,
      getBountyCandidates: () => this.computeBountyCandidates()
    })
    this.renderer = new Renderer(ctx2d, this.layout, this.world, this.sm)

    this.resize(this.cssW, this.cssH)
    this.bindWorldHooks()

    this.renderer.onFeederArrive = () => soundManager.playRollTick(1.18)
    this.sm.subscribe((phase, ctx) => {
      this.onPhaseChange(phase, ctx)
    })
  }

  get isRushActive(): boolean {
    return this.world.isRushActive || this.pendingRush
  }

  private computeBountyCandidates(): number[] {
    const L = this.layout
    const out: number[] = []
    for (let i = 0; i < L.pegCount; i++) {
      const py = L.pegs[i * 3 + 1]
      if (
        py > L.pegFieldTop + 25 &&
        py < L.pegFieldBottom - 25 &&
        !L.bumperIndices.includes(i)
      ) {
        out.push(i)
      }
    }
    return out
  }

  private bindWorldHooks(): void {
    this.world.onPegHit = (x, y, nx, ny, depthRatio, speed, pegIndex) => {
      const impactTrauma = Math.min(0.32, 0.07 + speed * 0.00028)
      this.renderer.shake.addTrauma(impactTrauma)
      this.renderer.particles.spark(x, y, nx, ny, 4)
      soundManager.playBounce(depthRatio)

      if (pegIndex >= 0 && this.sm.phase === 'PHYSICS') {
        this.sm.dispatch({ t: 'PEG_HIT' })
      }

      // NO.09 / NO.13 赏金电弧钉实时撞击奖励
      if (
        pegIndex >= 0 &&
        this.sm.phase === 'PHYSICS' &&
        this.sm.ctx.bountyPegIndices.includes(pegIndex) &&
        !this.sm.ctx.bountyPegHits.includes(pegIndex)
      ) {
        this.sm.dispatch({ t: 'BOUNTY_PEG_HIT', pegIndex })
        const reward = this.sm.hasModifier('bounty_storm')
          ? CONFIG.roguelike.bountyStormHitBalls
          : CONFIG.bountyPegs.hitRewardBalls
        const px = this.layout.pegs[pegIndex * 3]
        const py = this.layout.pegs[pegIndex * 3 + 1]
        const hits = this.sm.ctx.bountyPegHits.length
        this.renderer.celebrateBountyPeg(px, py, reward, hits)
        soundManager.playElectricZap()
        this.hooks.onBountyPegReward?.(reward, hits)
      }
    }

    this.world.onBumperHit = (index) => {
      this.sm.dispatch({ t: 'BUMPER_HIT', index })
      const px = this.layout.pegs[index * 3]
      const py = this.layout.pegs[index * 3 + 1]
      const reward = this.sm.hasModifier('all_in') ? 0 : CONFIG.bumpers.rewardBalls
      this.renderer.celebrateBumper(px, py, reward)
      soundManager.playBumper()
      if (reward > 0) {
        this.hooks.onBumperReward?.(reward)
      }

      if (this.sm.ctx.bumperCharge >= this.sm.bumperChargeTarget) {
        this.sm.resetBumperCharge()
        const bonus = this.sm.machineDef.overdriveRewardBalls
        this.renderer.celebrateOverdrive(bonus)
        soundManager.playFever()
        soundManager.playPayoutStream(10)
        this.hooks.onBumperOverdrive?.(bonus)
      }
    }

    this.world.onCoreHit = (cx, cy) => {
      if (this.sm.phase !== 'PHYSICS') return
      const outcome = this.hooks.onCoreHit?.(cx, cy)
      if (!outcome) return
      if (outcome.shattered) {
        this.renderer.celebrateCoreShatter(cx, cy, outcome.shatterBalls, outcome.shatteredTierName)
        soundManager.playJackpotSiren()
        soundManager.playPayoutStream(10)
      } else {
        this.renderer.celebrateCoreHit(cx, cy, outcome.shardBalls)
        soundManager.playElectricZap()
      }
    }

    this.world.onPortalWarp = (ex, ey, ox, oy, warpsUsed) => {
      if (this.sm.phase !== 'PHYSICS' || this.sm.ctx.isDoubleRound) return
      this.sm.dispatch({ t: 'PORTAL_WARP' })
      // 穿越传送门后允许再次穿过顶部奖励门，增加二次穿门爽感！
      this.primaryGate1Checked = false
      this.primaryGate2Checked = false
      this.renderer.celebratePortalWarp(ex, ey, ox, oy, CONFIG.quantumPortal.warpMultBonus)
      soundManager.playFever()
      this.hooks.onPortalWarp?.(warpsUsed)
    }

    this.world.onLanded = (lane, companionLane) => {
      if (this.sm.phase === 'PHYSICS') {
        this.sm.dispatch({ t: 'LANDED', lane, companionLane })
      }
    }

    this.world.onRushBallLanded = (lane, bx, by) => {
      if (CONFIG.feverRush.litLanes.includes(lane)) {
        this.rushHitCount++
        this.rushTotalBalls += CONFIG.feverRush.rewardPerHit
        this.renderer.celebrateRushHit(bx, by, CONFIG.feverRush.rewardPerHit)
        soundManager.playCoin()
      }
    }

    this.world.onRushComplete = () => {
      this.pendingRush = false
      const total = this.rushTotalBalls
      const hits = this.rushHitCount
      this.rushTotalBalls = 0
      this.rushHitCount = 0
      if (total > 0) {
        soundManager.playWin()
        soundManager.playPayoutStream(10)
      }
      this.hooks.onRushComplete?.(total, hits)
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
    if (this.isRushActive) return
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
    if (this.isRushActive) return
    if (this.sm.phase === 'FIRE' || this.sm.phase === 'BET_WINDOW') {
      this.renderer.externalCharging = false
      this.power = Math.max(0.1, Math.min(1, power))
      if (!this.sm.ctx.charging) {
        this.sm.dispatch({ t: 'CHARGE_START' })
      }
      this.sm.dispatch({ t: 'CHARGE_END', power: this.power })
    }
  }

  /** NO.24 脉冲微操机：在钢珠飞行过程中触发 1 次空中电磁上挑救球 */
  triggerActivePulse(): boolean {
    if (this.isRushActive) return false
    if (this.sm.machineDef.signatureFeature !== 'active_pulse') return false
    if (this.sm.phase !== 'PHYSICS' || this.sm.ctx.activePulseUsed) return false
    const res = this.world.triggerActivePulse(this.sm.ctx.litLanes)
    if (!res.fired) return false
    this.sm.dispatch({ t: 'ACTIVE_PULSE', isClutch: res.isClutch })
    this.renderer.celebrateActivePulse(res.x, res.y, res.isClutch)
    if (res.isClutch) {
      soundManager.playFever()
    } else {
      soundManager.playElectricZap()
    }
    soundManager.vibrate('heavy')
    this.hooks.onActivePulse?.(res.isClutch)
    return true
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

  /** 推进顶部滑动奖励门（含 R 光环加宽 +15%、NO.13 双门窄门与重力/玻璃大炮门速）并检测过门 */
  private updateBonusGate(dtSec: number): void {
    const L = this.layout
    const rl = CONFIG.roguelike
    const wideBoost = this.sm.relics.wideGate ? CONFIG.relics.luckyGateWidthBoost : 1
    const dualGate = this.sm.hasModifier('dual_gate')
    const narrowScale = dualGate ? rl.dualGateWidthScale : 1
    const gateW = CONFIG.bonusGate.width * wideBoost * narrowScale
    const halfGate = gateW / 2
    const minX = L.lanes.left + L.lanes.width + halfGate + 8
    const maxX = L.lanes.left + L.lanes.width * (L.lanes.count - 1) - halfGate - 8
    const midX = (minX + maxX) * 0.5
    const amp = Math.max(10, (maxX - minX) * 0.5)

    let speedScale = 1
    if (this.sm.hasModifier('low_gravity')) speedScale *= rl.lowGravityGateSpeedScale
    if (this.sm.hasModifier('glass_cannon') && this.sm.ctx.litLanes.length === 1) {
      speedScale *= rl.glassCannonGateSpeedScale
    }

    this.gatePhase += CONFIG.bonusGate.speedRad * speedScale * dtSec
    this.gateX = midX + Math.sin(this.gatePhase) * amp
    this.secondGateX = midX - Math.sin(this.gatePhase) * amp

    this.renderer.gateWidth = gateW
    this.renderer.gateX = this.gateX
    this.renderer.dualGateActive = dualGate
    this.renderer.secondGateX = this.secondGateX

    if (this.sm.phase !== 'PHYSICS' || this.sm.ctx.isDoubleRound) return

    const hitSpan = halfGate + L.ballRadius * 0.4
    // 主球穿过门 1 / 门 2
    if (!this.primaryGate1Checked && this.world.state === 'flying' && this.world.by >= L.gateY) {
      this.primaryGate1Checked = true
      if (Math.abs(this.world.bx - this.gateX) <= hitSpan) {
        this.triggerGateReward(this.gateX)
      }
    }
    if (
      dualGate &&
      !this.primaryGate2Checked &&
      this.world.state === 'flying' &&
      this.world.by >= L.gateY + 26
    ) {
      this.primaryGate2Checked = true
      if (Math.abs(this.world.bx - this.secondGateX) <= hitSpan) {
        this.triggerGateReward(this.secondGateX, L.gateY + 26)
      }
    }
    // 副球穿过门 1 / 门 2
    const comp = this.world.companion
    if (comp && comp.delay <= 0 && comp.state === 'flying') {
      if (!this.companionGate1Checked && comp.by >= L.gateY) {
        this.companionGate1Checked = true
        if (Math.abs(comp.bx - this.gateX) <= hitSpan) {
          this.triggerGateReward(this.gateX)
        }
      }
      if (dualGate && !this.companionGate2Checked && comp.by >= L.gateY + 26) {
        this.companionGate2Checked = true
        if (Math.abs(comp.bx - this.secondGateX) <= hitSpan) {
          this.triggerGateReward(this.secondGateX, L.gateY + 26)
        }
      }
    }
  }

  private triggerGateReward(gx: number, gy: number = this.layout.gateY): void {
    this.sm.dispatch({ t: 'GATE_HIT' })
    const label = `奖励门 +${CONFIG.bonusGate.multBonus}×!`
    this.renderer.celebrateGate(gx, gy, label)
    soundManager.playBumper()
    soundManager.playCoin()
    this.hooks.onGateHit?.()
  }

  /** 判断当前帧是否进入「听牌慢动作（Reach Time）」聚光灯悬念区间 */
  private evaluateReachSlowMo(now: number): number {
    const ctx = this.sm.ctx
    const L = this.layout
    const highStakes =
      this.sm.phase === 'PHYSICS' &&
      this.world.state === 'flying' &&
      (ctx.isDoubleRound || ctx.isGoldenBall || (ctx.litLanes.length <= 2 && ctx.mult >= 8))

    if (!highStakes) {
      this.renderer.reachIntensity = Math.max(0, this.renderer.reachIntensity - 0.12)
      return 1
    }

    const inTensionZone = this.world.by >= L.lanes.top - 96 && this.world.by < L.lanes.landY - 2
    const curLane = laneIndexOf(L, this.world.bx)
    const nearLit = ctx.litLanes.some((l) => Math.abs(l - curLane) <= 1)

    if (inTensionZone && nearLit) {
      this.renderer.reachIntensity = Math.min(1, this.renderer.reachIntensity + 0.14)
      const nearestLit = ctx.litLanes.reduce((best, l) =>
        Math.abs(l - curLane) < Math.abs(best - curLane) ? l : best
      )
      this.renderer.reachTargetX = laneCenterX(L, nearestLit)
      if (now - this.lastReachBeatAt >= 360) {
        this.lastReachBeatAt = now
        soundManager.playReachBeat()
      }
      return REACH_TIME_SCALE
    }

    this.renderer.reachIntensity = Math.max(0, this.renderer.reachIntensity - 0.12)
    return 1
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

    const timeScale = this.evaluateReachSlowMo(now)
    const fixedMs = CONFIG.physics.fixedDt * 1000
    this.acc = Math.min(this.acc + dtMs * timeScale, fixedMs * CONFIG.physics.maxSubSteps)
    let steps = 0
    while (this.acc >= fixedMs && steps < CONFIG.physics.maxSubSteps) {
      this.world.step(CONFIG.physics.fixedDt)
      this.acc -= fixedMs
      steps++
    }

    this.updateBonusGate(dtSec * timeScale)

    // 同步持久态数字给盘面渲染（JACKPOT 奖池 / 金球充能 / Boss 晶核 / SSR 锦鲤光环）
    this.renderer.jackpotPool = this.hooks.getJackpotPool?.() ?? CONFIG.jackpot.initialBalls
    this.renderer.goldenCharge = this.hooks.getGoldenCharge?.() ?? 0
    this.renderer.koiAuraActive = this.sm.relics.koiAura
    if (this.hooks.getCoreState) {
      this.renderer.coreState = this.hooks.getCoreState()
    }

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
      if (ctx.activeModifier) {
        this.hooks.onModifierRolled?.(ctx.activeModifier)
      }
    }

    if (phase === 'BET_WINDOW' && prev === 'ROLL_MULT') {
      soundManager.playRollTick(1.85)
      if (ctx.overloadTriggered) {
        this.hooks.onOverload?.(ctx.mult)
      }
    }

    if (phase === 'PHYSICS') {
      soundManager.playLaunch()
      if (ctx.sweetSpotHit) {
        this.renderer.celebrateSweetSpot(CONFIG.roguelike.sweetSpotMultBonus)
        soundManager.playFever()
        this.hooks.onSweetSpotHit?.(CONFIG.roguelike.sweetSpotMultBonus)
      }
      this.primaryGate1Checked = false
      this.primaryGate2Checked = false
      this.companionGate1Checked = false
      this.companionGate2Checked = false
      this.lastReachBeatAt = 0

      // 写入机台专属物理机关与 NO.13 物理规则变异参数（100% 匹配确定性轨迹求解器，零跨洞瞬移）
      const rl = CONFIG.roguelike
      const feat = this.sm.machineDef.signatureFeature
      this.world.setPhysicsModifiers({
        gravityScale: !ctx.isDoubleRound && this.sm.hasModifier('low_gravity') ? rl.lowGravityScale : 1,
        pegRestitution:
          !ctx.isDoubleRound && this.sm.hasModifier('super_bounce')
            ? rl.superBounceRestitution
            : CONFIG.physics.pegRestitution,
        crosswindAccel:
          !ctx.isDoubleRound && this.sm.hasModifier('crosswind')
            ? ctx.crosswindDir * rl.crosswindAccel
            : 0,
        coreBreakerActive: !ctx.isDoubleRound && feat === 'core_breaker',
        portalActive: !ctx.isDoubleRound && feat === 'quantum_portal'
      })

      this.world.setTargetLane(ctx.targetLane)
      this.world.setCompanionTargetLane(ctx.companionTargetLane)
      this.world.launch(this.power)
      return
    }

    if (phase === 'SETTLE') {
      const r = ctx.lastSettle
      this.renderer.reachIntensity = 0
      this.pendingComplete = {
        settle: r,
        wasFree: ctx.isFreeRound,
        wasDouble: ctx.isDoubleRound
      }
      if (r && r.feverRushTriggered) {
        this.pendingRush = true
      }
      if (r && r.pinComboTriggered) {
        this.hooks.onPinCombo?.(CONFIG.roguelike.superBounceComboBalls)
      }
      if (r && r.isWin) {
        const winLane =
          ctx.litLanes.indexOf(ctx.targetLane) >= 0
            ? ctx.targetLane
            : ctx.companionTargetLane >= 0
              ? ctx.companionTargetLane
              : ctx.targetLane
        const customLabel = r.jackpotWon
          ? `JACKPOT 爆池 +${r.winBalls} 珠!`
          : r.isDoubleRound
            ? `翻倍成功 +${r.winBalls} 珠!`
            : r.goldenBallHit
              ? `鎏金暴击 +${r.winBalls} 珠!`
              : r.doubleHit
                ? `双星暴击 +${r.winBalls} 珠!`
                : undefined
        this.renderer.celebrate(winLane, r.winBalls, customLabel)
        if (r.jackpotWon) {
          soundManager.playJackpotSiren()
          this.hooks.onJackpotWon?.(r.jackpotWon)
        } else {
          soundManager.playWin()
        }
        if (r.winBalls > 0) {
          soundManager.playPayoutStream(Math.min(10, Math.max(3, Math.floor(r.winBalls / 5))))
        }
        if (ctx.feverActive || r.doubleHit || r.isDoubleRound || r.goldenBallHit) {
          soundManager.playFever()
        }
      } else if (r && r.bountyComboTriggered) {
        this.renderer.celebrate(ctx.targetLane, r.winBalls, `电弧三连炸 +${r.winBalls} 珠!`)
        soundManager.playFever()
      } else if (r && r.pinComboTriggered) {
        this.renderer.celebrate(ctx.targetLane, r.winBalls, `橡胶连撞 +${r.winBalls} 珠!`)
        soundManager.playWin()
      } else if (r && r.collectorSlotHit) {
        this.renderer.celebrateCollectorSlot(ctx.targetLane)
        soundManager.playCardFlip()
      } else if (r && r.refundedBalls && r.refundedBalls > 0) {
        this.renderer.celebrateRefund(r.refundedBalls)
        soundManager.playCoin()
      }
      if (this.hooks.onSettle && r) this.hooks.onSettle(r, ctx)
      const dur =
        r && (r.isWin || r.bountyComboTriggered || r.pinComboTriggered)
          ? SETTLE_WIN_MS
          : SETTLE_LOSE_MS
      this.settleDoneAt = Date.now() + dur
      return
    }

    if (phase === 'IDLE' && prev !== 'IDLE') {
      this.world.reset()
      if (this.pendingRush) {
        this.rushHitCount = 0
        this.rushTotalBalls = 0
        this.pendingComplete = null
        this.world.launchRush(CONFIG.feverRush.ballCount)
        soundManager.playFever()
        this.hooks.onRushStart?.()
        return
      }
      if (this.pendingComplete) {
        const snap = this.pendingComplete
        this.pendingComplete = null
        this.hooks.onRoundComplete?.(snap.settle, {
          ...ctx,
          isFreeRound: snap.wasFree,
          isDoubleRound: snap.wasDouble
        })
      }
    }
  }
}
