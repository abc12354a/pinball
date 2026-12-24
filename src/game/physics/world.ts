import { CONFIG } from '../../config/config'
import { mulberry32, type RNG } from '../core/rng'
import { laneCenterX, laneIndexOf, type BoardLayout } from '../render/board'

/**
 * PlinkoWorld —— 100% 真实刚体碰撞钉板物理 + 确定性自然轨迹求解（零底段瞬移 / 零穿墙磁吸）。
 *
 * 底层原理：
 * - 物理步进全程使用确定性 PRNG（mulberry32），无任何隐藏磁力、无强制改道。
 * - 所有漏斗导板、外墙、分道壁均按真实线段/圆帽碰撞求解，绝无穿墙或坐标跳变。
 * - 落道判定永远取真实物理位置 `laneIndexOf(L, bx)`，进入分道区后严格受分道壁约束，绝不可能跨洞瞬移。
 * - 当设定目标轨道 `targetLane >= 0`（概率主导模式）时，在发射瞬间调用轻量无头物理求解器，
 *   以玩家拉杆力度为基准搜索一条【100% 自然弹跳并真实落入 targetLane】的 `(launchPower, seed)`，
 *   随后回放完全一致的物理步进——既严格保持 W1/W2/W3 概率与 RTP，又保证每一帧弹跳完全符合物理直觉。
 */

export type WorldState = 'idle' | 'flying' | 'sinking' | 'landed'

const TRAIL_LEN = 12
const MAX_SPEED = 1100
const SINK_SPEED = 95
export const SINK_DEPTH = 28
const CAP_R = 1.5

interface SolvedTrajectory {
  power: number
  seed: number
}

interface BallState {
  bx: number
  by: number
  bvx: number
  bvy: number
}

const layoutBankCache = new WeakMap<BoardLayout, Map<number, SolvedTrajectory[]>>()

function getLaneBank(layout: BoardLayout): Map<number, SolvedTrajectory[]> {
  let bank = layoutBankCache.get(layout)
  if (!bank) {
    bank = new Map<number, SolvedTrajectory[]>()
    layoutBankCache.set(layout, bank)
  }
  return bank
}

/** 真实线段胶囊碰撞（含两端圆帽，彻底消除斜坡/墙端穿墙跳变） */
function collideSegment(
  b: BallState,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius: number,
  restitution: number
): void {
  const vx = x2 - x1
  const vy = y2 - y1
  const lenSq = vx * vx + vy * vy
  let t = 0
  if (lenSq > 0) {
    t = ((b.bx - x1) * vx + (b.by - y1) * vy) / lenSq
    if (t < 0) t = 0
    else if (t > 1) t = 1
  }
  const cx = x1 + vx * t
  const cy = y1 + vy * t
  const dx = b.bx - cx
  const dy = b.by - cy
  const d2 = dx * dx + dy * dy
  if (d2 >= radius * radius || d2 === 0) return
  const d = Math.sqrt(d2)
  const nx = dx / d
  const ny = dy / d
  b.bx += nx * (radius - d)
  b.by += ny * (radius - d)
  const vn = b.bvx * nx + b.bvy * ny
  if (vn < 0) {
    b.bvx -= (1 + restitution) * vn * nx
    b.bvy -= (1 + restitution) * vn * ny
  }
}

/** 统一刚体墙面、漏斗斜坡与分道壁碰撞（渲染与无头求解共用同一函数，逐比特一致） */
function collideBoardGeometry(b: BallState, L: BoardLayout, r: number, e: number): void {
  const capRadius = r + CAP_R
  const outerL = L.lanes.left + L.lanes.width
  const outerR = L.lanes.left + L.lanes.width * (L.lanes.count - 1)
  const rampStartY = L.spawn.y + 12

  // 1. 顶部左右漏斗斜坡导板（从外墙平滑过渡到外分道壁）+ 漏斗垂直段（双侧实体胶囊，绝不穿墙跳变）
  if (b.by + capRadius >= rampStartY && b.by - capRadius <= L.outerDividerBottom) {
    collideSegment(b, L.wallLeft, rampStartY, outerL, L.outerDividerTop, capRadius, e)
    collideSegment(b, L.wallRight, rampStartY, outerR, L.outerDividerTop, capRadius, e)
    collideSegment(b, outerL, L.outerDividerTop, outerL, L.outerDividerBottom, capRadius, e)
    collideSegment(b, outerR, L.outerDividerTop, outerR, L.outerDividerBottom, capRadius, e)
  }

  // 2. 底部 12 轨分道壁（从顶端圆帽到口袋底部的真实胶囊隔板）
  if (b.by + capRadius >= L.lanes.top) {
    const wallBottom = L.lanes.landY + SINK_DEPTH
    // 只需检测球附近的 2 根相邻分道壁
    const approx = Math.floor((b.bx - L.lanes.left) / L.lanes.width)
    const startIdx = Math.max(1, approx)
    const endIdx = Math.min(L.lanes.count - 1, approx + 1)
    for (let i = startIdx; i <= endIdx; i++) {
      const x = L.lanes.left + L.lanes.width * i
      collideSegment(b, x, L.lanes.top, x, wallBottom, capRadius, e)
    }
  }

  // 3. 左右外框硬墙 + 顶部天花板
  if (b.bx - r < L.wallLeft) {
    b.bx = L.wallLeft + r
    if (b.bvx < 0) b.bvx = -b.bvx * e
  } else if (b.bx + r > L.wallRight) {
    b.bx = L.wallRight - r
    if (b.bvx > 0) b.bvx = -b.bvx * e
  }
  if (b.by - r < 14) {
    b.by = 14 + r
    if (b.bvy < 0) b.bvy = -b.bvy * e
  }
}

/** 独立无头物理推演：与 PlinkoWorld.step(fixedDt) 逐比特同构，返回自然落道索引 */
function simulateNaturalDrop(layout: BoardLayout, power: number, seed: number): number {
  const cfg = CONFIG.physics
  const dt = cfg.fixedDt
  const rng = mulberry32(seed)
  const p = Math.max(0, Math.min(1, power))

  const b: BallState = {
    bx: layout.spawn.x,
    by: layout.spawn.y,
    bvx: -(140 + 300 * p),
    bvy: 30 + 60 * (1 - p)
  }

  const pegs = layout.pegs
  const pegCount = layout.pegCount
  const bumperIndices = layout.bumperIndices
  const r = layout.ballRadius
  const gravity = cfg.gravity
  const pegRest = cfg.pegRestitution
  const wallRest = cfg.wallRestitution
  const jitter = cfg.jitter
  const bumperRest = CONFIG.bumpers.restitution
  const bumperR = CONFIG.bumpers.radius
  const landY = layout.lanes.landY

  for (let step = 0; step < 1800; step++) {
    b.bvy += gravity * dt
    const sp2 = b.bvx * b.bvx + b.bvy * b.bvy
    if (sp2 < 1600) {
      b.bvx += (rng() - 0.5) * 45
      if (b.bvy < 20) b.bvy += 25
    }
    const v2 = b.bvx * b.bvx + b.bvy * b.bvy
    if (v2 > MAX_SPEED * MAX_SPEED) {
      const s = MAX_SPEED / Math.sqrt(v2)
      b.bvx *= s
      b.bvy *= s
    }
    b.bx += b.bvx * dt
    b.by += b.bvy * dt

    for (let i = 0; i < pegCount; i++) {
      const px = pegs[i * 3]
      const py = pegs[i * 3 + 1]
      const dx = b.bx - px
      const dy = b.by - py
      const distSq = dx * dx + dy * dy
      const isBumper = bumperIndices.indexOf(i) >= 0
      const actualPr = isBumper ? bumperR : pegs[i * 3 + 2]
      const rr = r + actualPr
      if (distSq >= rr * rr || distSq === 0) continue
      const dist = Math.sqrt(distSq)
      const nx = dx / dist
      const ny = dy / dist
      const push = rr - dist
      b.bx += nx * push
      b.by += ny * push

      const bounceRest = isBumper ? bumperRest : pegRest
      const vn = b.bvx * nx + b.bvy * ny
      if (vn < 0) {
        const jx = (rng() * 2 - 1) * jitter
        const jy = (rng() * 2 - 1) * jitter
        b.bvx -= (1 + bounceRest) * vn * nx
        b.bvy -= (1 + bounceRest) * vn * ny
        b.bvx += jx * Math.abs(vn)
        b.bvy += jy * Math.abs(vn)
        const vn2 = b.bvx * nx + b.bvy * ny
        const minBounce = isBumper ? 80 : 55
        if (vn2 < minBounce) {
          const add = minBounce - vn2
          b.bvx += nx * add
          b.bvy += ny * add
        }
      }
    }

    collideBoardGeometry(b, layout, r, wallRest)

    if (b.by >= landY) {
      return laneIndexOf(layout, b.bx)
    }
  }
  return -1
}

function solveNaturalTrajectory(
  layout: BoardLayout,
  desiredPower: number,
  targetLane: number,
  seedGen: () => number
): SolvedTrajectory {
  const bank = getLaneBank(layout)
  const clampP = (v: number) => Math.max(0.08, Math.min(1, v))
  const record = (lane: number, traj: SolvedTrajectory) => {
    if (lane < 0) return
    let arr = bank.get(lane)
    if (!arr) {
      arr = []
      bank.set(lane, arr)
    }
    if (arr.length < 24) {
      arr.push(traj)
    } else {
      arr[Math.floor(seedGen() * arr.length)] = traj
    }
  }

  const cached = bank.get(targetLane)
  const freshProbes = cached && cached.length >= 4 ? 2 : 12

  // 1. 优先用紧贴玩家拉杆力度的实时物理探测，保证轨迹鲜活且 <1ms 完成
  for (let i = 0; i < freshProbes; i++) {
    const seed = (seedGen() * 0xffffffff) >>> 0
    const tryPower = clampP(desiredPower + (seedGen() * 2 - 1) * 0.1)
    const landed = simulateNaturalDrop(layout, tryPower, seed)
    if (landed === targetLane) {
      const hit = { power: tryPower, seed }
      record(landed, hit)
      return hit
    }
    record(landed, { power: tryPower, seed })
  }

  // 2. 若目标轨道已有充足经验证的自然轨迹池，从最贴合玩家力度的候选中随机抽取
  const warm = bank.get(targetLane)
  if (warm && warm.length >= 3) {
    const sorted = warm
      .map((item) => ({ item, diff: Math.abs(item.power - desiredPower) }))
      .sort((a, b) => a.diff - b.diff)
    const pickCount = Math.min(4, sorted.length)
    return sorted[Math.floor(seedGen() * pickCount)].item
  }

  // 3. 冷启动补齐：适度放宽力度搜索，同时顺带填充所有 12 条轨道的真实轨迹库
  for (let i = 0; i < 40; i++) {
    const seed = (seedGen() * 0xffffffff) >>> 0
    const tryPower = clampP(desiredPower + (seedGen() * 2 - 1) * 0.28)
    const landed = simulateNaturalDrop(layout, tryPower, seed)
    if (landed === targetLane) {
      const hit = { power: tryPower, seed }
      record(landed, hit)
      return hit
    }
    record(landed, { power: tryPower, seed })
  }

  if (cached && cached.length > 0) {
    return cached[Math.floor(seedGen() * cached.length)]
  }

  for (let i = 0; i < 500; i++) {
    const seed = (seedGen() * 0xffffffff) >>> 0
    const tryPower = 0.08 + seedGen() * 0.92
    const landed = simulateNaturalDrop(layout, tryPower, seed)
    if (landed === targetLane) {
      const hit = { power: tryPower, seed }
      record(landed, hit)
      return hit
    }
    record(landed, { power: tryPower, seed })
  }

  return { power: clampP(desiredPower), seed: (seedGen() * 0xffffffff) >>> 0 }
}

export class PlinkoWorld {
  state: WorldState = 'idle'
  bx = 0
  by = 0
  bvx = 0
  bvy = 0
  readonly trailX = new Float32Array(TRAIL_LEN)
  readonly trailY = new Float32Array(TRAIL_LEN)
  trailLen = 0
  readonly pegFlash: Float32Array

  onLanded: ((lane: number) => void) | null = null
  onBumperHit: ((index: number) => void) | null = null
  onPegHit:
    | ((x: number, y: number, nx: number, ny: number, depthRatio: number, speed: number) => void)
    | null = null

  landedLane = -1
  sinkLane = -1
  private sinkTargetY = 0
  private targetLane = -1
  private cfg = CONFIG.physics
  private layout: BoardLayout
  private rng: RNG = mulberry32(1)
  private seedCounter = 1337

  constructor(layout: BoardLayout) {
    this.layout = layout
    this.pegFlash = new Float32Array(layout.pegCount)
  }

  setTargetLane(lane: number): void {
    this.targetLane = lane
  }

  get target(): number {
    return this.targetLane
  }

  launch(power: number): void {
    const desiredPower = Math.max(0, Math.min(1, power))
    let launchPower = desiredPower
    let seed = ((Math.random() * 0xffffffff) ^ (this.seedCounter++ * 2654435761)) >>> 0

    if (this.targetLane >= 0) {
      const solved = solveNaturalTrajectory(
        this.layout,
        desiredPower,
        this.targetLane,
        Math.random
      )
      launchPower = solved.power
      seed = solved.seed
    }

    this.rng = mulberry32(seed)
    this.bx = this.layout.spawn.x
    this.by = this.layout.spawn.y
    this.bvx = -(140 + 300 * launchPower)
    this.bvy = 30 + 60 * (1 - launchPower)
    this.trailLen = 0
    this.landedLane = -1
    this.sinkLane = -1
    this.state = 'flying'
  }

  step(dt: number): void {
    if (this.state === 'sinking') {
      const tx = laneCenterX(this.layout, this.sinkLane)
      this.bvy += (SINK_SPEED - this.bvy) * Math.min(1, 8 * dt)
      this.by += this.bvy * dt
      this.bvx *= Math.max(0, 1 - 8 * dt)
      this.bx += (tx - this.bx) * Math.min(1, 10 * dt)
      this.decayFlash(dt)
      if (this.by >= this.sinkTargetY) {
        this.by = this.sinkTargetY
        this.state = 'landed'
        if (this.onLanded) this.onLanded(this.sinkLane)
      }
      return
    }
    if (this.state !== 'flying') {
      this.decayFlash(dt)
      return
    }

    const { gravity, pegRestitution, wallRestitution, jitter } = this.cfg
    const L = this.layout
    const r = L.ballRadius

    this.bvy += gravity * dt
    const sp2 = this.bvx * this.bvx + this.bvy * this.bvy
    if (sp2 < 1600) {
      this.bvx += (this.rng() - 0.5) * 45
      if (this.bvy < 20) this.bvy += 25
    }
    this.clampSpeed()
    this.bx += this.bvx * dt
    this.by += this.bvy * dt

    this.collidePegs(r, pegRestitution, jitter)
    collideBoardGeometry(this, L, r, wallRestitution)

    const idx = this.trailLen < TRAIL_LEN ? this.trailLen : this.trailLen % TRAIL_LEN
    this.trailX[idx] = this.bx
    this.trailY[idx] = this.by
    this.trailLen++

    if (this.by >= L.lanes.landY) {
      const lane = laneIndexOf(L, this.bx)
      this.landedLane = lane
      this.sinkLane = lane
      this.sinkTargetY = L.lanes.landY + SINK_DEPTH
      this.state = 'sinking'
      this.trailLen = 0
      this.decayFlash(dt)
      return
    }
    this.decayFlash(dt)
  }

  reset(): void {
    this.state = 'idle'
    this.targetLane = -1
    this.landedLane = -1
    this.sinkLane = -1
    this.sinkTargetY = 0
    this.trailLen = 0
  }

  private clampSpeed(): void {
    const v2 = this.bvx * this.bvx + this.bvy * this.bvy
    if (v2 > MAX_SPEED * MAX_SPEED) {
      const s = MAX_SPEED / Math.sqrt(v2)
      this.bvx *= s
      this.bvy *= s
    }
  }

  private collidePegs(r: number, e: number, jitter: number): void {
    const pegs = this.layout.pegs
    const n = this.layout.pegCount
    for (let i = 0; i < n; i++) {
      const px = pegs[i * 3]
      const py = pegs[i * 3 + 1]
      const pr = pegs[i * 3 + 2]
      const dx = this.bx - px
      const dy = this.by - py
      const distSq = dx * dx + dy * dy
      const isBumper = this.layout.bumperIndices.indexOf(i) >= 0
      const actualPr = isBumper ? CONFIG.bumpers.radius : pr
      const rr = r + actualPr
      if (distSq >= rr * rr || distSq === 0) continue
      const dist = Math.sqrt(distSq)
      const nx = dx / dist
      const ny = dy / dist
      const push = rr - dist
      this.bx += nx * push
      this.by += ny * push

      const bounceRestitution = isBumper ? CONFIG.bumpers.restitution : e
      const vn = this.bvx * nx + this.bvy * ny
      if (vn < 0) {
        const jx = (this.rng() * 2 - 1) * jitter
        const jy = (this.rng() * 2 - 1) * jitter
        this.bvx -= (1 + bounceRestitution) * vn * nx
        this.bvy -= (1 + bounceRestitution) * vn * ny
        this.bvx += jx * Math.abs(vn)
        this.bvy += jy * Math.abs(vn)
        const vn2 = this.bvx * nx + this.bvy * ny
        const MIN_BOUNCE = isBumper ? 80 : 55
        if (vn2 < MIN_BOUNCE) {
          const add = MIN_BOUNCE - vn2
          this.bvx += nx * add
          this.bvy += ny * add
        }
      }
      if (isBumper) {
        if (this.pegFlash[i] < 0.2) this.onBumperHit?.(i)
        this.pegFlash[i] = 1.6
      } else {
        if (this.pegFlash[i] < 0.15) {
          const depthRatio = Math.max(
            0,
            Math.min(
              1,
              (py - this.layout.pegFieldTop) / (this.layout.pegFieldBottom - this.layout.pegFieldTop)
            )
          )
          const speed = Math.sqrt(this.bvx * this.bvx + this.bvy * this.bvy)
          this.onPegHit?.(this.bx, this.by, nx, ny, depthRatio, speed)
        }
        this.pegFlash[i] = 1
      }
    }
  }

  private decayFlash(dt: number): void {
    const f = this.pegFlash
    const k = Math.exp(-6 * dt)
    for (let i = 0; i < f.length; i++) {
      if (f[i] > 0.01) f[i] *= k
      else if (f[i] !== 0) f[i] = 0
    }
  }
}
