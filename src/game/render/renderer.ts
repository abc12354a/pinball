import { CONFIG } from '../../config/config'
import type { BoardLayout } from './board'
import type { PlinkoWorld } from '../physics/world'
import { isPegClearedByCore, SINK_DEPTH } from '../physics/world'
import type { StateMachine } from '../core/stateMachine'
import type { Phase } from '../core/types'
import { ParticlePool, ScreenShake, FloatingTextPool, PayoutHopper } from './effects'

/**
 * Canvas 2D 渲染器 · Android Material Design 3（Material You）弹珠盘面。
 *
 * 与物理碰撞几何 100% 像素级对齐：
 * - Material You 柔和浅色 Tonals 表面 + 机台主题动态强调色
 * - 顶部 M3 胶囊滑动奖励门 + 圆润漏斗导板
 * - 带轻量投影与 Material Ripple 碰撞水波纹的精钢钉阵
 * - Material FAB 风格多层圆环弹跳钉（Pop Bumper）
 * - NO.18 悬浮 Boss 能量晶核、NO.21 蓝橙量子传送门、NO.24 电磁上挑压哨区与冲击波
 * - 底部 12 轨卡片式收球槽 + 高对比度发光目标灯柱
 * - M3 Elevated 倍数卡片 + 蓄力时发光圆环进度与轨道能量条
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
  private pulseWave = { active: false, t: 0, x: 0, y: 0, isClutch: false }

  /** 顶部滑动奖励门参数（由引擎每帧写入，支持 R 光环加宽与 NO.13 双门） */
  gateX = 187.5
  gateWidth: number = CONFIG.bonusGate.width
  dualGateActive = false
  secondGateX = 187.5
  /** 听牌慢动作聚光灯强度（0..1）与目标轨道中心 X */
  reachIntensity = 0
  reachTargetX = 187.5
  /** NO.07 机械翻牌奖池、NO.04 金球充能、NO.18 Boss 晶核、SSR 锦鲤金边 */
  jackpotPool: number = CONFIG.jackpot.initialBalls
  goldenCharge = 0
  koiAuraActive = false
  coreState = {
    level: 1,
    hp: CONFIG.coreBreaker.tiers[0].maxHp as number,
    maxHp: CONFIG.coreBreaker.tiers[0].maxHp as number,
    name: CONFIG.coreBreaker.tiers[0].name as string
  }
  chargePower = 0
  externalCharging = false
  ballSkin = { color: '#64748b', glow: '#1e293b' }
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
    this.floatingTexts.spawn(text, cx, this.layout.lanes.landY - 26, '#d93025', 21)
  }

  celebrateOverdrive(bonusBalls: number): void {
    const L = this.layout
    this.shake.addTrauma(0.6)
    this.particles.burst(L.width / 2, L.height * 0.42, 42, ['#f9ab00', '#d93025', '#0b57d0'])
    this.particles.confetti(L.width, 40)
    this.payoutHopper.spawnFromLane(L.width / 2, L.height * 0.48, 22)
    this.floatingTexts.spawn(`充能喷泉 +${bonusBalls} 珠!`, L.width / 2, L.height * 0.28, '#e37400', 22)
  }

  /** 穿过顶部滑动奖励门：M3 主色高亮爆闪 */
  celebrateGate(x: number, y: number, label: string): void {
    this.gateFlash = 0.85
    this.shake.addTrauma(0.24)
    this.particles.burst(x, y, 22, ['#0b57d0', '#f9ab00', '#006a60'])
    this.floatingTexts.spawn(label, x, y - 16, '#0b57d0', 18)
  }

  /** NO.09 / NO.13 撞击通电赏金电弧钉特效 */
  celebrateBountyPeg(x: number, y: number, rewardBalls: number, hits: number): void {
    this.shake.addTrauma(0.22)
    this.particles.burst(x, y, 16, ['#0284c7', '#0b57d0', '#006a60'])
    const label =
      hits >= CONFIG.bountyPegs.comboTarget
        ? `⚡三连炸 +${rewardBalls}珠!`
        : `⚡+${rewardBalls}珠 (${hits}/${CONFIG.bountyPegs.comboTarget})`
    this.floatingTexts.spawn(label, x, y - 14, '#0284c7', 15)
  }

  /** NO.04 FEVER 十连珠狂潮单球命中飘字 */
  celebrateRushHit(x: number, y: number, rewardBalls: number): void {
    this.particles.burst(x, y - 4, 14, ['#f9ab00', '#d93025', '#0b57d0'])
    this.floatingTexts.spawn(`+${rewardBalls}`, x, y - 18, '#d93025', 16)
  }

  /** NO.09 集卡专机：落入 1/12 号翡翠抽卡槽特效 */
  celebrateCollectorSlot(lane: number): void {
    const L = this.layout
    const cx = L.lanes.left + L.lanes.width * (lane + 0.5)
    this.particles.burst(cx, L.lanes.landY - 8, 24, ['#006a60', '#188038', '#0b57d0'])
    this.floatingTexts.spawn('翡翠槽 +1 图鉴卡!', cx, L.lanes.landY - 24, '#006a60', 18)
  }

  celebrateRefund(refundBalls: number): void {
    const L = this.layout
    this.particles.burst(L.width / 2, L.lanes.landY - 12, 16, ['#006a60', '#0b57d0'])
    this.floatingTexts.spawn(`止损返还 +${refundBalls} 珠`, L.width / 2, L.height * 0.62, '#006a60', 18)
  }

  celebrateSweetSpot(bonusMult: number): void {
    const { x, y } = this.layout.spawn
    this.shake.addTrauma(0.24)
    this.particles.burst(x, y, 22, ['#f9ab00', '#0b57d0', '#d93025'])
    this.floatingTexts.spawn(`★ 甜蜜点 +${bonusMult}×!`, this.layout.width * 0.5, this.layout.height * 0.24, '#e37400', 20)
  }

  celebrateBumper(x: number, y: number, reward = 1): void {
    this.shake.addTrauma(0.28)
    this.particles.spark(x, y, 0, -1, 10)
    this.particles.burst(x, y, 16, ['#f9ab00', '#d93025', '#0b57d0'])
    this.floatingTexts.spawn(reward > 0 ? `+${reward} 珠` : '充能!', x, y - 16, '#e37400', 17)
  }

  /** NO.18 破核打砖块机：撞击 Boss 能量晶核掉碎片 */
  celebrateCoreHit(x: number, y: number, shardBalls: number): void {
    this.shake.addTrauma(0.32)
    this.particles.burst(x, y, 20, ['#f9ab00', '#e37400', '#fff7e6'])
    this.floatingTexts.spawn(`晶核 -1 HP · +${shardBalls}珠`, x, y - 26, '#b25e09', 15)
  }

  /** NO.18 破核打砖块机：击碎 Boss 能量晶核爆仓 */
  celebrateCoreShatter(x: number, y: number, shatterBalls: number, tierName: string): void {
    this.shake.addTrauma(0.72)
    this.particles.burst(x, y, 48, ['#f9ab00', '#d93025', '#b25e09', '#ffffff'])
    this.particles.confetti(this.layout.width, 46)
    this.payoutHopper.spawnFromLane(x, y + 10, 26)
    this.floatingTexts.spawn(`💥 ${tierName}破核 +${shatterBalls}珠!`, x, y - 34, '#d93025', 19)
  }

  /** NO.21 量子传送门机：蓝门吸入→橙门喷射跃迁 */
  celebratePortalWarp(ex: number, ey: number, ox: number, oy: number, bonusMult: number): void {
    this.shake.addTrauma(0.3)
    this.particles.burst(ex, ey, 20, ['#0284c7', '#00639b', '#bae6fd'])
    this.particles.burst(ox, oy, 24, ['#f97316', '#f9ab00', '#ffffff'])
    this.floatingTexts.spawn(`🌀 量子跃迁 +${bonusMult}×!`, ox, oy - 18, '#00639b', 18)
  }

  /** NO.24 脉冲微操机：空中电磁上挑救球冲击波 */
  celebrateActivePulse(x: number, y: number, isClutch: boolean): void {
    this.pulseWave.active = true
    this.pulseWave.t = 0
    this.pulseWave.x = x
    this.pulseWave.y = y
    this.pulseWave.isClutch = isClutch
    this.shake.addTrauma(isClutch ? 0.45 : 0.28)
    this.particles.burst(
      x,
      y,
      isClutch ? 34 : 20,
      isClutch ? ['#a90057', '#f9ab00', '#ffffff'] : ['#a90057', '#ec4899', '#fbcfe8']
    )
    this.floatingTexts.spawn(
      isClutch ? `⚡ 压哨救球 +${CONFIG.activePulse.clutchMultBonus}×!` : '⚡ 电磁上挑!',
      x,
      y - 22,
      isClutch ? '#a90057' : '#be185d',
      isClutch ? 19 : 16
    )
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
        '#0b57d0',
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
    if (this.pulseWave.active) {
      this.pulseWave.t += dtSec / 0.52
      if (this.pulseWave.t >= 1) this.pulseWave.active = false
    }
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
        this.particles.burst(this.layout.spawn.x, this.layout.spawn.y, 6, ['#0b57d0', '#f9ab00'])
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

    // Material You 浅色 Tonal 背景铺满整个画布
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const outer = ctx.createLinearGradient(0, 0, 0, physH)
    outer.addColorStop(0, m.enamelStops[0])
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
      this.particles.burst(cx, cy, 22, ['#0b57d0', '#d93025', '#f9ab00'])
      this.floatingTexts.spawn(`×${this.sm.ctx.mult} 锁定`, cx, cy - L.height * 0.095, '#0b57d0', 21)
    }
    this.lastDrawnPhase = phase

    this.drawMaterialPlayfield()
    this.drawGeometricArtwork()
    this.drawPhysicsFieldEffects()
    this.drawClutchZoneHint()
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
    if (!this.sm.ctx.isDoubleRound && !rushActive) this.drawMachineSpecialStructures()
    this.drawSpawnPreview(isCharging)
    if (rolling || this.multLockFlash > 0) this.drawMultCard()
    this.drawFeederBalls()
    this.drawBall()
    this.drawCompanionBall()
    this.drawRushBalls()
    if (this.pulseWave.active) this.drawPulseWave()
    this.payoutHopper.draw(ctx)
    this.particles.draw(ctx)
    this.floatingTexts.draw(ctx)
    this.drawPayoutCounter()
    if (isCharging) this.drawPowerGauge()
    if (this.reachIntensity > 0.02) this.drawReachOverlay()

    ctx.restore()
  }

  /** FEVER RUSH 十连珠狂潮进行中的 M3 胶囊横幅 */
  private drawMachineHeaderBanner(): void {
    if (!this.world.isRushActive) return
    const ctx = this.ctx
    const L = this.layout
    const pulse = 0.86 + Math.sin(this.elapsed * 10) * 0.14
    ctx.save()
    ctx.fillStyle = `rgba(217, 48, 37, ${pulse})`
    ctx.beginPath()
    ctx.roundRect(L.width * 0.5 - 92, 56, 184, 24, 12)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '700 10.5px "Roboto", "Noto Sans SC", sans-serif'
    ctx.fillText('⚡ FEVER RUSH · 十连珠狂潮 ⚡', L.width * 0.5, 68)
    ctx.restore()
  }

  /** 顶部 M3 胶囊滑动奖励门（Bonus Gate） */
  private drawBonusGate(): void {
    const L = this.layout
    const accent = this.sm.machineDef.accentHex
    this.drawSingleGate(this.gateX, L.gateY, accent, '#ffffff')
    if (this.dualGateActive) {
      this.drawSingleGate(this.secondGateX, L.gateY + 26, '#e37400', '#ffffff')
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
    // 轨道虚线
    ctx.strokeStyle = 'rgba(68, 71, 70, 0.22)'
    ctx.lineWidth = 1.4
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    ctx.moveTo(outerL, y)
    ctx.lineTo(outerR, y)
    ctx.stroke()
    ctx.setLineDash([])

    // 门体半透明 M3 Tonal 光带
    ctx.fillStyle = flash > 0.1 ? colorHex : `${colorHex}2e`
    ctx.beginPath()
    ctx.roundRect(x - half, y - 4, gw, 8, 4)
    ctx.fill()

    // 左右圆润门柱
    ctx.fillStyle = colorHex
    ctx.beginPath()
    ctx.roundRect(x - half - 3, y - 6.5, 6, 13, 3)
    ctx.roundRect(x + half - 3, y - 6.5, 6, 13, 3)
    ctx.fill()

    // 顶部小型 M3 胶囊标签 +2×
    ctx.fillStyle = colorHex
    ctx.beginPath()
    ctx.roundRect(x - 14, y - 19, 28, 13, 6.5)
    ctx.fill()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '700 8.5px "Roboto Mono", "Noto Sans SC", monospace'
    ctx.fillStyle = textColor
    ctx.fillText(`+${CONFIG.bonusGate.multBonus}×`, x, y - 12.3)
    ctx.restore()
  }

  private drawBumperChargePips(): void {
    const ctx = this.ctx
    const L = this.layout
    const m = this.sm.machineDef
    const total = this.sm.bumperChargeTarget
    const filled = Math.min(total, this.sm.ctx.bumperCharge)
    const spacing = 14
    const startX = L.width * 0.5 - ((total - 1) * spacing) / 2
    const y = 47

    ctx.save()
    for (let i = 0; i < total; i++) {
      const x = startX + i * spacing
      const isLit = i < filled
      ctx.fillStyle = isLit ? m.accentHex : 'rgba(68, 71, 70, 0.16)'
      ctx.beginPath()
      ctx.arc(x, y, isLit ? 3.8 : 3.2, 0, Math.PI * 2)
      ctx.fill()
      if (isLit) {
        ctx.strokeStyle = `${m.accentHex}44`
        ctx.lineWidth = 3
        ctx.stroke()
      }
    }
    ctx.restore()
  }

  /** Material You 浅色盘面底板与拱门边界 */
  private drawMaterialPlayfield(): void {
    const ctx = this.ctx
    const L = this.layout
    const m = this.sm.machineDef

    const bg = ctx.createLinearGradient(0, 0, 0, L.height)
    if (this.sm.ctx.feverActive || this.world.isRushActive) {
      bg.addColorStop(0, '#fff7e6')
      bg.addColorStop(0.5, '#ffedd0')
      bg.addColorStop(1, '#ffe0b8')
    } else {
      bg.addColorStop(0, m.enamelStops[0])
      bg.addColorStop(0.52, m.enamelStops[1])
      bg.addColorStop(1, m.enamelStops[2])
    }
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, L.width, L.height)

    // FEVER 脉冲呼吸晕
    if (this.sm.ctx.feverActive || this.world.isRushActive) {
      const pulse = 0.14 + Math.sin(this.elapsed * 5) * 0.06
      const fg = ctx.createRadialGradient(L.width * 0.5, L.height * 0.2, 10, L.width * 0.5, L.height * 0.3, L.width * 0.75)
      fg.addColorStop(0, `rgba(249, 171, 0, ${pulse})`)
      fg.addColorStop(1, 'rgba(249, 171, 0, 0)')
      ctx.fillStyle = fg
      ctx.fillRect(0, 0, L.width, L.height)
    }

    // M3 外框圆拱线（SSR 锦鲤光环激活时呈柔和琥珀金边）
    ctx.save()
    ctx.strokeStyle = this.koiAuraActive ? 'rgba(227, 116, 0, 0.72)' : `${m.accentHex}28`
    ctx.lineWidth = this.koiAuraActive ? 2.4 : 1.5
    ctx.beginPath()
    ctx.roundRect(14, 14, L.width - 28, L.height - 24, [110, 110, 16, 16])
    ctx.stroke()

    ctx.strokeStyle = this.koiAuraActive ? 'rgba(249, 171, 0, 0.35)' : 'rgba(255, 255, 255, 0.85)'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.roundRect(19, 19, L.width - 38, L.height - 34, [104, 104, 12, 12])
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
    // Material 3 极简几何圆环水印
    ctx.strokeStyle = `${m.accentHex}12`
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(cx, cy, L.width * 0.32, 0, Math.PI * 2)
    ctx.stroke()

    ctx.strokeStyle = `${m.accentHex}1a`
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.arc(cx, cy, L.width * 0.19, 0, Math.PI * 2)
    ctx.stroke()

    // 出球方向微提示箭头
    ctx.strokeStyle = `${m.accentHex}55`
    ctx.lineWidth = 1.8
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

    ctx.fillStyle = 'rgba(31, 31, 31, 0.38)'
    ctx.textAlign = 'center'
    ctx.font = '700 9px "Roboto", sans-serif'
    ctx.fillText(m.stencil, cx, 34)
    ctx.restore()
  }

  /** NO.13 物理规则变异可视化提示：侧风磁暴流线箭头 / 低重力悬浮微粒 */
  private drawPhysicsFieldEffects(): void {
    const ctx = this.ctx
    const L = this.layout
    const windDir = this.sm.ctx.crosswindDir

    if (windDir !== 0 && !this.sm.ctx.isDoubleRound) {
      ctx.save()
      const bandTop = L.pegFieldTop + 14
      const bandH = L.pegFieldBottom - L.pegFieldTop - 28
      ctx.strokeStyle = 'rgba(103, 80, 164, 0.24)'
      ctx.lineWidth = 1.6
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      const drift = ((this.elapsed * 46) % 52) * windDir
      for (let row = 0; row < 4; row++) {
        const y = bandTop + (bandH * (row + 0.5)) / 4
        for (let col = 0; col < 4; col++) {
          const baseX = L.wallLeft + 44 + col * 74 + drift
          const x =
            L.wallLeft +
            28 +
            (((baseX - L.wallLeft - 28) % (L.wallRight - L.wallLeft - 56)) +
              (L.wallRight - L.wallLeft - 56)) %
              (L.wallRight - L.wallLeft - 56)
          ctx.beginPath()
          ctx.moveTo(x - 10 * windDir, y)
          ctx.lineTo(x + 8 * windDir, y)
          ctx.moveTo(x + 3 * windDir, y - 4)
          ctx.lineTo(x + 8 * windDir, y)
          ctx.lineTo(x + 3 * windDir, y + 4)
          ctx.stroke()
        }
      }
      ctx.restore()
    }

    if (this.sm.hasModifier('low_gravity') && !this.sm.ctx.isDoubleRound) {
      ctx.save()
      ctx.fillStyle = 'rgba(103, 80, 164, 0.2)'
      for (let i = 0; i < 10; i++) {
        const px = L.wallLeft + 26 + ((i * 73 + 19) % Math.max(40, L.wallRight - L.wallLeft - 52))
        const span = L.pegFieldBottom - L.pegFieldTop
        const py =
          L.pegFieldBottom - (((this.elapsed * (16 + (i % 3) * 7) + i * 41) % span) + span) % span
        ctx.beginPath()
        ctx.arc(px, py, 2 + (i % 2), 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }
  }

  /** NO.24 脉冲微操机：底部压哨救球黄金反应带（落道前 74px 内触发 +2×） */
  private drawClutchZoneHint(): void {
    const m = this.sm.machineDef
    if (m.signatureFeature !== 'active_pulse' || this.sm.ctx.isDoubleRound || this.world.isRushActive) {
      return
    }
    const ctx = this.ctx
    const L = this.layout
    const phase = this.sm.phase
    const pulseReady = phase === 'PHYSICS' && !this.sm.ctx.activePulseUsed
    const topY = L.lanes.top - CONFIG.activePulse.clutchZoneHeight
    const h = CONFIG.activePulse.clutchZoneHeight
    const left = L.wallLeft + 4
    const width = L.wallRight - L.wallLeft - 8
    const pulse = pulseReady ? 0.65 + 0.35 * Math.sin(this.elapsed * 9) : 0.28

    ctx.save()
    const bandG = ctx.createLinearGradient(0, topY, 0, L.lanes.top)
    bandG.addColorStop(0, `rgba(169, 0, 87, ${pulseReady ? 0.04 : 0.02})`)
    bandG.addColorStop(1, `rgba(169, 0, 87, ${pulseReady ? 0.16 * pulse : 0.07})`)
    ctx.fillStyle = bandG
    ctx.beginPath()
    ctx.roundRect(left, topY, width, h, [10, 10, 0, 0])
    ctx.fill()

    // 顶部虚线警戒线
    ctx.strokeStyle = `rgba(169, 0, 87, ${pulseReady ? 0.68 : 0.28})`
    ctx.lineWidth = pulseReady ? 1.6 : 1.1
    ctx.setLineDash([5, 4])
    ctx.beginPath()
    ctx.moveTo(left + 4, topY)
    ctx.lineTo(left + width - 4, topY)
    ctx.stroke()
    ctx.setLineDash([])

    // 压哨区胶囊标签
    const tagW = 114
    const tagX = L.width * 0.5 - tagW * 0.5
    const tagY = topY - 8
    ctx.fillStyle = pulseReady ? '#a90057' : 'rgba(169, 0, 87, 0.14)'
    ctx.beginPath()
    ctx.roundRect(tagX, tagY, tagW, 16, 8)
    ctx.fill()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '700 8.5px "Roboto", "Noto Sans SC", sans-serif'
    ctx.fillStyle = pulseReady ? '#ffffff' : 'rgba(169, 0, 87, 0.78)'
    ctx.fillText(
      pulseReady
        ? `⚡ 压哨救球区 +${CONFIG.activePulse.clutchMultBonus}×`
        : this.sm.ctx.activePulseUsed
          ? '⚡ 脉冲已释放'
          : `⚡ 飞行中可上挑 1 次`,
      L.width * 0.5,
      tagY + 8.3
    )
    ctx.restore()
  }

  /** 分发渲染各新机台专属机关（NO.18 Boss 晶核 / NO.21 量子传送门） */
  private drawMachineSpecialStructures(): void {
    const feat = this.sm.machineDef.signatureFeature
    if (feat === 'core_breaker') {
      this.drawBossCore()
    } else if (feat === 'quantum_portal') {
      this.drawQuantumPortals()
    }
  }

  /** NO.18 破核打砖块机：悬浮 M3 Boss 能量晶核 + 360° 血条圆环 */
  private drawBossCore(): void {
    const ctx = this.ctx
    const { x, y, r } = this.layout.corePos
    const { level, hp, maxHp } = this.coreState
    const flash = this.world.coreFlash
    const hpRatio = Math.max(0, Math.min(1, maxHp > 0 ? hp / maxHp : 1))
    const breathe = 0.5 + 0.5 * Math.sin(this.elapsed * 3.8)
    const scale = 1 + flash * 0.14

    const palette =
      level >= 3
        ? { main: '#7c3aed', glow: '#ec4899', light: '#f5f3ff', ring: '#c084fc' }
        : level === 2
          ? { main: '#c5221f', glow: '#f97316', light: '#fff7ed', ring: '#fb923c' }
          : { main: '#b25e09', glow: '#f9ab00', light: '#fffbeb', ring: '#fbbf24' }

    ctx.save()
    ctx.translate(x, y)
    ctx.scale(scale, scale)

    // 1. 柔和能量外光晕
    const auraR = r + 15 + breathe * 4 + flash * 10
    const aura = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, auraR)
    aura.addColorStop(0, `${palette.glow}${flash > 0.1 ? '66' : '38'}`)
    aura.addColorStop(1, `${palette.glow}00`)
    ctx.fillStyle = aura
    ctx.beginPath()
    ctx.arc(0, 0, auraR, 0, Math.PI * 2)
    ctx.fill()

    // 2. 缓慢旋转的六边形护盾外框
    ctx.save()
    ctx.rotate(this.elapsed * (level >= 3 ? 0.85 : 0.45))
    ctx.strokeStyle = `${palette.main}55`
    ctx.lineWidth = 1.6
    ctx.beginPath()
    const hexR = r + 6.5
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i
      const hx = Math.cos(a) * hexR
      const hy = Math.sin(a) * hexR
      if (i === 0) ctx.moveTo(hx, hy)
      else ctx.lineTo(hx, hy)
    }
    ctx.closePath()
    ctx.stroke()
    ctx.restore()

    // 3. M3 Elevation 投影
    ctx.fillStyle = 'rgba(15, 23, 42, 0.2)'
    ctx.beginPath()
    ctx.arc(1.2, 3, r, 0, Math.PI * 2)
    ctx.fill()

    // 4. 晶核主体渐变圆盘
    const bodyG = ctx.createRadialGradient(-r * 0.3, -r * 0.35, 2, 0, 0, r)
    bodyG.addColorStop(0, '#ffffff')
    bodyG.addColorStop(0.42, flash > 0.15 ? '#ffffff' : palette.light)
    bodyG.addColorStop(1, palette.glow)
    ctx.fillStyle = bodyG
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fill()

    // 5. 360° 血量圆环底轨与实时进度弧
    const ringR = r - 2.5
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)'
    ctx.lineWidth = 3.8
    ctx.beginPath()
    ctx.arc(0, 0, ringR, 0, Math.PI * 2)
    ctx.stroke()

    ctx.strokeStyle = palette.main
    ctx.lineWidth = 3.8
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.arc(0, 0, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpRatio)
    ctx.stroke()

    // 6. 核心文字（Lv + 剩余 HP）
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = palette.main
    ctx.font = '800 8px "Roboto Mono", monospace'
    ctx.fillText(level >= 3 ? 'BOSS' : `LV.${level}`, 0, -5.5)

    ctx.fillStyle = '#1f1f1f'
    ctx.font = '800 10.5px "Roboto Mono", monospace'
    ctx.fillText(`${hp}/${maxHp}`, 0, 5.5)

    // 7. 撞击波纹
    if (flash > 0.05) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(1, flash)})`
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.arc(0, 0, r + (1 - flash) * 18, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }

  /** NO.21 量子传送门机：底部左右蓝门入口 + 顶部中央橙门出口 + 能量虚线弧 */
  private drawQuantumPortals(): void {
    const ctx = this.ctx
    const { entryLeft, entryRight, exitTop } = this.layout.portals
    const entryR = CONFIG.quantumPortal.triggerRadius + 2
    const exitR = 14.5
    const flash = this.world.portalFlash

    // 1. 蓝门 → 橙门能量虚线引导弧
    ctx.save()
    ctx.strokeStyle = `rgba(0, 99, 155, ${0.18 + flash * 0.32})`
    ctx.lineWidth = 1.5
    ctx.setLineDash([5, 5])
    ctx.lineDashOffset = -this.elapsed * 28
    for (const entry of [entryLeft, entryRight]) {
      const ctrlX = entry.x < exitTop.x ? entry.x - 26 : entry.x + 26
      const ctrlY = (entry.y + exitTop.y) * 0.5
      ctx.beginPath()
      ctx.moveTo(entry.x, entry.y)
      ctx.quadraticCurveTo(ctrlX, ctrlY, exitTop.x, exitTop.y)
      ctx.stroke()
    }
    ctx.setLineDash([])
    ctx.restore()

    // 2. 绘制单个旋涡传送门辅助函数
    const drawVortex = (
      px: number,
      py: number,
      r: number,
      primary: string,
      glow: string,
      label: string,
      spinDir: number
    ) => {
      ctx.save()
      ctx.translate(px, py)

      const haloR = r + 9 + flash * 8
      const halo = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, haloR)
      halo.addColorStop(0, `${glow}48`)
      halo.addColorStop(1, `${glow}00`)
      ctx.fillStyle = halo
      ctx.beginPath()
      ctx.arc(0, 0, haloR, 0, Math.PI * 2)
      ctx.fill()

      // 旋涡内芯
      const core = ctx.createRadialGradient(0, 0, 1, 0, 0, r)
      core.addColorStop(0, '#ffffff')
      core.addColorStop(0.55, `${glow}aa`)
      core.addColorStop(1, primary)
      ctx.fillStyle = core
      ctx.beginPath()
      ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2)
      ctx.fill()

      // 旋转虚线外环
      ctx.save()
      ctx.rotate(this.elapsed * 2.2 * spinDir)
      ctx.strokeStyle = primary
      ctx.lineWidth = 2.4
      ctx.setLineDash([6, 4])
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, Math.PI * 2)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.restore()

      // 内部白色细环
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2)
      ctx.stroke()

      // 标签胶囊
      ctx.fillStyle = primary
      ctx.beginPath()
      ctx.roundRect(-14, r + 3, 28, 12, 6)
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '700 7.5px "Roboto Mono", monospace'
      ctx.fillText(label, 0, r + 9.2)

      ctx.restore()
    }

    drawVortex(entryLeft.x, entryLeft.y, entryR, '#00639b', '#38bdf8', 'IN', 1)
    drawVortex(entryRight.x, entryRight.y, entryR, '#00639b', '#38bdf8', 'IN', -1)
    drawVortex(exitTop.x, exitTop.y, exitR, '#d97706', '#fb923c', 'OUT', 1.4)
  }

  /** NO.24 脉冲微操机：电磁上挑触发时的多层冲击波动画 */
  private drawPulseWave(): void {
    const ctx = this.ctx
    const { x, y, t, isClutch } = this.pulseWave
    const alpha = Math.max(0, 1 - t)
    const r1 = 14 + t * (isClutch ? 76 : 56)
    const r2 = 8 + t * (isClutch ? 46 : 34)

    ctx.save()
    ctx.strokeStyle = isClutch
      ? `rgba(169, 0, 87, ${alpha * 0.92})`
      : `rgba(219, 39, 119, ${alpha * 0.85})`
    ctx.lineWidth = 3.2 * alpha + 0.8
    ctx.beginPath()
    ctx.arc(x, y, r1, 0, Math.PI * 2)
    ctx.stroke()

    ctx.strokeStyle = isClutch
      ? `rgba(249, 171, 0, ${alpha * 0.95})`
      : `rgba(255, 255, 255, ${alpha * 0.9})`
    ctx.lineWidth = 2.2 * alpha + 0.5
    ctx.beginPath()
    ctx.arc(x, y, r2, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  /** 待发母球预览 + 长按蓄力时的 M3 圆环能量动画（含蓄力甜蜜点黄金弧段） */
  private drawSpawnPreview(isCharging: boolean): void {
    const phase = this.sm.phase
    if (phase !== 'FIRE' && phase !== 'BET_WINDOW') return
    const ctx = this.ctx
    const { x, y } = this.layout.spawn
    const m = this.sm.machineDef
    const p = isCharging ? Math.max(0.05, Math.min(1, this.chargePower)) : 0
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 5.5)
    const sweet = this.sm.ctx.sweetSpotRange

    ctx.save()

    if (isCharging) {
      const inSweet = sweet ? p >= sweet[0] && p <= sweet[1] : false
      const ringColor = inSweet
        ? '#f9ab00'
        : p >= 0.8
          ? '#d93025'
          : p >= 0.45
            ? '#e37400'
            : '#0b57d0'
      const outerR = 16 + p * 8
      ctx.fillStyle = `${ringColor}22`
      ctx.beginPath()
      ctx.arc(x, y, outerR, 0, Math.PI * 2)
      ctx.fill()

      // 背景轨道圆
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)'
      ctx.lineWidth = 3.2
      ctx.beginPath()
      ctx.arc(x, y, 15, 0, Math.PI * 2)
      ctx.stroke()

      // 甜蜜点黄金弧段提示
      if (sweet) {
        ctx.strokeStyle = 'rgba(249, 171, 0, 0.85)'
        ctx.lineWidth = 4.6
        ctx.lineCap = 'butt'
        ctx.beginPath()
        ctx.arc(x, y, 15, -Math.PI / 2 + Math.PI * 2 * sweet[0], -Math.PI / 2 + Math.PI * 2 * sweet[1])
        ctx.stroke()
      }

      // 实时进度圆弧
      ctx.strokeStyle = ringColor
      ctx.lineWidth = 3.2
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.arc(x, y, 15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p)
      ctx.stroke()
    } else {
      const g = ctx.createRadialGradient(x, y, 2, x, y, 15 + pulse * 4)
      g.addColorStop(0, `${m.accentHex}38`)
      g.addColorStop(1, `${m.accentHex}00`)
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x, y, 15 + pulse * 4, 0, Math.PI * 2)
      ctx.fill()
    }

    // 蓄力微压缩球体弹性形变
    const compress = isCharging ? 1 - p * 0.14 : 1
    const stretch = isCharging ? 1 + p * 0.12 : 1
    const r = this.layout.ballRadius * 0.96

    ctx.translate(x, y)
    ctx.scale(stretch, compress)

    // 轻量投影
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)'
    ctx.beginPath()
    ctx.arc(1.5, 2.5, r, 0, Math.PI * 2)
    ctx.fill()

    const ballG = ctx.createRadialGradient(-3, -3, 1, 0, 0, r)
    if (this.sm.ctx.isGoldenBall) {
      ballG.addColorStop(0, '#fffef4')
      ballG.addColorStop(0.4, '#f9ab00')
      ballG.addColorStop(1, '#b45309')
    } else {
      ballG.addColorStop(0, '#ffffff')
      ballG.addColorStop(0.38, this.ballSkin.color)
      ballG.addColorStop(1, this.ballSkin.glow)
    }
    ctx.fillStyle = ballG
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fill()

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
  }

  /** 底部 12 轨 Material 3 卡片式收球槽 + 发光目标灯 */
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
      const pulse = isLit ? 0.07 * Math.sin(this.elapsed * 6 + i * 0.7) : 0
      const alpha = Math.min(0.9, (isLit ? 0.26 + pulse : 0) + boost * 0.4)
      const sg = ctx.createLinearGradient(0, L.lanes.top, 0, baseY)
      sg.addColorStop(0, `rgba(217, 48, 37, ${alpha * 0.35})`)
      sg.addColorStop(0.55, `rgba(217, 48, 37, ${alpha * 0.72})`)
      sg.addColorStop(1, `rgba(234, 67, 53, ${Math.min(0.95, alpha * 1.05)})`)
      ctx.fillStyle = sg
      ctx.beginPath()
      ctx.roundRect(laneLeft + 1.5, L.lanes.top + 1, slotW, baseY - L.lanes.top - 1, [6, 6, 3, 3])
      ctx.fill()
    } else if (isCollectorSlot) {
      const sg = ctx.createLinearGradient(0, L.lanes.top, 0, baseY)
      sg.addColorStop(0, 'rgba(0, 106, 96, 0.08)')
      sg.addColorStop(1, 'rgba(0, 106, 96, 0.28)')
      ctx.fillStyle = sg
      ctx.beginPath()
      ctx.roundRect(laneLeft + 1.5, L.lanes.top + 1, slotW, baseY - L.lanes.top - 1, [6, 6, 3, 3])
      ctx.fill()
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.62)'
      ctx.beginPath()
      ctx.roundRect(laneLeft + 1.5, L.lanes.top + 2, slotW, baseY - L.lanes.top - 2, [5, 5, 2, 2])
      ctx.fill()
    }

    // 轨道编号
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '700 8.5px "Roboto Mono", "Noto Sans SC", monospace'
    ctx.fillStyle = isLit
      ? '#b3261e'
      : isCollectorSlot
        ? '#006a60'
        : 'rgba(68, 71, 70, 0.65)'
    ctx.fillText(isCollectorSlot && !isLit ? '卡' : String(i + 1), x, L.lanes.top + 12)
    ctx.restore()

    // 发光光晕
    if (isLit || boost > 0) {
      const glowR = 12 + (isLit ? 5 : 0) + boost * 12
      const alpha = Math.min(0.9, 0.35 + boost * 0.45)
      const g = ctx.createRadialGradient(x, lampY, 0, x, lampY, glowR)
      g.addColorStop(0, `rgba(255, 255, 255, ${alpha})`)
      g.addColorStop(0.45, `rgba(217, 48, 37, ${alpha * 0.75})`)
      g.addColorStop(1, 'rgba(217, 48, 37, 0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x, lampY, glowR, 0, Math.PI * 2)
      ctx.fill()
    }

    // M3 指示灯珠
    ctx.strokeStyle = isLit
      ? '#ffffff'
      : isCollectorSlot
        ? 'rgba(0, 106, 96, 0.55)'
        : 'rgba(116, 119, 117, 0.35)'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(x, lampY, 5.6, 0, Math.PI * 2)
    ctx.stroke()

    ctx.fillStyle = isLit ? '#d93025' : isCollectorSlot ? '#006a60' : '#dde3ee'
    ctx.beginPath()
    ctx.arc(x, lampY, 4.4, 0, Math.PI * 2)
    ctx.fill()

    if (isLit || isCollectorSlot) {
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(x - 1.2, lampY - 1.2, 1.8, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  /** 与物理碰撞逐像素一致的 M3 胶囊漏斗导板 + 底部 12 轨分道壁 */
  private drawFunnelAndDividers(): void {
    const ctx = this.ctx
    const L = this.layout
    const m = this.sm.machineDef
    const baseY = L.height * 0.968
    const outerL = L.lanes.left + L.lanes.width
    const outerR = L.lanes.left + L.lanes.width * (L.lanes.count - 1)
    const rampStartY = L.spawn.y + 12

    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    // 1. 顶部左右倾斜漏斗导板（机台主题强调色）
    ctx.strokeStyle = m.accentHex
    ctx.lineWidth = 3.4
    ctx.beginPath()
    ctx.moveTo(L.wallLeft, rampStartY)
    ctx.lineTo(outerL, L.outerDividerTop)
    ctx.lineTo(outerL, L.outerDividerBottom)
    ctx.moveTo(L.wallRight, rampStartY)
    ctx.lineTo(outerR, L.outerDividerTop)
    ctx.lineTo(outerR, L.outerDividerBottom)
    ctx.stroke()

    // 漏斗端头白色圆点装饰
    for (const [rx, ry] of [
      [outerL, L.outerDividerTop],
      [outerL, L.outerDividerBottom],
      [outerR, L.outerDividerTop],
      [outerR, L.outerDividerBottom]
    ]) {
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(rx, ry, 3.2, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = m.accentHex
      ctx.lineWidth = 1.5
      ctx.stroke()
    }

    // 2. 底部 12 轨分道壁
    ctx.strokeStyle = '#9aa0a6'
    ctx.lineWidth = 2.2
    ctx.beginPath()
    for (let i = 1; i < L.lanes.count; i++) {
      const x = L.lanes.left + L.lanes.width * i
      ctx.moveTo(x, L.lanes.top)
      ctx.lineTo(x, baseY)
    }
    ctx.moveTo(L.wallLeft, baseY)
    ctx.lineTo(L.wallRight, baseY)
    ctx.stroke()

    // 分道壁顶部 M3 白色圆帽
    for (let i = 1; i < L.lanes.count; i++) {
      const x = L.lanes.left + L.lanes.width * i
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(x, L.lanes.top, 2.8, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#747775'
      ctx.lineWidth = 1
      ctx.stroke()
    }
    ctx.restore()
  }

  /** 右侧供珠轨道 */
  private drawShooterRail(): void {
    const ctx = this.ctx
    const L = this.layout
    const m = this.sm.machineDef
    ctx.save()
    ctx.strokeStyle = `${m.accentHex}1c`
    ctx.lineWidth = 5.5
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(L.width - 11, L.height * 0.968)
    ctx.lineTo(L.width - 11, L.spawn.y + 24)
    ctx.quadraticCurveTo(L.width - 11, L.spawn.y - 10, L.spawn.x - 14, L.spawn.y - 10)
    ctx.stroke()

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)'
    ctx.lineWidth = 1.4
    ctx.stroke()
    ctx.restore()
  }

  /** M3 精钢钉阵 + Material FAB 风格弹跳钉（Pop Bumper） */
  private drawPegsAndBumpers(): void {
    const ctx = this.ctx
    const L = this.layout
    const m = this.sm.machineDef
    const pegs = L.pegs
    const flash = this.world.pegFlash

    const clearCorePegs = m.signatureFeature === 'core_breaker' && !this.sm.ctx.isDoubleRound && !this.world.isRushActive

    for (let i = 0; i < L.pegCount; i++) {
      const x = pegs[i * 3]
      const y = pegs[i * 3 + 1]
      const r = pegs[i * 3 + 2]
      if (clearCorePegs && isPegClearedByCore(L, x, y)) continue
      const f = flash[i]
      const isBumper = L.bumperIndices.indexOf(i) >= 0

      if (isBumper) {
        const br = 8.4 + f * 1.6

        // M3 Ripple 碰撞冲击波环
        if (f > 0.1) {
          ctx.strokeStyle = `rgba(217, 48, 37, ${Math.min(0.9, f * 0.85)})`
          ctx.lineWidth = 2.2
          ctx.beginPath()
          ctx.arc(x, y, br + (1.6 - f) * 14, 0, Math.PI * 2)
          ctx.stroke()
        }

        // 柔和彩色光晕
        const bg = ctx.createRadialGradient(x, y, 2, x, y, br + 10 + f * 10)
        bg.addColorStop(0, `rgba(249, 171, 0, ${0.32 + f * 0.35})`)
        bg.addColorStop(1, 'rgba(249, 171, 0, 0)')
        ctx.fillStyle = bg
        ctx.beginPath()
        ctx.arc(x, y, br + 10 + f * 10, 0, Math.PI * 2)
        ctx.fill()

        // M3 Elevation 投影
        ctx.fillStyle = 'rgba(15, 23, 42, 0.18)'
        ctx.beginPath()
        ctx.arc(x + 1, y + 2.2, br, 0, Math.PI * 2)
        ctx.fill()

        // 外圈主色环
        ctx.fillStyle = '#d93025'
        ctx.beginPath()
        ctx.arc(x, y, br, 0, Math.PI * 2)
        ctx.fill()

        // 纯白中环
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(x, y, br * 0.68, 0, Math.PI * 2)
        ctx.fill()

        // 琥珀内芯
        ctx.fillStyle = '#f9ab00'
        ctx.beginPath()
        ctx.arc(x, y, br * 0.42, 0, Math.PI * 2)
        ctx.fill()
      } else {
        const isBounty = this.sm.ctx.bountyPegIndices.includes(i)
        const isBountyHit = isBounty && this.sm.ctx.bountyPegHits.includes(i)

        // 轻量 M3 表面投影
        ctx.fillStyle = 'rgba(15, 23, 42, 0.16)'
        ctx.beginPath()
        ctx.arc(x + 0.8, y + 1.6, r + 0.4, 0, Math.PI * 2)
        ctx.fill()

        if (isBounty) {
          const pulse = 0.65 + Math.sin(this.elapsed * 8 + i) * 0.35
          const ringColor = isBountyHit ? '#006a60' : '#0284c7'
          ctx.strokeStyle = isBountyHit ? 'rgba(0, 106, 96, 0.45)' : `rgba(2, 132, 199, ${0.55 * pulse})`
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.arc(x, y, r + 3.2 + (isBountyHit ? 0 : pulse * 2.4), 0, Math.PI * 2)
          ctx.stroke()

          ctx.fillStyle = ringColor
          ctx.beginPath()
          ctx.arc(x, y, r + 0.9, 0, Math.PI * 2)
          ctx.fill()

          ctx.fillStyle = '#ffffff'
          ctx.beginPath()
          ctx.arc(x - 0.8, y - 0.8, r * 0.42, 0, Math.PI * 2)
          ctx.fill()
        } else if (f > 0.05) {
          // Material Ripple 碰撞水波纹
          ctx.strokeStyle = `${m.accentHex}${Math.round(Math.min(1, f) * 200)
            .toString(16)
            .padStart(2, '0')}`
          ctx.lineWidth = 1.8
          ctx.beginPath()
          ctx.arc(x, y, r + 2.2 + (1 - f) * 6.5, 0, Math.PI * 2)
          ctx.stroke()

          ctx.fillStyle = m.accentHex
          ctx.beginPath()
          ctx.arc(x, y, r + f * 1.1, 0, Math.PI * 2)
          ctx.fill()
        } else {
          // 外圈浅色垫环
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)'
          ctx.beginPath()
          ctx.arc(x, y, r + 1.1, 0, Math.PI * 2)
          ctx.fill()

          // 精钢蓝灰车削圆钉
          const pg = ctx.createRadialGradient(x - 1.1, y - 1.1, 0.4, x, y, r)
          pg.addColorStop(0, '#f8fafc')
          pg.addColorStop(0.5, '#7c8ea6')
          pg.addColorStop(1, '#334155')
          ctx.fillStyle = pg
          ctx.beginPath()
          ctx.arc(x, y, r, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }
  }

  /** Material 3 Elevated Hero 倍数卡片 */
  private drawMultCard(): void {
    const ctx = this.ctx
    const L = this.layout
    const cx = L.width / 2
    const cy = L.height * 0.46
    const pw = L.width * 0.62
    const ph = L.height * 0.165
    const now = Date.now()
    const rolling = this.sm.phase === 'ROLL_MULT'

    const x0 = cx - pw / 2
    const y0 = cy - ph / 2

    ctx.save()
    ctx.shadowColor = 'rgba(15, 23, 42, 0.18)'
    ctx.shadowBlur = 22
    ctx.shadowOffsetY = 8

    ctx.beginPath()
    ctx.roundRect(x0, y0, pw, ph, 22)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0

    ctx.strokeStyle = rolling ? '#0b57d0' : '#d93025'
    ctx.lineWidth = 2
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
      offsetY = (((t * 16) % 1) - 0.5) * 6
    } else {
      value = this.sm.ctx.mult
      const p = Math.max(0, Math.min(1, 1 - this.multLockFlash / 0.48))
      const c1 = 1.70158
      const c3 = c1 + 1
      const e = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2)
      scale = 1.38 - 0.38 * e
    }

    ctx.translate(cx, cy - 6 + offsetY)
    ctx.scale(scale, scale)
    ctx.font = `700 ${Math.round(ph * 0.54)}px "Roboto Mono", "Roboto", monospace`
    ctx.fillStyle = rolling ? '#0b57d0' : '#d93025'
    ctx.fillText(`${value}×`, 0, 0)

    ctx.scale(1 / scale, 1 / scale)
    ctx.font = `600 ${Math.round(ph * 0.145)}px "Roboto", "Noto Sans SC", sans-serif`
    ctx.fillStyle = '#444746'
    ctx.fillText(rolling ? '倍率抽取中…' : '目标轨道已亮灯 · 长按发射', 0, ph * 0.35)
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
    ctx.lineJoin = 'round'
    ctx.font = `800 ${Math.round(L.height * 0.064)}px "Roboto Mono", "Noto Sans SC", sans-serif`
    ctx.lineWidth = 6
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)'
    ctx.strokeText(`+${this.payoutShown} 珠`, L.width / 2, L.height * 0.15)
    ctx.fillStyle = '#d93025'
    ctx.fillText(`+${this.payoutShown} 珠`, L.width / 2, L.height * 0.15)
    ctx.restore()
  }

  private drawFeederBalls(): void {
    const ctx = this.ctx
    const pos = { x: 0, y: 0 }
    const ghost = { x: 0, y: 0 }
    const r = 9.2
    for (let i = 0; i < this.feederPool.length; i++) {
      const fb = this.feederPool[i]
      if (!fb.active || fb.delay > 0) continue
      const t = Math.min(1, fb.t)
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
      this.feederAt(eased, pos)

      for (let g = 0; g < 2; g++) {
        const gt = Math.max(0, eased - 0.05 * (g + 1))
        this.feederAt(gt, ghost)
        ctx.fillStyle = `rgba(11, 87, 208, ${0.22 - g * 0.08})`
        ctx.beginPath()
        ctx.arc(ghost.x, ghost.y, r - g, 0, Math.PI * 2)
        ctx.fill()
      }

      const g2 = ctx.createRadialGradient(pos.x - 2.6, pos.y - 2.6, 1, pos.x, pos.y, r)
      g2.addColorStop(0, '#ffffff')
      g2.addColorStop(0.45, '#64748b')
      g2.addColorStop(1, '#1e293b')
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
    g.addColorStop(0, 'rgba(217, 48, 37, 0)')
    g.addColorStop(0.45, `rgba(249, 171, 0, ${0.22 * intensity})`)
    g.addColorStop(1, `rgba(217, 48, 37, ${0.42 * intensity})`)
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
      ctx.ellipse(px, py, L.lanes.width * 0.34, 4.5, 0, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(15, 23, 42, 0.28)'
      ctx.fill()
    }

    const isGolden = this.sm.ctx.isGoldenBall
    const n = Math.min(w.trailLen, w.trailX.length)
    for (let i = 1; i <= n; i++) {
      const idx = (w.trailLen - i + w.trailX.length * 2) % w.trailX.length
      const alpha = (isGolden ? 0.36 : 0.22) * (1 - i / n)
      if (alpha <= 0.02) continue
      ctx.fillStyle = isGolden
        ? `rgba(249, 171, 0, ${alpha})`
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
        aura.addColorStop(0, 'rgba(249, 171, 0, 0.5)')
        aura.addColorStop(1, 'rgba(249, 171, 0, 0)')
        ctx.fillStyle = aura
        ctx.beginPath()
        ctx.arc(w.bx, w.by, r * 2.2, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillStyle = 'rgba(15, 23, 42, 0.22)'
      ctx.beginPath()
      ctx.arc(w.bx + 1.8, w.by + 2.8, r * 0.96, 0, Math.PI * 2)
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
      g.addColorStop(0.35, '#ffca28')
      g.addColorStop(0.8, '#e37400')
      g.addColorStop(1, '#8f4e00')
    } else {
      g.addColorStop(0, '#ffffff')
      g.addColorStop(0.36, this.ballSkin.color)
      g.addColorStop(1, this.ballSkin.glow)
    }
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fill()

    ctx.strokeStyle = isGolden ? 'rgba(143, 78, 0, 0.55)' : 'rgba(15, 23, 42, 0.25)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
  }

  /** 双球弹射器副球渲染（暖金高对比度） */
  private drawCompanionBall(): void {
    const c = this.world.companion
    if (!c || c.state === 'idle' || c.delay > 0) return
    this.drawExtraSteelBall(c, '#f9ab00', '#b45309', 'rgba(249, 171, 0,')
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
        isWarm ? '#f9ab00' : '#00897b',
        isWarm ? '#b3261e' : '#004d40',
        isWarm ? 'rgba(217, 48, 37,' : 'rgba(0, 106, 96,'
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
      ctx.ellipse(px, py, L.lanes.width * 0.34, 4.5, 0, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(15, 23, 42, 0.28)'
      ctx.fill()
    }

    const n = Math.min(c.trailLen, c.trailX.length)
    for (let i = 1; i <= n; i++) {
      const idx = (c.trailLen - i + c.trailX.length * 2) % c.trailX.length
      const alpha = 0.25 * (1 - i / n)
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
      ctx.fillStyle = 'rgba(15, 23, 42, 0.2)'
      ctx.beginPath()
      ctx.arc(c.bx + 1.8, c.by + 2.8, r * 0.96, 0, Math.PI * 2)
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

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
  }

  /** 听牌慢动作（Reach Time）聚焦聚光灯与 M3 胶囊徽章 */
  private drawReachOverlay(): void {
    const ctx = this.ctx
    const L = this.layout
    const k = Math.max(0, Math.min(1, this.reachIntensity))

    ctx.save()
    const vig = ctx.createRadialGradient(
      this.reachTargetX,
      L.lanes.top + 10,
      36,
      this.reachTargetX,
      L.lanes.top + 10,
      L.height * 0.75
    )
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)')
    vig.addColorStop(1, `rgba(11, 27, 52, ${0.26 * k})`)
    ctx.fillStyle = vig
    ctx.fillRect(0, 0, L.width, L.height)

    const cone = ctx.createLinearGradient(0, L.lanes.top - 120, 0, L.lanes.landY + 12)
    cone.addColorStop(0, 'rgba(217, 48, 37, 0)')
    cone.addColorStop(0.6, `rgba(249, 171, 0, ${0.14 * k})`)
    cone.addColorStop(1, `rgba(217, 48, 37, ${0.24 * k})`)
    ctx.fillStyle = cone
    ctx.beginPath()
    ctx.moveTo(this.reachTargetX - 10, L.lanes.top - 120)
    ctx.lineTo(this.reachTargetX + 10, L.lanes.top - 120)
    ctx.lineTo(this.reachTargetX + L.lanes.width * 1.1, L.lanes.landY + 12)
    ctx.lineTo(this.reachTargetX - L.lanes.width * 1.1, L.lanes.landY + 12)
    ctx.closePath()
    ctx.fill()

    ctx.globalAlpha = k
    ctx.fillStyle = '#d93025'
    ctx.beginPath()
    ctx.roundRect(L.width * 0.5 - 58, 60, 116, 22, 11)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '700 10px "Roboto Mono", "Noto Sans SC", sans-serif'
    ctx.fillText('⚡ REACH · 听牌', L.width * 0.5, 71)
    ctx.restore()
  }

  /** 长按蓄力时在盘面右侧轨旁同步浮现的 M3 胶囊力度指示条 */
  private drawPowerGauge(): void {
    const ctx = this.ctx
    const L = this.layout
    const x = L.width - 28
    const h = Math.round(L.height * 0.24)
    const y = Math.round(L.height * 0.25)

    ctx.save()
    ctx.shadowColor = 'rgba(15, 23, 42, 0.16)'
    ctx.shadowBlur = 8
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)'
    ctx.beginPath()
    ctx.roundRect(x - 2, y - 2, 12, h + 4, 6)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.strokeStyle = 'rgba(196, 199, 197, 0.9)'
    ctx.lineWidth = 1
    ctx.stroke()

    const p = Math.max(0, Math.min(1, this.chargePower))
    const grad = ctx.createLinearGradient(x, y + h, x, y)
    grad.addColorStop(0, '#0b57d0')
    grad.addColorStop(0.55, '#f9ab00')
    grad.addColorStop(1, '#d93025')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.roundRect(x, y + h * (1 - p), 8, Math.max(4, h * p), 4)
    ctx.fill()

    const sweet = this.sm.ctx.sweetSpotRange
    if (sweet) {
      const sy = y + h * (1 - sweet[1])
      const sh = h * (sweet[1] - sweet[0])
      ctx.strokeStyle = '#e37400'
      ctx.lineWidth = 1.6
      ctx.fillStyle = 'rgba(255, 223, 158, 0.55)'
      ctx.beginPath()
      ctx.roundRect(x - 3, sy, 14, sh, 3)
      ctx.fill()
      ctx.stroke()
    }
    ctx.restore()
  }
}
