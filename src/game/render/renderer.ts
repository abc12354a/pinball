import { CONFIG } from '../../config/config'
import type { BoardLayout } from './board'
import type { PlinkoWorld } from '../physics/world'
import { SINK_DEPTH } from '../physics/world'
import type { StateMachine } from '../core/stateMachine'
import type { Phase } from '../core/types'
import { ParticlePool, ScreenShake, FloatingTextPool, PayoutHopper } from './effects'

/**
 * Canvas 2D 渲染器 · 皇家靛蓝珐琅与朱红工业美学弹珠盘面（Sapphire Enamel × Neo-Tokyo Arcade）。
 *
 * 与物理碰撞几何 100% 像素级对齐：
 * - 顶部弧形玻璃穹顶 + 清晰可见的左右倾斜黄铜漏斗导板
 * - 带底座垫圈与盘面投影的精钢车削钉阵
 * - 红白金三环经典的街机 Pop Bumper 弹跳蘑菇钉
 * - 底部 12 槽半圆收球杯 + 透光亚克力背光目标灯柱
 * - 机械翻页倍数鼓（Split-Flap Drum）+ 镜面镀铬钢珠实体光影
 */

export class Renderer {
  readonly particles = new ParticlePool()
  readonly shake = new ScreenShake()
  readonly floatingTexts = new FloatingTextPool()
  readonly payoutHopper = new PayoutHopper()

  private winFlash = 0
  private winLane = -1
  private multLockFlash = 0
  private gateFlash = 0
  private lastDrawnPhase: Phase | '' = ''
  private payoutTotal = 0
  private payoutShown = 0
  private payoutTimer = 0
  private elapsed = 0

  /** 顶部滑动奖励门参数（由引擎每帧写入，支持 R 光环加宽与 NO.13 双门） */
  gateX = 187.5
  gateWidth: number = CONFIG.bonusGate.width
  dualGateActive = false
  secondGateX = 187.5
  /** 听牌慢动作聚光灯强度（0..1）与目标轨道中心 X */
  reachIntensity = 0
  reachTargetX = 187.5
  /** NO.07 机械翻牌奖池、NO.04 金球充能、SSR 锦鲤金边 */
  jackpotPool: number = CONFIG.jackpot.initialBalls
  goldenCharge = 0
  koiAuraActive = false
  chargePower = 0
  externalCharging = false
  ballSkin = { color: '#e2e9f0', glow: '#7b8fa3' }
  onFeederArrive: (() => void) | null = null

  private feederPool: { active: boolean; t: number; delay: number }[] = []
  private feederPathX: Float32Array
  private feederPathY: Float32Array
  private feederPathCum: Float32Array

  constructor(
    private ctx: CanvasRenderingContext2D,
    private layout: BoardLayout,
    private world: PlinkoWorld,
    private sm: StateMachine
  ) {
    for (let i = 0; i < 10; i++) this.feederPool.push({ active: false, t: 0, delay: 0 })
    const paths = this.buildFeederPath(layout)
    this.feederPathX = paths.x
    this.feederPathY = paths.y
    this.feederPathCum = paths.cum
    this.gateX = layout.width * 0.5
  }

  /** 热切换机台时重新绑定新布局与物理世界 */
  rebind(layout: BoardLayout, world: PlinkoWorld): void {
    this.layout = layout
    this.world = world
    const paths = this.buildFeederPath(layout)
    this.feederPathX = paths.x
    this.feederPathY = paths.y
    this.feederPathCum = paths.cum
    this.gateX = layout.width * 0.5
    this.winFlash = 0
    this.gateFlash = 0
    this.reachIntensity = 0
  }

  private buildFeederPath(L: BoardLayout) {
    const baseY = L.height * 0.968
    const xs: number[] = [L.width - 11]
    const ys: number[] = [baseY - 12]
    const p0x = L.width - 11
    const p0y = L.spawn.y + 24
    const p1x = L.width - 11
    const p1y = L.spawn.y - 10
    const p2x = L.spawn.x - 14
    const p2y = L.spawn.y - 10
    xs.push(p0x)
    ys.push(p0y)
    for (let i = 1; i <= 10; i++) {
      const t = i / 10
      const mt = 1 - t
      xs.push(mt * mt * p0x + 2 * mt * t * p1x + t * t * p2x)
      ys.push(mt * mt * p0y + 2 * mt * t * p1y + t * t * p2y)
    }
    const n = xs.length
    const cum = new Float32Array(n)
    for (let i = 1; i < n; i++) {
      const dx = xs[i] - xs[i - 1]
      const dy = ys[i] - ys[i - 1]
      cum[i] = cum[i - 1] + Math.sqrt(dx * dx + dy * dy)
    }
    return { x: new Float32Array(xs), y: new Float32Array(ys), cum }
  }

  private feederAt(s: number, out: { x: number; y: number }): void {
    const total = this.feederPathCum[this.feederPathCum.length - 1]
    const target = Math.max(0, Math.min(1, s)) * total
    for (let i = 1; i < this.feederPathCum.length; i++) {
      if (this.feederPathCum[i] >= target) {
        const seg = this.feederPathCum[i] - this.feederPathCum[i - 1]
        const f = seg > 0 ? (target - this.feederPathCum[i - 1]) / seg : 0
        out.x = this.feederPathX[i - 1] + (this.feederPathX[i] - this.feederPathX[i - 1]) * f
        out.y = this.feederPathY[i - 1] + (this.feederPathY[i] - this.feederPathY[i - 1]) * f
        return
      }
    }
    out.x = this.feederPathX[this.feederPathX.length - 1]
    out.y = this.feederPathY[this.feederPathY.length - 1]
  }

  celebrate(lane: number, winBalls = 0, customLabel?: string): void {
    this.winFlash = 1.15
    this.winLane = lane
    this.shake.addTrauma(0.5)
    const cx = this.layout.lanes.left + this.layout.lanes.width * (lane + 0.5)
    this.particles.burst(cx, this.layout.lanes.landY - 6, 40)
    this.particles.confetti(this.layout.width, winBalls > 50 ? 48 : 26)
    this.payoutHopper.spawnFromLane(
      cx,
      this.layout.lanes.landY,
      Math.min(30, Math.max(8, Math.ceil(winBalls / 3)))
    )
    this.payoutTotal = winBalls
    this.payoutShown = 0
    this.payoutTimer = 2.2
    const text =
      customLabel ?? (winBalls > 80 ? 'JACKPOT!' : winBalls > 0 ? `+${winBalls} 珠` : '命中!')
    this.floatingTexts.spawn(text, cx, this.layout.lanes.landY - 26, '#ffca47', 21)
  }

  celebrateOverdrive(bonusBalls: number): void {
    const L = this.layout
    this.shake.addTrauma(0.6)
    this.particles.burst(L.width / 2, L.height * 0.42, 42, ['#ffca47', '#ff6242', '#ffffff'])
    this.particles.confetti(L.width, 40)
    this.payoutHopper.spawnFromLane(L.width / 2, L.height * 0.48, 22)
    this.floatingTexts.spawn(`充能喷泉 +${bonusBalls} 珠!`, L.width / 2, L.height * 0.28, '#ffca47', 22)
  }

  /** 穿过顶部滑动奖励门：鎏金电弧爆闪 */
  celebrateGate(x: number, y: number, label: string): void {
    this.gateFlash = 0.85
    this.shake.addTrauma(0.24)
    this.particles.burst(x, y, 22, ['#ffca47', '#45d4a3', '#ffffff'])
    this.floatingTexts.spawn(label, x, y - 16, '#ffca47', 18)
  }

  /** NO.09 / NO.13 撞击通电赏金电弧钉特效 */
  celebrateBountyPeg(x: number, y: number, rewardBalls: number, hits: number): void {
    this.shake.addTrauma(0.22)
    this.particles.burst(x, y, 16, ['#38bdf8', '#a5f3fc', '#ffffff'])
    const label =
      hits >= CONFIG.bountyPegs.comboTarget
        ? `⚡三连炸 +${rewardBalls}珠!`
        : `⚡+${rewardBalls}珠 (${hits}/${CONFIG.bountyPegs.comboTarget})`
    this.floatingTexts.spawn(label, x, y - 14, '#7dd3fc', 15)
  }

  /** NO.04 FEVER 十连珠狂潮单球命中飘字 */
  celebrateRushHit(x: number, y: number, rewardBalls: number): void {
    this.particles.burst(x, y - 4, 14, ['#ffca47', '#ff6242', '#ffffff'])
    this.floatingTexts.spawn(`+${rewardBalls}`, x, y - 18, '#ffca47', 16)
  }

  /** NO.09 集卡专机：落入 1/12 号翡翠抽卡槽特效 */
  celebrateCollectorSlot(lane: number): void {
    const L = this.layout
    const cx = L.lanes.left + L.lanes.width * (lane + 0.5)
    this.particles.burst(cx, L.lanes.landY - 8, 24, ['#45d4a3', '#a7f3d0', '#ffffff'])
    this.floatingTexts.spawn('翡翠槽 +1 图鉴卡!', cx, L.lanes.landY - 24, '#67e8bd', 18)
  }

  celebrateRefund(refundBalls: number): void {
    const L = this.layout
    this.particles.burst(L.width / 2, L.lanes.landY - 12, 16, ['#45d4a3', '#ffffff'])
    this.floatingTexts.spawn(`止损返还 +${refundBalls} 珠`, L.width / 2, L.height * 0.62, '#67e8bd', 18)
  }

  celebrateBumper(x: number, y: number): void {
    this.shake.addTrauma(0.28)
    this.particles.spark(x, y, 0, -1, 10)
    this.particles.burst(x, y, 16, ['#ffca47', '#ff6242', '#ffffff'])
    const reward = this.sm.ctx.activeModifier === 'bumper_frenzy' ? 3 : 1
    this.floatingTexts.spawn(`+${reward} 珠`, x, y - 16, '#ffca47', 17)
  }

  triggerFeederAnimation(count = 5): void {
    const visual = Math.min(Math.max(1, count), 10)
    let spawned = 0
    for (let i = 0; i < this.feederPool.length && spawned < visual; i++) {
      const fb = this.feederPool[i]
      if (fb.active) continue
      fb.active = true
      fb.t = 0
      fb.delay = spawned * 0.06
      spawned++
    }
    if (spawned > 0) {
      this.floatingTexts.spawn(
        `+${count} 珠`,
        this.layout.width - 78,
        this.layout.spawn.y + 42,
        '#ffca47',
        18
      )
    }
  }

  step(dtSec: number): void {
    this.elapsed += dtSec
    this.shake.step(dtSec)
    this.particles.step(dtSec)
    this.floatingTexts.step(dtSec)
    this.payoutHopper.step(dtSec, this.layout.height * 0.968)
    if (this.winFlash > 0) this.winFlash = Math.max(0, this.winFlash - dtSec)
    if (this.multLockFlash > 0) this.multLockFlash = Math.max(0, this.multLockFlash - dtSec)
    if (this.gateFlash > 0) this.gateFlash = Math.max(0, this.gateFlash - dtSec)
    if (this.payoutTimer > 0) {
      this.payoutTimer = Math.max(0, this.payoutTimer - dtSec)
      const counting = Math.max(0, Math.min(1, (2.2 - this.payoutTimer) / 1.15))
      this.payoutShown = Math.round(this.payoutTotal * counting)
    }

    for (let i = 0; i < this.feederPool.length; i++) {
      const fb = this.feederPool[i]
      if (!fb.active) continue
      if (fb.delay > 0) {
        fb.delay -= dtSec
        continue
      }
      fb.t += dtSec / 0.82
      if (fb.t >= 1) {
        fb.active = false
        this.particles.burst(this.layout.spawn.x, this.layout.spawn.y, 6, ['#ffffff', '#ffca47'])
        this.onFeederArrive?.()
      }
    }
  }

  draw(physW: number, physH: number): void {
    const ctx = this.ctx
    const L = this.layout
    const m = this.sm.machineDef
    const litLanes = this.sm.ctx.litLanes
    const isCharging = this.sm.ctx.charging || this.externalCharging

    // 按当前机台珐琅底色填满画布
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const outer = ctx.createLinearGradient(0, 0, 0, physH)
    outer.addColorStop(0, m.enamelStops[1])
    outer.addColorStop(1, m.enamelStops[2])
    ctx.fillStyle = outer
    ctx.fillRect(0, 0, physW, physH)
    ctx.restore()

    ctx.save()
    if (this.shake.offsetX !== 0 || this.shake.offsetY !== 0) {
      ctx.translate(this.shake.offsetX, this.shake.offsetY)
    }

    const phase = this.sm.phase
    if (this.lastDrawnPhase === 'ROLL_MULT' && phase !== 'ROLL_MULT') {
      this.multLockFlash = 0.48
      const cx = L.width / 2
      const cy = L.height * 0.46
      this.particles.burst(cx, cy, 22, ['#ffca47', '#ffffff', '#ff6242'])
      this.floatingTexts.spawn(`×${this.sm.ctx.mult} 锁定`, cx, cy - L.height * 0.095, '#ffca47', 21)
    }
    this.lastDrawnPhase = phase

    this.drawEnamelPlayfield()
    this.drawGeometricArtwork()
    this.drawBumperChargePips()
    this.drawMachineHeaderBanner()

    if (this.winFlash > 0 && this.winLane >= 0) {
      this.drawWinningBeam(this.winLane)
    }

    const rushActive = this.world.isRushActive
    const rolling = phase === 'ROLL_MULT'
    const activeLitLanes = rushActive ? CONFIG.feverRush.litLanes : litLanes
    for (let i = 0; i < L.lanes.count; i++) {
      const isLit = !rolling && activeLitLanes.indexOf(i) >= 0
      const isCollectorSlot = m.cardSlotLanes.indexOf(i) >= 0
      let boost = this.winFlash > 0 && i === this.winLane ? this.winFlash : 0
      if (isLit && this.multLockFlash > 0) boost += this.multLockFlash * 0.85
      if (isLit && rushActive) boost += 0.35 + Math.sin(this.elapsed * 10 + i) * 0.15
      this.drawLanePocket(i, isLit, isCollectorSlot, boost)
    }

    this.drawFunnelAndDividers()
    this.drawShooterRail()
    if (!this.sm.ctx.isDoubleRound && !rushActive) this.drawBonusGate()
    this.drawPegsAndBumpers()
    this.drawSpawnPreview()
    if (rolling || this.multLockFlash > 0) this.drawMultDrum()
    this.drawFeederBalls()
    this.drawBall()
    this.drawCompanionBall()
    this.drawRushBalls()
    this.payoutHopper.draw(ctx)
    this.particles.draw(ctx)
    this.floatingTexts.draw(ctx)
    this.drawPayoutCounter()
    if (isCharging) this.drawPowerGauge()
    if (this.reachIntensity > 0.02) this.drawReachOverlay()
    this.drawGlassHighlight()

    ctx.restore()
  }

  /** FEVER RUSH 十连珠狂潮进行中的盘面脉冲横幅（机台常驻遥测由外角叠加栏渲染，不遮挡铭文） */
  private drawMachineHeaderBanner(): void {
    if (!this.world.isRushActive) return
    const ctx = this.ctx
    const L = this.layout
    const pulse = 0.78 + Math.sin(this.elapsed * 10) * 0.22
    ctx.save()
    ctx.fillStyle = `rgba(232, 73, 42, ${0.88 * pulse})`
    ctx.beginPath()
    ctx.roundRect(L.width * 0.5 - 88, 56, 176, 22, 11)
    ctx.fill()
    ctx.strokeStyle = '#ffca47'
    ctx.lineWidth = 1.4
    ctx.stroke()
    ctx.fillStyle = '#fff9eb'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '800 10px "Space Grotesk", "Noto Sans SC", sans-serif'
    ctx.fillText('⚡ FEVER RUSH · 十连珠狂潮 ⚡', L.width * 0.5, 67)
    ctx.restore()
  }

  /** 顶部滑动奖励门（Bonus Gate）：支持 R 光环加宽与 NO.13 双门齐开 */
  private drawBonusGate(): void {
    const L = this.layout
    this.drawSingleGate(this.gateX, L.gateY, '#ffca47', '#fff4cc')
    if (this.dualGateActive) {
      this.drawSingleGate(this.secondGateX, L.gateY + 26, '#f97316', '#ffedd5')
    }
  }

  private drawSingleGate(x: number, y: number, colorHex: string, textColor: string): void {
    const ctx = this.ctx
    const L = this.layout
    const gw = this.gateWidth
    const half = gw / 2
    const outerL = L.lanes.left + L.lanes.width + 6
    const outerR = L.lanes.left + L.lanes.width * (L.lanes.count - 1) - 6
    const flash = this.gateFlash

    ctx.save()
    ctx.strokeStyle = 'rgba(255, 245, 220, 0.14)'
    ctx.lineWidth = 1.2
    ctx.setLineDash([3, 4])
    ctx.beginPath()
    ctx.moveTo(outerL, y)
    ctx.lineTo(outerR, y)
    ctx.stroke()
    ctx.setLineDash([])

    const beamAlpha = 0.45 + flash * 0.5
    const bg = ctx.createLinearGradient(x - half, y, x + half, y)
    bg.addColorStop(0, 'rgba(255, 255, 255, 0.15)')
    bg.addColorStop(0.5, colorHex === '#ffca47' ? `rgba(255, 202, 71, ${beamAlpha})` : `rgba(249, 115, 22, ${beamAlpha})`)
    bg.addColorStop(1, 'rgba(255, 255, 255, 0.15)')
    ctx.fillStyle = bg
    ctx.fillRect(x - half, y - 3.5, gw, 7)

    ctx.fillStyle = flash > 0.1 ? '#ffffff' : colorHex
    ctx.beginPath()
    ctx.roundRect(x - half - 3, y - 6, 5, 12, 2.5)
    ctx.roundRect(x + half - 2, y - 6, 5, 12, 2.5)
    ctx.fill()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '800 8px "JetBrains Mono", "Noto Sans SC", monospace'
    ctx.fillStyle = flash > 0.1 ? '#ffffff' : textColor
    ctx.fillText(`+${CONFIG.bonusGate.multBonus}×`, x, y - 10)
    ctx.restore()
  }

  private drawBumperChargePips(): void {
    const ctx = this.ctx
    const L = this.layout
    const total = this.sm.bumperChargeTarget
    const filled = Math.min(total, this.sm.ctx.bumperCharge)
    const spacing = 14
    const startX = L.width * 0.5 - ((total - 1) * spacing) / 2
    const y = 47

    ctx.save()
    for (let i = 0; i < total; i++) {
      const x = startX + i * spacing
      const isLit = i < filled
      if (isLit) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, 9)
        g.addColorStop(0, 'rgba(255, 224, 120, 0.9)')
        g.addColorStop(1, 'rgba(255, 165, 0, 0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(x, y, 9, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillStyle = isLit ? '#ffca47' : 'rgba(255, 255, 255, 0.14)'
      ctx.beginPath()
      ctx.arc(x, y, 3.4, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = isLit ? '#fff7d6' : 'rgba(255, 255, 255, 0.25)'
      ctx.lineWidth = 0.8
      ctx.stroke()
    }
    ctx.restore()
  }

  private drawEnamelPlayfield(): void {
    const ctx = this.ctx
    const L = this.layout
    const m = this.sm.machineDef

    const bg = ctx.createRadialGradient(
      L.width * 0.5,
      L.height * 0.12,
      14,
      L.width * 0.5,
      L.height * 0.48,
      L.height * 0.86
    )
    if (this.sm.ctx.feverActive || this.world.isRushActive) {
      bg.addColorStop(0, '#3d2817')
      bg.addColorStop(0.45, m.enamelStops[1])
      bg.addColorStop(1, m.enamelStops[2])
    } else {
      bg.addColorStop(0, m.enamelStops[0])
      bg.addColorStop(0.48, m.enamelStops[1])
      bg.addColorStop(1, m.enamelStops[2])
    }
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, L.width, L.height)

    if (this.sm.ctx.feverActive || this.world.isRushActive) {
      const pulse = 0.18 + Math.sin(this.elapsed * 5) * 0.06
      const fg = ctx.createLinearGradient(0, 0, 0, L.height * 0.6)
      fg.addColorStop(0, `rgba(255, 198, 66, ${pulse})`)
      fg.addColorStop(1, 'rgba(255, 198, 66, 0)')
      ctx.fillStyle = fg
      ctx.fillRect(0, 0, L.width, L.height * 0.6)
    }

    ctx.save()
    ctx.strokeStyle = this.koiAuraActive ? 'rgba(255, 212, 96, 0.72)' : 'rgba(246, 240, 224, 0.2)'
    ctx.lineWidth = this.koiAuraActive ? 2 : 1.5
    ctx.beginPath()
    ctx.roundRect(14, 14, L.width - 28, L.height - 24, [110, 110, 12, 12])
    ctx.stroke()

    ctx.strokeStyle = this.koiAuraActive ? 'rgba(255, 202, 71, 0.42)' : `${m.accentHex}66`
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(19, 19, L.width - 38, L.height - 34, [104, 104, 10, 10])
    ctx.stroke()
    ctx.restore()
  }

  private drawGeometricArtwork(): void {
    const ctx = this.ctx
    const L = this.layout
    const m = this.sm.machineDef
    const cx = L.width * 0.5
    const cy = (L.pegFieldTop + L.pegFieldBottom) * 0.5

    ctx.save()
    ctx.strokeStyle = 'rgba(255, 244, 220, 0.08)'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.arc(cx, cy, L.width * 0.32, 0, Math.PI * 2)
    ctx.stroke()

    ctx.strokeStyle = 'rgba(255, 202, 71, 0.11)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(cx, cy, L.width * 0.19, 0, Math.PI * 2)
    ctx.stroke()

    ctx.strokeStyle = 'rgba(255, 202, 71, 0.35)'
    ctx.lineWidth = 1.6
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const ay = L.spawn.y + 4
    for (let i = 0; i < 3; i++) {
      const ax = L.width * 0.64 - i * 16
      ctx.beginPath()
      ctx.moveTo(ax + 5, ay - 4)
      ctx.lineTo(ax, ay)
      ctx.lineTo(ax + 5, ay + 4)
      ctx.stroke()
    }

    ctx.fillStyle = 'rgba(246, 240, 224, 0.28)'
    ctx.textAlign = 'center'
    ctx.font = '700 9px "Space Grotesk", sans-serif'
    ctx.fillText(m.stencil, cx, 34)
    ctx.restore()
  }

  private drawSpawnPreview(): void {
    const phase = this.sm.phase
    if (phase !== 'FIRE' && phase !== 'BET_WINDOW') return
    const ctx = this.ctx
    const { x, y } = this.layout.spawn
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 5.5)

    ctx.save()
    const g = ctx.createRadialGradient(x, y, 2, x, y, 17 + pulse * 4)
    g.addColorStop(0, `rgba(255, 202, 71, ${0.5 + pulse * 0.25})`)
    g.addColorStop(1, 'rgba(255, 202, 71, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, 17 + pulse * 4, 0, Math.PI * 2)
    ctx.fill()

    const r = this.layout.ballRadius * 0.94
    const ballG = ctx.createRadialGradient(x - 3, y - 3, 1, x, y, r)
    ballG.addColorStop(0, '#ffffff')
    ballG.addColorStop(0.42, this.ballSkin.color)
    ballG.addColorStop(1, this.ballSkin.glow)
    ctx.fillStyle = ballG
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  /** 底部 12 槽背光亚克力中奖区 + NO.09 翡翠抽卡槽 + 白炽红橙灯珠 */
  private drawLanePocket(
    i: number,
    isLit: boolean,
    isCollectorSlot: boolean,
    boost: number
  ): void {
    const ctx = this.ctx
    const L = this.layout
    const laneLeft = L.lanes.left + L.lanes.width * i
    const x = laneLeft + L.lanes.width * 0.5
    const lampY = L.lanes.landY + L.height * 0.028
    const baseY = L.height * 0.968
    const slotW = L.lanes.width - 3

    if (isLit || boost > 0) {
      const pulse = isLit ? 0.08 * Math.sin(this.elapsed * 6 + i * 0.7) : 0
      const alpha = Math.min(0.85, (isLit ? 0.34 + pulse : 0) + boost * 0.42)
      const sg = ctx.createLinearGradient(0, L.lanes.top, 0, baseY)
      sg.addColorStop(0, `rgba(255, 202, 71, ${alpha * 0.2})`)
      sg.addColorStop(0.45, `rgba(232, 73, 42, ${alpha * 0.75})`)
      sg.addColorStop(1, `rgba(255, 212, 102, ${alpha})`)
      ctx.fillStyle = sg
      ctx.beginPath()
      ctx.roundRect(laneLeft + 1.5, L.lanes.top + 1, slotW, baseY - L.lanes.top - 1, [4, 4, 2, 2])
      ctx.fill()
    } else if (isCollectorSlot) {
      // NO.09 翡翠抽卡槽：清透翠绿背光
      const sg = ctx.createLinearGradient(0, L.lanes.top, 0, baseY)
      sg.addColorStop(0, 'rgba(36, 184, 138, 0.08)')
      sg.addColorStop(1, 'rgba(36, 184, 138, 0.32)')
      ctx.fillStyle = sg
      ctx.beginPath()
      ctx.roundRect(laneLeft + 1.5, L.lanes.top + 1, slotW, baseY - L.lanes.top - 1, [4, 4, 2, 2])
      ctx.fill()
    } else {
      ctx.fillStyle = 'rgba(7, 13, 26, 0.48)'
      ctx.fillRect(laneLeft + 1.5, L.lanes.top + 2, slotW, baseY - L.lanes.top - 2)
    }

    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '800 8.5px "JetBrains Mono", "Noto Sans SC", monospace'
    ctx.fillStyle = isLit
      ? '#fff9e6'
      : isCollectorSlot
        ? '#67e8bd'
        : 'rgba(182, 198, 224, 0.38)'
    ctx.fillText(isCollectorSlot && !isLit ? '卡' : String(i + 1), x, L.lanes.top + 12)
    ctx.restore()

    if (isLit || boost > 0) {
      const glowR = 13 + (isLit ? 7 : 0) + boost * 14
      const alpha = Math.min(0.95, 0.46 + boost * 0.45)
      const g = ctx.createRadialGradient(x, lampY, 0, x, lampY, glowR)
      g.addColorStop(0, `rgba(255, 245, 212, ${alpha})`)
      g.addColorStop(0.4, `rgba(255, 98, 66, ${alpha * 0.9})`)
      g.addColorStop(1, 'rgba(232, 73, 42, 0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x, lampY, glowR, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.strokeStyle = isLit
      ? '#ffe6a3'
      : isCollectorSlot
        ? 'rgba(69, 212, 163, 0.7)'
        : 'rgba(180, 198, 228, 0.28)'
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.arc(x, lampY, 5.8, 0, Math.PI * 2)
    ctx.stroke()

    ctx.fillStyle = isLit ? '#ff5938' : isCollectorSlot ? '#159970' : '#182742'
    ctx.beginPath()
    ctx.arc(x, lampY, 4.6, 0, Math.PI * 2)
    ctx.fill()

    if (isLit || isCollectorSlot) {
      ctx.fillStyle = isLit ? '#fff9e6' : '#a7f3d0'
      ctx.beginPath()
      ctx.arc(x - 1.2, lampY - 1.2, 2, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  /** 与物理碰撞逐像素一致的倾斜漏斗导板 + 底部 12 轨镀铬分道壁 */
  private drawFunnelAndDividers(): void {
    const ctx = this.ctx
    const L = this.layout
    const baseY = L.height * 0.968
    const outerL = L.lanes.left + L.lanes.width
    const outerR = L.lanes.left + L.lanes.width * (L.lanes.count - 1)
    const rampStartY = L.spawn.y + 12

    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    // 1. 顶部左右漏斗倾斜导板 + 垂直漏斗壁（物理碰撞实体可视化！）
    ctx.strokeStyle = '#e5bc5c'
    ctx.lineWidth = 3.2
    ctx.beginPath()
    // 左侧斜坡 → 垂直漏斗段
    ctx.moveTo(L.wallLeft, rampStartY)
    ctx.lineTo(outerL, L.outerDividerTop)
    ctx.lineTo(outerL, L.outerDividerBottom)
    // 右侧斜坡 → 垂直漏斗段
    ctx.moveTo(L.wallRight, rampStartY)
    ctx.lineTo(outerR, L.outerDividerTop)
    ctx.lineTo(outerR, L.outerDividerBottom)
    ctx.stroke()

    // 漏斗壁高光细线
    ctx.strokeStyle = 'rgba(255, 250, 232, 0.55)'
    ctx.lineWidth = 1
    ctx.stroke()

    // 漏斗底端圆帽铆钉
    ctx.fillStyle = '#ffda75'
    for (const [rx, ry] of [
      [outerL, L.outerDividerTop],
      [outerL, L.outerDividerBottom],
      [outerR, L.outerDividerTop],
      [outerR, L.outerDividerBottom]
    ]) {
      ctx.beginPath()
      ctx.arc(rx, ry, 3, 0, Math.PI * 2)
      ctx.fill()
    }

    // 2. 底部 12 轨分道壁（镀铬金属隔板 + 顶部圆头钉）
    ctx.strokeStyle = '#c5d2e8'
    ctx.lineWidth = 2.6
    ctx.beginPath()
    for (let i = 1; i < L.lanes.count; i++) {
      const x = L.lanes.left + L.lanes.width * i
      ctx.moveTo(x, L.lanes.top)
      ctx.lineTo(x, baseY)
    }
    // 底板横托轨
    ctx.moveTo(L.wallLeft, baseY)
    ctx.lineTo(L.wallRight, baseY)
    ctx.stroke()

    // 分道壁顶部高光钢钉帽
    for (let i = 1; i < L.lanes.count; i++) {
      const x = L.lanes.left + L.lanes.width * i
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(x, L.lanes.top, 2.7, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  /** 右侧精钢供珠发射轨 */
  private drawShooterRail(): void {
    const ctx = this.ctx
    const L = this.layout
    ctx.save()
    ctx.strokeStyle = 'rgba(197, 210, 232, 0.28)'
    ctx.lineWidth = 5
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(L.width - 11, L.height * 0.968)
    ctx.lineTo(L.width - 11, L.spawn.y + 24)
    ctx.quadraticCurveTo(L.width - 11, L.spawn.y - 10, L.spawn.x - 14, L.spawn.y - 10)
    ctx.stroke()

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.restore()
  }

  /** 精钢钉阵 + 经典红白金街机 Pop Bumper 弹跳钉 */
  private drawPegsAndBumpers(): void {
    const ctx = this.ctx
    const L = this.layout
    const pegs = L.pegs
    const flash = this.world.pegFlash

    for (let i = 0; i < L.pegCount; i++) {
      const x = pegs[i * 3]
      const y = pegs[i * 3 + 1]
      const r = pegs[i * 3 + 2]
      const f = flash[i]
      const isBumper = L.bumperIndices.indexOf(i) >= 0

      if (isBumper) {
        const br = 8.4 + f * 1.6
        const glow = 12 + f * 16

        // 碰撞冲击波环
        if (f > 0.1) {
          ctx.strokeStyle = `rgba(255, 202, 71, ${Math.min(1, f * 0.85)})`
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(x, y, br + (1.6 - f) * 14, 0, Math.PI * 2)
          ctx.stroke()
        }

        // 暖光晕
        const bg = ctx.createRadialGradient(x, y, 2, x, y, br + glow)
        bg.addColorStop(0, `rgba(255, 198, 70, ${0.42 + f * 0.4})`)
        bg.addColorStop(0.55, `rgba(232, 73, 42, ${0.22 + f * 0.25})`)
        bg.addColorStop(1, 'rgba(232, 73, 42, 0)')
        ctx.fillStyle = bg
        ctx.beginPath()
        ctx.arc(x, y, br + glow, 0, Math.PI * 2)
        ctx.fill()

        // 阴影
        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
        ctx.beginPath()
        ctx.arc(x + 1.5, y + 2.8, br, 0, Math.PI * 2)
        ctx.fill()

        // 外圈朱红珐琅帽
        ctx.fillStyle = '#e8492a'
        ctx.beginPath()
        ctx.arc(x, y, br, 0, Math.PI * 2)
        ctx.fill()

        // 奶白中环
        ctx.fillStyle = '#fff9ee'
        ctx.beginPath()
        ctx.arc(x, y, br * 0.68, 0, Math.PI * 2)
        ctx.fill()

        // 内芯鎏金铆钉
        const core = ctx.createRadialGradient(x - 1.5, y - 1.5, 0.5, x, y, br * 0.42)
        core.addColorStop(0, '#fffdf2')
        core.addColorStop(0.45, '#ffca47')
        core.addColorStop(1, '#c97b00')
        ctx.fillStyle = core
        ctx.beginPath()
        ctx.arc(x, y, br * 0.42, 0, Math.PI * 2)
        ctx.fill()
      } else {
        const isBounty = this.sm.ctx.bountyPegIndices.includes(i)
        const isBountyHit = isBounty && this.sm.ctx.bountyPegHits.includes(i)

        // 钉座浅金垫圈 + 投影
        ctx.fillStyle = 'rgba(0, 0, 0, 0.42)'
        ctx.beginPath()
        ctx.arc(x + 1.3, y + 2.2, r + 0.5, 0, Math.PI * 2)
        ctx.fill()

        if (isBounty) {
          const pulse = 0.65 + Math.sin(this.elapsed * 8 + i) * 0.35
          const arcColor = isBountyHit ? 'rgba(69, 212, 163, 0.75)' : `rgba(56, 189, 248, ${0.85 * pulse})`
          const glow = ctx.createRadialGradient(x, y, 1, x, y, r + 11)
          glow.addColorStop(0, arcColor)
          glow.addColorStop(1, 'rgba(56, 189, 248, 0)')
          ctx.fillStyle = glow
          ctx.beginPath()
          ctx.arc(x, y, r + 11, 0, Math.PI * 2)
          ctx.fill()

          ctx.strokeStyle = isBountyHit ? '#6ee7b7' : '#7dd3fc'
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.arc(x, y, r + 3.2 + (isBountyHit ? 0 : pulse * 2.2), 0, Math.PI * 2)
          ctx.stroke()

          ctx.fillStyle = isBountyHit ? '#34d399' : '#38bdf8'
          ctx.beginPath()
          ctx.arc(x, y, r + 0.9, 0, Math.PI * 2)
          ctx.fill()

          ctx.fillStyle = '#ffffff'
          ctx.beginPath()
          ctx.arc(x - 0.8, y - 0.8, r * 0.45, 0, Math.PI * 2)
          ctx.fill()
        } else if (f > 0.05) {
          ctx.strokeStyle = `rgba(255, 224, 130, ${f * 0.9})`
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.arc(x, y, r + 2.2 + (1 - f) * 5.5, 0, Math.PI * 2)
          ctx.stroke()

          ctx.fillStyle = '#ffffff'
          ctx.beginPath()
          ctx.arc(x, y, r + f * 1.4, 0, Math.PI * 2)
          ctx.fill()
        } else {
          // 外圈浅铜垫圈
          ctx.fillStyle = 'rgba(240, 185, 72, 0.35)'
          ctx.beginPath()
          ctx.arc(x, y, r + 1.2, 0, Math.PI * 2)
          ctx.fill()

          // 镀铬钢钉帽
          const pg = ctx.createRadialGradient(x - 1.2, y - 1.2, 0.4, x, y, r)
          pg.addColorStop(0, '#ffffff')
          pg.addColorStop(0.45, '#f4d37e')
          pg.addColorStop(1, '#9c7120')
          ctx.fillStyle = pg
          ctx.beginPath()
          ctx.arc(x, y, r, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }
  }

  /** 机械翻页倍数鼓（Split-Flap Drum） */
  private drawMultDrum(): void {
    const ctx = this.ctx
    const L = this.layout
    const cx = L.width / 2
    const cy = L.height * 0.46
    const pw = L.width * 0.58
    const ph = L.height * 0.165
    const now = Date.now()
    const rolling = this.sm.phase === 'ROLL_MULT'

    const x0 = cx - pw / 2
    const y0 = cy - ph / 2

    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
    ctx.shadowBlur = 24
    ctx.shadowOffsetY = 8

    ctx.beginPath()
    ctx.roundRect(x0, y0, pw, ph, 14)
    ctx.fillStyle = 'rgba(248, 244, 234, 0.96)'
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0

    ctx.strokeStyle = rolling ? '#1f4f9c' : '#e8492a'
    ctx.lineWidth = 2.5
    ctx.stroke()

    // 翻页机械中缝
    ctx.strokeStyle = 'rgba(26, 32, 44, 0.14)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(x0 + 12, cy - 4)
    ctx.lineTo(x0 + pw - 12, cy - 4)
    ctx.stroke()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    let value: number
    let offsetY = 0
    let scale = 1
    if (rolling) {
      const levels = this.sm.machineDef.multLevels
      const t = Math.max(0, Math.min(1, 1 - (this.sm.ctx.rollEndTs - now) / CONFIG.mult.rollAnimMs))
      const flips = Math.floor(16 * (1 - Math.pow(1 - t, 3)))
      value = levels[flips % levels.length]
      offsetY = (((t * 16) % 1) - 0.5) * 7
    } else {
      value = this.sm.ctx.mult
      const p = Math.max(0, Math.min(1, 1 - this.multLockFlash / 0.48))
      const c1 = 1.70158
      const c3 = c1 + 1
      const e = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2)
      scale = 1.45 - 0.45 * e
    }

    ctx.translate(cx, cy - 4 + offsetY)
    ctx.scale(scale, scale)
    ctx.font = `800 ${Math.round(ph * 0.56)}px "JetBrains Mono", "Space Grotesk", monospace`
    ctx.fillStyle = rolling ? '#1a202c' : '#e8492a'
    ctx.fillText(`${value}×`, 0, 0)

    ctx.scale(1 / scale, 1 / scale)
    ctx.font = `700 ${Math.round(ph * 0.14)}px "Space Grotesk", "Noto Sans SC", sans-serif`
    ctx.fillStyle = '#566073'
    ctx.fillText(rolling ? 'ROLLING MULTIPLIER' : 'LOCKED · 目标轨道已亮灯', 0, ph * 0.34)
    ctx.restore()
  }

  private drawPayoutCounter(): void {
    if (this.payoutTimer <= 0 || this.payoutTotal <= 0) return
    const ctx = this.ctx
    const L = this.layout
    const alpha = Math.min(1, this.payoutTimer / 0.4)
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `800 ${Math.round(L.height * 0.064)}px "JetBrains Mono", "Noto Sans SC", sans-serif`
    ctx.fillStyle = '#ffca47'
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)'
    ctx.shadowBlur = 14
    ctx.fillText(`+${this.payoutShown} 珠`, L.width / 2, L.height * 0.15)
    ctx.restore()
  }

  private drawFeederBalls(): void {
    const ctx = this.ctx
    const pos = { x: 0, y: 0 }
    const ghost = { x: 0, y: 0 }
    const r = 9.5
    for (let i = 0; i < this.feederPool.length; i++) {
      const fb = this.feederPool[i]
      if (!fb.active || fb.delay > 0) continue
      const t = Math.min(1, fb.t)
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
      this.feederAt(eased, pos)

      for (let g = 0; g < 2; g++) {
        const gt = Math.max(0, eased - 0.05 * (g + 1))
        this.feederAt(gt, ghost)
        ctx.fillStyle = `rgba(255, 202, 71, ${0.28 - g * 0.12})`
        ctx.beginPath()
        ctx.arc(ghost.x, ghost.y, r - g, 0, Math.PI * 2)
        ctx.fill()
      }

      const g2 = ctx.createRadialGradient(pos.x - 2.8, pos.y - 2.8, 1, pos.x, pos.y, r)
      g2.addColorStop(0, '#ffffff')
      g2.addColorStop(0.45, '#e8eef5')
      g2.addColorStop(1, '#7c8ea3')
      ctx.fillStyle = g2
      ctx.beginPath()
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  private drawWinningBeam(lane: number): void {
    const ctx = this.ctx
    const L = this.layout
    const cx = L.lanes.left + L.lanes.width * (lane + 0.5)
    const w = L.lanes.width * 0.96
    const topY = L.height * 0.06
    const intensity = Math.min(1, this.winFlash)
    const g = ctx.createLinearGradient(0, topY, 0, L.lanes.landY)
    g.addColorStop(0, 'rgba(255, 202, 71, 0)')
    g.addColorStop(0.35, `rgba(255, 202, 71, ${0.25 * intensity})`)
    g.addColorStop(0.8, `rgba(232, 73, 42, ${0.44 * intensity})`)
    g.addColorStop(1, `rgba(255, 250, 232, ${0.85 * intensity})`)
    ctx.fillStyle = g
    ctx.fillRect(cx - w / 2, topY, w, L.lanes.landY - topY + 12)
  }

  private drawBall(): void {
    const ctx = this.ctx
    const w = this.world
    const L = this.layout
    if (w.state === 'idle') return

    const inPocket = w.state === 'sinking' || w.state === 'landed'
    let pocketP = 0
    if (inPocket) {
      pocketP = Math.max(0, Math.min(1, (w.by - L.lanes.landY) / SINK_DEPTH))
      const px = L.lanes.left + L.lanes.width * ((w.landedLane >= 0 ? w.landedLane : 0) + 0.5)
      const py = L.lanes.landY + L.height * 0.014
      ctx.beginPath()
      ctx.ellipse(px, py, L.lanes.width * 0.34, 5, 0, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
      ctx.fill()
    }

    const isGolden = this.sm.ctx.isGoldenBall
    const n = Math.min(w.trailLen, w.trailX.length)
    for (let i = 1; i <= n; i++) {
      const idx = (w.trailLen - i + w.trailX.length * 2) % w.trailX.length
      const alpha = (isGolden ? 0.42 : 0.25) * (1 - i / n)
      if (alpha <= 0.02) continue
      ctx.fillStyle = isGolden
        ? `rgba(255, 198, 48, ${alpha})`
        : this.ballSkin.glow + Math.round(alpha * 255).toString(16).padStart(2, '0')
      ctx.beginPath()
      ctx.arc(w.trailX[idx], w.trailY[idx], this.layout.ballRadius * (1 - i / (n * 1.55)), 0, Math.PI * 2)
      ctx.fill()
    }

    const r = this.layout.ballRadius * (1 - 0.52 * pocketP) * (isGolden ? 1.08 : 1)
    const speed = Math.sqrt(w.bvx * w.bvx + w.bvy * w.bvy)
    const stretch = 1 + Math.min(0.22, speed / 1450)
    const squash = 1 / Math.sqrt(stretch)
    const angle = Math.atan2(w.bvy, w.bvx)

    if (!inPocket) {
      if (isGolden) {
        const aura = ctx.createRadialGradient(w.bx, w.by, 2, w.bx, w.by, r * 2.2)
        aura.addColorStop(0, 'rgba(255, 224, 96, 0.55)')
        aura.addColorStop(1, 'rgba(255, 140, 0, 0)')
        ctx.fillStyle = aura
        ctx.beginPath()
        ctx.arc(w.bx, w.by, r * 2.2, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)'
      ctx.beginPath()
      ctx.arc(w.bx + 2.4, w.by + 3.6, r * 0.96, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.save()
    ctx.globalAlpha = 1 - 0.72 * pocketP
    ctx.translate(w.bx, w.by)
    if (speed > 40) ctx.rotate(angle)
    ctx.scale(stretch, squash)

    const g = ctx.createRadialGradient(-r * 0.32, -r * 0.36, 1, 0, 0, r)
    if (isGolden) {
      g.addColorStop(0, '#fffef4')
      g.addColorStop(0.35, '#ffdf59')
      g.addColorStop(0.8, '#e68a00')
      g.addColorStop(1, '#994700')
    } else {
      g.addColorStop(0, '#ffffff')
      g.addColorStop(0.38, this.ballSkin.color)
      g.addColorStop(1, this.ballSkin.glow)
    }
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fill()

    ctx.strokeStyle = isGolden ? 'rgba(255, 250, 210, 0.92)' : 'rgba(255, 255, 255, 0.55)'
    ctx.lineWidth = isGolden ? 1.2 : 0.9
    ctx.stroke()
    ctx.restore()
  }

  /** 双球弹射器副球渲染（专属鎏金光泽，与主球清晰区分） */
  private drawCompanionBall(): void {
    const c = this.world.companion
    if (!c || c.state === 'idle' || c.delay > 0) return
    this.drawExtraSteelBall(c, '#ffe07d', '#d97706', 'rgba(255, 198, 66,')
  }

  /** NO.04 FEVER 十连珠狂潮：绘制全部 10 颗纯物理自由钢珠 */
  private drawRushBalls(): void {
    const list = this.world.rushBalls
    if (list.length === 0) return
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      if (b.state === 'idle' || b.state === 'landed' || b.delay > 0) continue
      const isWarm = i % 2 === 0
      this.drawExtraSteelBall(
        b,
        isWarm ? '#ffd966' : '#a7f3d0',
        isWarm ? '#d9532f' : '#0f766e',
        isWarm ? 'rgba(255, 185, 66,' : 'rgba(69, 212, 163,'
      )
    }
  }

  private drawExtraSteelBall(
    c: NonNullable<PlinkoWorld['companion']>,
    colorMid: string,
    colorEdge: string,
    trailPrefix: string
  ): void {
    const ctx = this.ctx
    const L = this.layout

    const inPocket = c.state === 'sinking' || c.state === 'landed'
    let pocketP = 0
    if (inPocket) {
      pocketP = Math.max(0, Math.min(1, (c.by - L.lanes.landY) / SINK_DEPTH))
      const px = L.lanes.left + L.lanes.width * ((c.landedLane >= 0 ? c.landedLane : 0) + 0.5)
      const py = L.lanes.landY + L.height * 0.014
      ctx.beginPath()
      ctx.ellipse(px, py, L.lanes.width * 0.34, 5, 0, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
      ctx.fill()
    }

    const n = Math.min(c.trailLen, c.trailX.length)
    for (let i = 1; i <= n; i++) {
      const idx = (c.trailLen - i + c.trailX.length * 2) % c.trailX.length
      const alpha = 0.28 * (1 - i / n)
      if (alpha <= 0.02) continue
      ctx.fillStyle = `${trailPrefix} ${alpha})`
      ctx.beginPath()
      ctx.arc(c.trailX[idx], c.trailY[idx], L.ballRadius * (1 - i / (n * 1.55)), 0, Math.PI * 2)
      ctx.fill()
    }

    const r = L.ballRadius * (1 - 0.52 * pocketP)
    const speed = Math.sqrt(c.bvx * c.bvx + c.bvy * c.bvy)
    const stretch = 1 + Math.min(0.22, speed / 1450)
    const squash = 1 / Math.sqrt(stretch)
    const angle = Math.atan2(c.bvy, c.bvx)

    if (!inPocket) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)'
      ctx.beginPath()
      ctx.arc(c.bx + 2.4, c.by + 3.6, r * 0.96, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.save()
    ctx.globalAlpha = 1 - 0.72 * pocketP
    ctx.translate(c.bx, c.by)
    if (speed > 40) ctx.rotate(angle)
    ctx.scale(stretch, squash)

    const g = ctx.createRadialGradient(-r * 0.32, -r * 0.36, 1, 0, 0, r)
    g.addColorStop(0, '#ffffff')
    g.addColorStop(0.36, colorMid)
    g.addColorStop(1, colorEdge)
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fill()

    ctx.strokeStyle = 'rgba(255, 250, 224, 0.8)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
  }

  /** 柏青哥式「听牌慢动作（Reach Time）」聚光灯特写与悬念暗角 */
  private drawReachOverlay(): void {
    const ctx = this.ctx
    const L = this.layout
    const k = Math.max(0, Math.min(1, this.reachIntensity))

    ctx.save()
    // 周边微暗聚焦
    const vig = ctx.createRadialGradient(
      this.reachTargetX,
      L.lanes.top + 10,
      36,
      this.reachTargetX,
      L.lanes.top + 10,
      L.height * 0.75
    )
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)')
    vig.addColorStop(1, `rgba(6, 10, 20, ${0.42 * k})`)
    ctx.fillStyle = vig
    ctx.fillRect(0, 0, L.width, L.height)

    // 垂直金光聚光灯锥
    const cone = ctx.createLinearGradient(0, L.lanes.top - 120, 0, L.lanes.landY + 12)
    cone.addColorStop(0, 'rgba(255, 202, 71, 0)')
    cone.addColorStop(0.6, `rgba(255, 202, 71, ${0.14 * k})`)
    cone.addColorStop(1, `rgba(255, 224, 130, ${0.32 * k})`)
    ctx.fillStyle = cone
    ctx.beginPath()
    ctx.moveTo(this.reachTargetX - 10, L.lanes.top - 120)
    ctx.lineTo(this.reachTargetX + 10, L.lanes.top - 120)
    ctx.lineTo(this.reachTargetX + L.lanes.width * 1.1, L.lanes.landY + 12)
    ctx.lineTo(this.reachTargetX - L.lanes.width * 1.1, L.lanes.landY + 12)
    ctx.closePath()
    ctx.fill()

    // 顶部 REACH 脉冲徽章
    ctx.globalAlpha = k
    ctx.fillStyle = 'rgba(232, 73, 42, 0.92)'
    ctx.beginPath()
    ctx.roundRect(L.width * 0.5 - 56, 62, 112, 20, 10)
    ctx.fill()
    ctx.strokeStyle = '#ffdf78'
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.fillStyle = '#fff9eb'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '800 10px "JetBrains Mono", "Noto Sans SC", sans-serif'
    ctx.fillText('⚡ REACH · 听牌', L.width * 0.5, 72.5)
    ctx.restore()
  }

  private drawPowerGauge(): void {
    const ctx = this.ctx
    const L = this.layout
    const x = L.width - 28
    const h = Math.round(L.height * 0.24)
    const y = Math.round(L.height * 0.25)

    ctx.save()
    ctx.fillStyle = 'rgba(10, 18, 34, 0.78)'
    ctx.beginPath()
    ctx.roundRect(x - 2, y - 2, 12, h + 4, 6)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'
    ctx.lineWidth = 1
    ctx.stroke()

    const p = Math.max(0, Math.min(1, this.chargePower))
    const grad = ctx.createLinearGradient(x, y + h, x, y)
    grad.addColorStop(0, '#24b88a')
    grad.addColorStop(0.55, '#ffca47')
    grad.addColorStop(1, '#ff5938')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.roundRect(x, y + h * (1 - p), 8, Math.max(2, h * p), 4)
    ctx.fill()
    ctx.restore()
  }

  private drawGlassHighlight(): void {
    const ctx = this.ctx
    const L = this.layout
    const sheen = ctx.createLinearGradient(0, 0, L.width * 0.85, L.height * 0.5)
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.065)')
    sheen.addColorStop(0.3, 'rgba(255, 255, 255, 0.02)')
    sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = sheen
    ctx.fillRect(0, 0, L.width, L.height)
  }
}
