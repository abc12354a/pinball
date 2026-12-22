import { CONFIG } from '../../config/config'
import type { BoardLayout } from './board'
import type { PlinkoWorld } from '../physics/world'
import { SINK_DEPTH } from '../physics/world'
import type { StateMachine } from '../core/stateMachine'
import type { Phase } from '../core/types'
import { ParticlePool, ScreenShake, FloatingTextPool, PayoutHopper } from './effects'

/**
 * Canvas 2D 渲染器 · 昭和摩登黄铜漆面机台（Shōwa-Modern Brass & Emerald Lacquer）。
 *
 * 视觉层级：
 * 1. 深翠黑漆木盘面 + 顶灯漫射 + 几何黄铜镶线（无网格、无紫黑霓虹套路）
 * 2. 底部 12 轨黄铜隔板、白炽红宝石目标灯、轨道编号蚀刻与中奖光束
 * 3. 车削黄铜钉（带盘面投影）+ 皇家鎏金蘑菇弹跳钉
 * 4. 机械翻页倍数鼓（Split-Flap Drum）与镀铬钢珠实体光影
 */

export class Renderer {
  readonly particles = new ParticlePool()
  readonly shake = new ScreenShake()
  readonly floatingTexts = new FloatingTextPool()
  readonly payoutHopper = new PayoutHopper()

  private winFlash = 0
  private winLane = -1
  private multLockFlash = 0
  private lastDrawnPhase: Phase | '' = ''
  private payoutTotal = 0
  private payoutShown = 0
  private payoutTimer = 0
  private elapsed = 0

  /** 蓄力进度 [0, 1]（画布按住 / 空格键 / 外部拉杆均可写入） */
  chargePower = 0
  /** 外部拉杆是否正在拖拽 */
  externalCharging = false
  /** 母球皮肤设置 */
  ballSkin = { color: '#e2e9f0', glow: '#7b8fa3' }
  /** 投珠滑入到位回调 */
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
  }

  private buildFeederPath(L: BoardLayout) {
    const baseY = L.height * 0.968
    const xs: number[] = [L.width - 12]
    const ys: number[] = [baseY - 12]
    const p0x = L.width - 12
    const p0y = L.spawn.y + 26
    const p1x = L.width - 12
    const p1y = L.spawn.y - 8
    const p2x = L.spawn.x - 14
    const p2y = L.spawn.y - 8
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

  celebrate(lane: number, winBalls = 0): void {
    this.winFlash = 1.15
    this.winLane = lane
    this.shake.addTrauma(0.52)
    const cx = this.layout.lanes.left + this.layout.lanes.width * (lane + 0.5)
    this.particles.burst(cx, this.layout.lanes.landY - 6, 38)
    this.particles.confetti(this.layout.width, winBalls > 50 ? 48 : 24)
    this.payoutHopper.spawnFromLane(
      cx,
      this.layout.lanes.landY,
      Math.min(30, Math.max(8, Math.ceil(winBalls / 3)))
    )
    this.payoutTotal = winBalls
    this.payoutShown = 0
    this.payoutTimer = 2.2
    const text = winBalls > 80 ? 'JACKPOT!' : winBalls > 0 ? `+${winBalls} 珠` : '抽卡命中!'
    this.floatingTexts.spawn(text, cx, this.layout.lanes.landY - 26, '#f5d276', 22)
  }

  celebrateBumper(x: number, y: number): void {
    this.shake.addTrauma(0.28)
    this.particles.spark(x, y, 0, -1, 10)
    this.particles.burst(x, y, 16, ['#f5d276', '#d98a36', '#fff8e1'])
    this.floatingTexts.spawn('+1 珠', x, y - 16, '#f5d276', 17)
  }

  triggerFeederAnimation(count = 5): void {
    const visual = Math.min(Math.max(1, count), 10)
    let spawned = 0
    for (let i = 0; i < this.feederPool.length && spawned < visual; i++) {
      const fb = this.feederPool[i]
      if (fb.active) continue
      fb.active = true
      fb.t = 0
      fb.delay = spawned * 0.065
      spawned++
    }
    if (spawned > 0) {
      this.floatingTexts.spawn(
        `+${count} 珠`,
        this.layout.width - 78,
        this.layout.spawn.y + 42,
        '#f5d276',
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
      fb.t += dtSec / 0.85
      if (fb.t >= 1) {
        fb.active = false
        this.particles.burst(this.layout.spawn.x, this.layout.spawn.y, 6, ['#fff6db', '#e5c158'])
        this.onFeederArrive?.()
      }
    }
  }

  draw(physW: number, physH: number): void {
    const ctx = this.ctx
    const L = this.layout
    const litLanes = this.sm.ctx.litLanes
    const isCharging = this.sm.ctx.charging || this.externalCharging

    // 外框底漆（温暖深胡桃木/深黑曜石，零纯黑死板留白）
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const outerGrad = ctx.createLinearGradient(0, 0, physW, physH)
    outerGrad.addColorStop(0, '#0a1613')
    outerGrad.addColorStop(0.5, '#07100e')
    outerGrad.addColorStop(1, '#091411')
    ctx.fillStyle = outerGrad
    ctx.fillRect(0, 0, physW, physH)
    ctx.restore()

    ctx.save()
    if (this.shake.offsetX !== 0 || this.shake.offsetY !== 0) {
      ctx.translate(this.shake.offsetX, this.shake.offsetY)
    }

    // 倍数锁定瞬间触发庆祝火花
    const phase = this.sm.phase
    if (this.lastDrawnPhase === 'ROLL_MULT' && phase !== 'ROLL_MULT') {
      this.multLockFlash = 0.48
      const cx = L.width / 2
      const cy = L.height * 0.48
      this.particles.burst(cx, cy, 20, ['#f5d276', '#fff6dc', '#e8523f'])
      this.floatingTexts.spawn(`×${this.sm.ctx.mult} 锁定`, cx, cy - L.height * 0.095, '#f5d276', 21)
    }
    this.lastDrawnPhase = phase

    this.drawPlayfieldBackdrop()
    this.drawArtDecoInlay()

    if (this.winFlash > 0 && this.winLane >= 0) {
      this.drawWinningBeam(this.winLane)
    }

    const rolling = phase === 'ROLL_MULT'
    for (let i = 0; i < L.lanes.count; i++) {
      const isLit = !rolling && litLanes.indexOf(i) >= 0
      let boost = this.winFlash > 0 && i === this.winLane ? this.winFlash : 0
      if (isLit && this.multLockFlash > 0) boost += this.multLockFlash * 0.85
      this.drawLaneSlot(i, isLit, boost)
    }

    this.drawDividers()
    this.drawRail()
    this.drawPegs()
    this.drawSpawnGuide()
    if (rolling || this.multLockFlash > 0) this.drawMultDrum()
    this.drawFeederBalls()
    this.drawBall()
    this.payoutHopper.draw(ctx)
    this.particles.draw(ctx)
    this.floatingTexts.draw(ctx)
    this.drawPayoutCounter()
    if (isCharging) this.drawPowerGauge()
    this.drawGlassSheen()

    ctx.restore()
  }

  private drawPlayfieldBackdrop(): void {
    const ctx = this.ctx
    const L = this.layout

    // 深祖母绿黑漆盘面 + 顶灯自然垂落光晕
    const bg = ctx.createRadialGradient(
      L.width * 0.5,
      L.height * 0.14,
      16,
      L.width * 0.5,
      L.height * 0.45,
      L.height * 0.85
    )
    if (this.sm.ctx.feverActive) {
      bg.addColorStop(0, '#2a2210')
      bg.addColorStop(0.45, '#13241d')
      bg.addColorStop(1, '#07110e')
    } else {
      bg.addColorStop(0, '#16312a')
      bg.addColorStop(0.55, '#0d1f1b')
      bg.addColorStop(1, '#07110e')
    }
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, L.width, L.height)

    // 柔和 FEVER 金色呼吸氛围光
    if (this.sm.ctx.feverActive) {
      const pulse = 0.14 + Math.sin(this.elapsed * 4.5) * 0.05
      const fg = ctx.createLinearGradient(0, 0, 0, L.height * 0.65)
      fg.addColorStop(0, `rgba(245, 198, 84, ${pulse})`)
      fg.addColorStop(1, 'rgba(245, 198, 84, 0)')
      ctx.fillStyle = fg
      ctx.fillRect(0, 0, L.width, L.height * 0.65)
    }

    // 内框黄铜饰边
    ctx.strokeStyle = 'rgba(212, 175, 89, 0.24)'
    ctx.lineWidth = 1.5
    ctx.strokeRect(10, 10, L.width - 20, L.height - 20)
  }

  /** 昭和街机盘面细铜镶线（装饰层次，保持极克制） */
  private drawArtDecoInlay(): void {
    const ctx = this.ctx
    const L = this.layout
    const cx = L.width * 0.5
    const cy = (L.pegFieldTop + L.pegFieldBottom) * 0.5

    ctx.save()
    ctx.strokeStyle = 'rgba(212, 175, 89, 0.085)'
    ctx.lineWidth = 1

    // 同心圆弧罗盘纹
    ctx.beginPath()
    ctx.arc(cx, cy, L.width * 0.34, 0, Math.PI * 2)
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(cx, cy, L.width * 0.2, 0, Math.PI * 2)
    ctx.stroke()

    // 顶部发球拱门弧线
    ctx.strokeStyle = 'rgba(212, 175, 89, 0.18)'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.arc(cx, L.spawn.y + 42, L.width * 0.42, Math.PI * 1.12, Math.PI * 1.88)
    ctx.stroke()

    // 中央微弱盘面铭文
    ctx.fillStyle = 'rgba(212, 175, 89, 0.12)'
    ctx.textAlign = 'center'
    ctx.font = '600 9px "Space Grotesk", sans-serif'
    ctx.fillText('PINBALL HALL · NO.08', cx, L.spawn.y + 24)
    ctx.restore()
  }

  /** 顶部发球口位置指示（待发球时轻微呼吸，提示出球点） */
  private drawSpawnGuide(): void {
    const phase = this.sm.phase
    if (phase !== 'FIRE' && phase !== 'BET_WINDOW') return
    const ctx = this.ctx
    const { x, y } = this.layout.spawn
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 5)

    ctx.save()
    const g = ctx.createRadialGradient(x, y, 2, x, y, 16 + pulse * 4)
    g.addColorStop(0, `rgba(245, 210, 118, ${0.42 + pulse * 0.2})`)
    g.addColorStop(1, 'rgba(245, 210, 118, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, 16 + pulse * 4, 0, Math.PI * 2)
    ctx.fill()

    // 待发射静置母球预览
    const r = this.layout.ballRadius * 0.92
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

  private drawLaneSlot(i: number, isLit: boolean, boost: number): void {
    const ctx = this.ctx
    const L = this.layout
    const laneLeft = L.lanes.left + L.lanes.width * i
    const x = laneLeft + L.lanes.width * 0.5
    const lampY = L.lanes.landY + L.height * 0.028
    const baseY = L.height * 0.968

    // 亮灯轨道竖向柔光槽
    if (isLit || boost > 0) {
      const slotAlpha = Math.min(0.65, (isLit ? 0.16 : 0) + boost * 0.34)
      const sg = ctx.createLinearGradient(0, L.lanes.top, 0, baseY)
      sg.addColorStop(0, 'rgba(232, 82, 63, 0)')
      sg.addColorStop(0.55, `rgba(232, 82, 63, ${slotAlpha * 0.65})`)
      sg.addColorStop(1, `rgba(245, 200, 96, ${slotAlpha})`)
      ctx.fillStyle = sg
      ctx.fillRect(laneLeft + 1.5, L.lanes.top, L.lanes.width - 3, baseY - L.lanes.top)
    }

    // 轨道底部编号蚀刻
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '700 8px "JetBrains Mono", monospace'
    ctx.fillStyle = isLit ? 'rgba(255, 224, 152, 0.85)' : 'rgba(212, 175, 89, 0.28)'
    ctx.fillText(String(i + 1), x, L.lanes.top + 11)
    ctx.restore()

    // 白炽红宝石目标灯晕
    if (isLit || boost > 0) {
      const glowR = 12 + (isLit ? 7 : 0) + boost * 13
      const alpha = Math.min(0.95, 0.38 + boost * 0.45)
      const g = ctx.createRadialGradient(x, lampY, 0, x, lampY, glowR)
      g.addColorStop(0, `rgba(255, 226, 176, ${alpha})`)
      g.addColorStop(0.35, `rgba(232, 74, 58, ${alpha * 0.85})`)
      g.addColorStop(1, 'rgba(232, 74, 58, 0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x, lampY, glowR, 0, Math.PI * 2)
      ctx.fill()
    }

    // 黄铜灯座外圈
    ctx.strokeStyle = isLit ? '#e5c158' : 'rgba(182, 146, 72, 0.38)'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.arc(x, lampY, 6, 0, Math.PI * 2)
    ctx.stroke()

    // 灯珠主体
    ctx.fillStyle = isLit ? '#f04b3a' : '#1b2b26'
    ctx.beginPath()
    ctx.arc(x, lampY, 4.8, 0, Math.PI * 2)
    ctx.fill()

    // 亮灯灯丝高光
    if (isLit) {
      ctx.fillStyle = `rgba(255, 245, 220, ${Math.min(1, 0.72 + boost * 0.28)})`
      ctx.beginPath()
      ctx.arc(x - 1.2, lampY - 1.2, 2.1, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  private drawPegs(): void {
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
        // 皇家鎏金蘑菇弹跳钉
        const br = 7.4 + f * 1.4
        const glow = 11 + f * 14
        const bg = ctx.createRadialGradient(x, y, 2, x, y, br + glow)
        bg.addColorStop(0, `rgba(245, 200, 88, ${0.42 + f * 0.45})`)
        bg.addColorStop(1, 'rgba(245, 165, 36, 0)')
        ctx.fillStyle = bg
        ctx.beginPath()
        ctx.arc(x, y, br + glow, 0, Math.PI * 2)
        ctx.fill()

        // 投影
        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
        ctx.beginPath()
        ctx.arc(x + 1.5, y + 2.5, br, 0, Math.PI * 2)
        ctx.fill()

        // 外缘红铜环 + 内芯鎏金
        const core = ctx.createRadialGradient(x - 2.2, y - 2.2, 1, x, y, br)
        core.addColorStop(0, '#fffdf2')
        core.addColorStop(0.32, '#f9dc84')
        core.addColorStop(0.75, '#d99626')
        core.addColorStop(1, '#8c5812')
        ctx.fillStyle = core
        ctx.beginPath()
        ctx.arc(x, y, br, 0, Math.PI * 2)
        ctx.fill()

        ctx.strokeStyle = f > 0.1 ? '#ffffff' : 'rgba(255, 244, 210, 0.85)'
        ctx.lineWidth = 1.4
        ctx.stroke()
      } else {
        // 盘面投影
        ctx.fillStyle = 'rgba(0, 0, 0, 0.42)'
        ctx.beginPath()
        ctx.arc(x + 1.3, y + 2.1, r, 0, Math.PI * 2)
        ctx.fill()

        if (f > 0.05) {
          // 碰撞波纹光环
          ctx.strokeStyle = `rgba(255, 240, 185, ${f * 0.8})`
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.arc(x, y, r + 2 + (1 - f) * 5, 0, Math.PI * 2)
          ctx.stroke()

          ctx.fillStyle = '#fff6d8'
          ctx.beginPath()
          ctx.arc(x, y, r + f * 1.4, 0, Math.PI * 2)
          ctx.fill()
        } else {
          // 车削黄铜钉
          const pg = ctx.createRadialGradient(x - 1.2, y - 1.2, 0.5, x, y, r)
          pg.addColorStop(0, '#fff5d1')
          pg.addColorStop(0.45, '#ddb355')
          pg.addColorStop(1, '#805f1e')
          ctx.fillStyle = pg
          ctx.beginPath()
          ctx.arc(x, y, r, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }
  }

  private drawDividers(): void {
    const ctx = this.ctx
    const L = this.layout
    const baseY = L.height * 0.968

    ctx.save()
    // 内外分道黄铜壁
    ctx.strokeStyle = '#9d7d38'
    ctx.lineWidth = 2.6
    ctx.lineCap = 'round'
    ctx.beginPath()
    for (let i = 1; i < L.lanes.count; i++) {
      const x = L.lanes.left + L.lanes.width * i
      ctx.moveTo(x, L.lanes.top)
      ctx.lineTo(x, baseY)
    }
    const outerL = L.lanes.left + L.lanes.width
    const outerR = L.lanes.left + L.lanes.width * (L.lanes.count - 1)
    ctx.moveTo(outerL, L.outerDividerTop)
    ctx.lineTo(outerL, baseY)
    ctx.moveTo(outerR, L.outerDividerTop)
    ctx.lineTo(outerR, baseY)

    // 底部底板黄铜托轨
    ctx.moveTo(L.wallLeft, baseY)
    ctx.lineTo(L.wallRight, baseY)
    ctx.stroke()

    // 每个分道壁顶端的黄铜圆头钉
    ctx.fillStyle = '#e5c158'
    for (let i = 1; i < L.lanes.count; i++) {
      const x = L.lanes.left + L.lanes.width * i
      const y = i === 1 || i === L.lanes.count - 1 ? L.outerDividerTop : L.lanes.top
      ctx.beginPath()
      ctx.arc(x, y, 2.6, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  /** 右侧发射钢轨导槽 */
  private drawRail(): void {
    const ctx = this.ctx
    const L = this.layout
    ctx.save()
    ctx.strokeStyle = 'rgba(212, 175, 89, 0.34)'
    ctx.lineWidth = 5
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(L.width - 12, L.height * 0.968)
    ctx.lineTo(L.width - 12, L.spawn.y + 26)
    ctx.quadraticCurveTo(L.width - 12, L.spawn.y - 8, L.spawn.x - 14, L.spawn.y - 8)
    ctx.stroke()

    ctx.strokeStyle = 'rgba(255, 245, 215, 0.25)'
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.restore()
  }

  /** 机械翻页倍数鼓（Split-Flap Multiplier Drum） */
  private drawMultDrum(): void {
    const ctx = this.ctx
    const L = this.layout
    const cx = L.width / 2
    const cy = L.height * 0.48
    const pw = L.width * 0.58
    const ph = L.height * 0.165
    const now = Date.now()
    const rolling = this.sm.phase === 'ROLL_MULT'

    const r = 12
    const x0 = cx - pw / 2
    const y0 = cy - ph / 2

    ctx.save()
    // 面板阴影
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)'
    ctx.shadowBlur = 22
    ctx.shadowOffsetY = 8

    // 暗胡桃木漆面外壳
    ctx.beginPath()
    ctx.roundRect(x0, y0, pw, ph, r)
    ctx.fillStyle = 'rgba(18, 16, 14, 0.94)'
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0

    // 黄铜双线框
    ctx.strokeStyle = rolling ? 'rgba(212, 175, 89, 0.72)' : '#f5d276'
    ctx.lineWidth = 2
    ctx.stroke()

    // 机械翻页中线折痕
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(x0 + 10, cy - 4)
    ctx.lineTo(x0 + pw - 10, cy - 4)
    ctx.stroke()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    let value: number
    let offsetY = 0
    let scale = 1
    if (rolling) {
      const t = Math.max(0, Math.min(1, 1 - (this.sm.ctx.rollEndTs - now) / CONFIG.mult.rollAnimMs))
      const flips = Math.floor(16 * (1 - Math.pow(1 - t, 3)))
      value = CONFIG.mult.levels[flips % CONFIG.mult.levels.length]
      offsetY = (((t * 16) % 1) - 0.5) * 7
    } else {
      value = this.sm.ctx.mult
      const p = Math.max(0, Math.min(1, 1 - this.multLockFlash / 0.48))
      const c1 = 1.70158
      const c3 = c1 + 1
      const e = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2)
      scale = 1.48 - 0.48 * e
    }

    ctx.translate(cx, cy - 4 + offsetY)
    ctx.scale(scale, scale)
    ctx.font = `800 ${Math.round(ph * 0.56)}px "JetBrains Mono", "Space Grotesk", monospace`
    ctx.fillStyle = rolling ? '#f5efe2' : '#f5d276'
    ctx.shadowColor = rolling ? 'rgba(245, 239, 226, 0.25)' : 'rgba(245, 200, 88, 0.65)'
    ctx.shadowBlur = 14
    ctx.fillText(`${value}×`, 0, 0)

    ctx.shadowBlur = 0
    ctx.scale(1 / scale, 1 / scale)
    ctx.font = `600 ${Math.round(ph * 0.14)}px "Space Grotesk", "Noto Sans SC", sans-serif`
    ctx.fillStyle = 'rgba(218, 205, 178, 0.78)'
    ctx.fillText(rolling ? 'ROLLING MULTIPLIER' : 'LOCKED · 轨道灯已亮', 0, ph * 0.34)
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
    ctx.font = `800 ${Math.round(L.height * 0.062)}px "JetBrains Mono", "Noto Sans SC", sans-serif`
    ctx.fillStyle = '#f5d276'
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)'
    ctx.shadowBlur = 14
    ctx.fillText(`+${this.payoutShown} 珠`, L.width / 2, L.height * 0.145)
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
        ctx.fillStyle = `rgba(245, 210, 118, ${0.26 - g * 0.12})`
        ctx.beginPath()
        ctx.arc(ghost.x, ghost.y, r - g, 0, Math.PI * 2)
        ctx.fill()
      }

      const g2 = ctx.createRadialGradient(pos.x - 2.8, pos.y - 2.8, 1, pos.x, pos.y, r)
      g2.addColorStop(0, '#ffffff')
      g2.addColorStop(0.45, '#e6edf4')
      g2.addColorStop(1, '#7c8f9f')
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
    g.addColorStop(0, 'rgba(245, 210, 118, 0)')
    g.addColorStop(0.35, `rgba(245, 210, 118, ${0.24 * intensity})`)
    g.addColorStop(0.8, `rgba(232, 82, 63, ${0.42 * intensity})`)
    g.addColorStop(1, `rgba(255, 248, 224, ${0.82 * intensity})`)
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
      ctx.fillStyle = 'rgba(0, 0, 0, 0.6)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(212, 175, 89, 0.3)'
      ctx.lineWidth = 1
      ctx.stroke()
    }

    // 丝滑尾迹
    const n = Math.min(w.trailLen, w.trailX.length)
    for (let i = 1; i <= n; i++) {
      const idx = (w.trailLen - i + w.trailX.length * 2) % w.trailX.length
      const alpha = 0.24 * (1 - i / n)
      if (alpha <= 0.02) continue
      ctx.fillStyle = this.ballSkin.glow + Math.round(alpha * 255).toString(16).padStart(2, '0')
      ctx.beginPath()
      ctx.arc(w.trailX[idx], w.trailY[idx], this.layout.ballRadius * (1 - i / (n * 1.55)), 0, Math.PI * 2)
      ctx.fill()
    }

    const r = this.layout.ballRadius * (1 - 0.55 * pocketP)
    const speed = Math.sqrt(w.bvx * w.bvx + w.bvy * w.bvy)
    const stretch = 1 + Math.min(0.24, speed / 1450)
    const squash = 1 / Math.sqrt(stretch)
    const angle = Math.atan2(w.bvy, w.bvx)

    // 盘面投影（立体感来源）
    if (!inPocket) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)'
      ctx.beginPath()
      ctx.arc(w.bx + 2.5, w.by + 3.8, r * 0.96, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.save()
    ctx.globalAlpha = 1 - 0.72 * pocketP
    ctx.translate(w.bx, w.by)
    if (speed > 40) ctx.rotate(angle)
    ctx.scale(stretch, squash)

    const g = ctx.createRadialGradient(-r * 0.32, -r * 0.36, 1, 0, 0, r)
    g.addColorStop(0, '#ffffff')
    g.addColorStop(0.38, this.ballSkin.color)
    g.addColorStop(1, this.ballSkin.glow)
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fill()

    // 细微金属高光边缘
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)'
    ctx.lineWidth = 0.8
    ctx.stroke()
    ctx.restore()
  }

  /** 右侧拟真蓄力刻度条 */
  private drawPowerGauge(): void {
    const ctx = this.ctx
    const L = this.layout
    const x = L.width - 28
    const h = Math.round(L.height * 0.24)
    const y = Math.round(L.height * 0.25)

    ctx.save()
    ctx.fillStyle = 'rgba(12, 11, 10, 0.72)'
    ctx.beginPath()
    ctx.roundRect(x - 2, y - 2, 12, h + 4, 6)
    ctx.fill()
    ctx.strokeStyle = 'rgba(212, 175, 89, 0.55)'
    ctx.lineWidth = 1
    ctx.stroke()

    const p = Math.max(0, Math.min(1, this.chargePower))
    const grad = ctx.createLinearGradient(x, y + h, x, y)
    grad.addColorStop(0, '#52c49b')
    grad.addColorStop(0.55, '#f5c654')
    grad.addColorStop(1, '#e8523f')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.roundRect(x, y + h * (1 - p), 8, Math.max(2, h * p), 4)
    ctx.fill()

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let i = 1; i < 4; i++) {
      ctx.moveTo(x, y + (h / 4) * i)
      ctx.lineTo(x + 8, y + (h / 4) * i)
    }
    ctx.stroke()
    ctx.restore()
  }

  /** 柜面玻璃微弱斜向反光 */
  private drawGlassSheen(): void {
    const ctx = this.ctx
    const L = this.layout
    const sheen = ctx.createLinearGradient(0, 0, L.width * 0.85, L.height * 0.55)
    sheen.addColorStop(0, 'rgba(255, 248, 232, 0.045)')
    sheen.addColorStop(0.32, 'rgba(255, 248, 232, 0.015)')
    sheen.addColorStop(0.5, 'rgba(255, 248, 232, 0)')
    ctx.fillStyle = sheen
    ctx.fillRect(0, 0, L.width, L.height)
  }
}
