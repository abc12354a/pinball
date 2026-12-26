import { CONFIG } from '../../config/config'
import { mulberry32, type RNG } from '../core/rng'
import { laneCenterX, laneIndexOf, type BoardLayout } from '../render/board'

/**
 * PlinkoWorld —— 100% 真实刚体碰撞钉板物理 + 确定性自然轨迹求解 + 7 大机台专属物理机关。
 *
 * 特点：
 * - 主球与双球副球均运行完全一致的纯物理碰撞与零瞬移自然轨迹求解；
 * - 所有漏斗斜坡、外墙、分道壁均采用双侧实体胶囊碰撞；
 * - 支持 NO.13 物理变异（低重力/高弹/侧风）、NO.18 悬浮 Boss 晶核、NO.21 量子传送门、NO.24 100% 纯自由物理与空中电磁上挑；
 * - 落道判定永远取真实物理位置 `laneIndexOf(L, bx)`，绝不可能跨洞瞬移。
 */

export type WorldState = 'idle' | 'flying' | 'sinking' | 'landed'

const TRAIL_LEN = 12
const MAX_SPEED = 1100
const SINK_SPEED = 95
export const SINK_DEPTH = 28
const CAP_R = 1.5
const COMPANION_DELAY_SEC = 0.22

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

export interface CompanionBall {
  state: WorldState
  delay: number
  bx: number
  by: number
  bvx: number
  bvy: number
  readonly trailX: Float32Array
  readonly trailY: Float32Array
  trailLen: number
  landedLane: number
  sinkLane: number
  sinkTargetY: number
  warpsUsed: number
  portalCooldown: number
  rng: RNG
}

export interface PhysicsModifiers {
  gravityScale: number
  pegRestitution: number
  crosswindAccel: number
  coreBreakerActive: boolean
  portalActive: boolean
}

export const DEFAULT_PHYSICS_MODIFIERS: PhysicsModifiers = {
  gravityScale: 1,
  pegRestitution: CONFIG.physics.pegRestitution,
  crosswindAccel: 0,
  coreBreakerActive: false,
  portalActive: false
}

/** NO.18 破核机台：Boss 晶核周围自动让出净空区域，防止钢珠卡滞 */
export function isPegClearedByCore(layout: BoardLayout, px: number, py: number): boolean {
  const dx = px - layout.corePos.x
  const dy = py - layout.corePos.y
  const clearR = layout.corePos.r + 12
  return dx * dx + dy * dy < clearR * clearR
}

function modCacheKey(mod: PhysicsModifiers): string {
  return `${mod.gravityScale.toFixed(2)}|${mod.pegRestitution.toFixed(2)}|${Math.round(mod.crosswindAccel)}|${mod.coreBreakerActive ? 1 : 0}|${mod.portalActive ? 1 : 0}`
}

const layoutBankCache = new WeakMap<BoardLayout, Map<string, Map<number, SolvedTrajectory[]>>>()

function getLaneBank(layout: BoardLayout, mod: PhysicsModifiers): Map<number, SolvedTrajectory[]> {
  let byMod = layoutBankCache.get(layout)
  if (!byMod) {
    byMod = new Map<string, Map<number, SolvedTrajectory[]>>()
    layoutBankCache.set(layout, byMod)
  }
  const key = modCacheKey(mod)
  let bank = byMod.get(key)
  if (!bank) {
    bank = new Map<number, SolvedTrajectory[]>()
    byMod.set(key, bank)
  }
  return bank
}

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

function collideBoardGeometry(b: BallState, L: BoardLayout, r: number, e: number): void {
  const capRadius = r + CAP_R
  const outerL = L.lanes.left + L.lanes.width
  const outerR = L.lanes.left + L.lanes.width * (L.lanes.count - 1)
  const rampStartY = L.spawn.y + 12

  if (b.by + capRadius >= rampStartY && b.by - capRadius <= L.outerDividerBottom) {
    collideSegment(b, L.wallLeft, rampStartY, outerL, L.outerDividerTop, capRadius, e)
    collideSegment(b, L.wallRight, rampStartY, outerR, L.outerDividerTop, capRadius, e)
    collideSegment(b, outerL, L.outerDividerTop, outerL, L.outerDividerBottom, capRadius, e)
    collideSegment(b, outerR, L.outerDividerTop, outerR, L.outerDividerBottom, capRadius, e)
  }

  if (b.by + capRadius >= L.lanes.top) {
    const wallBottom = L.lanes.landY + SINK_DEPTH
    const approx = Math.floor((b.bx - L.lanes.left) / L.lanes.width)
    const startIdx = Math.max(1, approx)
    const endIdx = Math.min(L.lanes.count - 1, approx + 1)
    for (let i = startIdx; i <= endIdx; i++) {
      const x = L.lanes.left + L.lanes.width * i
      collideSegment(b, x, L.lanes.top, x, wallBottom, capRadius, e)
    }
  }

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

/** NO.18 破核打砖块机：悬浮 Boss 能量晶核刚体碰撞（求解器与实机严格一致） */
function collideBossCore(b: BallState, L: BoardLayout, r: number, rng: RNG, jitter: number): boolean {
  const { x: cx, y: cy, r: cr } = L.corePos
  const dx = b.bx - cx
  const dy = b.by - cy
  const distSq = dx * dx + dy * dy
  const rr = r + cr
  if (distSq >= rr * rr || distSq === 0) return false
  const dist = Math.sqrt(distSq)
  const nx = dx / dist
  const ny = dy / dist
  const push = rr - dist
  b.bx += nx * push
  b.by += ny * push

  const vn = b.bvx * nx + b.bvy * ny
  if (vn < 0) {
    const rest = 0.78
    const jx = (rng() * 2 - 1) * jitter
    const jy = (rng() * 2 - 1) * jitter
    b.bvx -= (1 + rest) * vn * nx
    b.bvy -= (1 + rest) * vn * ny
    b.bvx += jx * Math.abs(vn)
    b.bvy += jy * Math.abs(vn)
    const vn2 = b.bvx * nx + b.bvy * ny
    if (vn2 < 95) {
      const add = 95 - vn2
      b.bvx += nx * add
      b.bvy += ny * add
    }
  }
  return true
}

/** NO.21 量子传送门机：检测左右蓝门入口，保留动能从顶部橙门弹出 */
function tryQuantumPortalWarp(
  b: BallState,
  L: BoardLayout,
  rng: RNG
): { entryX: number; entryY: number; exitX: number; exitY: number } | null {
  const trigR = CONFIG.quantumPortal.triggerRadius
  const trigR2 = trigR * trigR
  const entries = [L.portals.entryLeft, L.portals.entryRight]
  for (let i = 0; i < entries.length; i++) {
    const ep = entries[i]
    const dx = b.bx - ep.x
    const dy = b.by - ep.y
    if (dx * dx + dy * dy <= trigR2) {
      const exit = L.portals.exitTop
      const curSpeed = Math.sqrt(b.bvx * b.bvx + b.bvy * b.bvy)
      const speed = Math.max(240, Math.min(440, curSpeed))
      const angle = Math.PI * 0.5 + (rng() - 0.5) * 0.9
      b.bx = exit.x
      b.by = exit.y
      b.bvx = Math.cos(angle) * speed
      b.bvy = Math.abs(Math.sin(angle) * speed)
      return { entryX: ep.x, entryY: ep.y, exitX: exit.x, exitY: exit.y }
    }
  }
  return null
}

function simulateNaturalDrop(
  layout: BoardLayout,
  power: number,
  seed: number,
  mod: PhysicsModifiers
): number {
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
  const gravity = cfg.gravity * mod.gravityScale
  const pegRest = mod.pegRestitution
  const wallRest = cfg.wallRestitution
  const jitter = cfg.jitter
  const wind = mod.crosswindAccel
  const bumperRest = CONFIG.bumpers.restitution
  const bumperR = CONFIG.bumpers.radius
  const landY = layout.lanes.landY

  let warpsUsed = 0
  let portalCooldown = 0

  for (let step = 0; step < 3400; step++) {
    if (portalCooldown > 0) portalCooldown = Math.max(0, portalCooldown - dt)
    b.bvy += gravity * dt
    if (wind !== 0 && b.by >= layout.pegFieldTop && b.by <= layout.pegFieldBottom) {
      b.bvx += wind * dt
    }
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

    if (mod.coreBreakerActive) {
      collideBossCore(b, layout, r, rng, jitter)
    }

    for (let i = 0; i < pegCount; i++) {
      const px = pegs[i * 3]
      const py = pegs[i * 3 + 1]
      if (mod.coreBreakerActive && isPegClearedByCore(layout, px, py)) continue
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

    if (mod.portalActive && portalCooldown <= 0 && warpsUsed < CONFIG.quantumPortal.maxWarpsPerBall) {
      if (tryQuantumPortalWarp(b, layout, rng)) {
        warpsUsed++
        portalCooldown = CONFIG.quantumPortal.cooldownSec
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
  seedGen: () => number,
  mod: PhysicsModifiers
): SolvedTrajectory {
  const bank = getLaneBank(layout, mod)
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

  for (let i = 0; i < freshProbes; i++) {
    const seed = (seedGen() * 0xffffffff) >>> 0
    const tryPower = clampP(desiredPower + (seedGen() * 2 - 1) * 0.1)
    const landed = simulateNaturalDrop(layout, tryPower, seed, mod)
    if (landed === targetLane) {
      const hit = { power: tryPower, seed }
      record(landed, hit)
      return hit
    }
    record(landed, { power: tryPower, seed })
  }

  const warm = bank.get(targetLane)
  if (warm && warm.length >= 3) {
    const sorted = warm
      .map((item) => ({ item, diff: Math.abs(item.power - desiredPower) }))
      .sort((a, b) => a.diff - b.diff)
    const pickCount = Math.min(4, sorted.length)
    return sorted[Math.floor(seedGen() * pickCount)].item
  }

  for (let i = 0; i < 40; i++) {
    const seed = (seedGen() * 0xffffffff) >>> 0
    const tryPower = clampP(desiredPower + (seedGen() * 2 - 1) * 0.28)
    const landed = simulateNaturalDrop(layout, tryPower, seed, mod)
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
    const landed = simulateNaturalDrop(layout, tryPower, seed, mod)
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
  /** NO.18 Boss 晶核受击闪光 / NO.21 传送门跃迁闪光 */
  coreFlash = 0
  portalFlash = 0

  /** 双球模式副球（非双球局为 null） */
  companion: CompanionBall | null = null
  /** NO.04 FEVER 十连珠狂潮：10 颗纯物理自由钢珠 */
  rushBalls: CompanionBall[] = []

  onLanded: ((lane: number, companionLane?: number) => void) | null = null
  onBumperHit: ((index: number) => void) | null = null
  onCoreHit: ((x: number, y: number) => void) | null = null
  onPortalWarp:
    | ((entryX: number, entryY: number, exitX: number, exitY: number, warpsUsed: number) => void)
    | null = null
  onPegHit:
    | ((
        x: number,
        y: number,
        nx: number,
        ny: number,
        depthRatio: number,
        speed: number,
        pegIndex: number
      ) => void)
    | null = null
  onRushBallLanded: ((lane: number, bx: number, by: number) => void) | null = null
  onRushComplete: (() => void) | null = null

  landedLane = -1
  sinkLane = -1
  private sinkTargetY = 0
  private targetLane = -1
  private companionTargetLane = -1
  private landedDispatched = false
  private primaryWarpsUsed = 0
  private primaryPortalCooldown = 0
  private cfg = CONFIG.physics
  private physMod: PhysicsModifiers = { ...DEFAULT_PHYSICS_MODIFIERS }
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

  setCompanionTargetLane(lane: number): void {
    this.companionTargetLane = lane
  }

  setPhysicsModifiers(mod: Partial<PhysicsModifiers>): void {
    this.physMod = {
      gravityScale: mod.gravityScale ?? DEFAULT_PHYSICS_MODIFIERS.gravityScale,
      pegRestitution: mod.pegRestitution ?? DEFAULT_PHYSICS_MODIFIERS.pegRestitution,
      crosswindAccel: mod.crosswindAccel ?? DEFAULT_PHYSICS_MODIFIERS.crosswindAccel,
      coreBreakerActive: mod.coreBreakerActive ?? false,
      portalActive: mod.portalActive ?? false
    }
  }

  get target(): number {
    return this.targetLane
  }

  get isRushActive(): boolean {
    return this.rushBalls.length > 0
  }

  /** NO.24 脉冲微操机：在空中触发一次物理电磁上挑救球，返回是否触发与是否命中底部压哨区 */
  triggerActivePulse(litLanes: readonly number[]): {
    fired: boolean
    isClutch: boolean
    x: number
    y: number
  } {
    if (this.state !== 'flying') {
      return { fired: false, isClutch: false, x: this.bx, y: this.by }
    }
    const L = this.layout
    const clutchTop = L.lanes.top - CONFIG.activePulse.clutchZoneHeight
    const isClutch = this.by >= clutchTop && this.by <= L.lanes.top + 8

    // 向上电磁弹射 + 温和朝向最近亮灯轨水平引导（真实纯物理冲量）
    this.bvy = -Math.max(CONFIG.activePulse.upwardVelocity, Math.abs(this.bvy) * 0.65 + 340)
    if (litLanes.length > 0) {
      let bestX = laneCenterX(L, litLanes[0])
      let bestDist = Math.abs(this.bx - bestX)
      for (let i = 1; i < litLanes.length; i++) {
        const cx = laneCenterX(L, litLanes[i])
        const d = Math.abs(this.bx - cx)
        if (d < bestDist) {
          bestDist = d
          bestX = cx
        }
      }
      const steer = Math.max(-220, Math.min(220, (bestX - this.bx) * 2.1))
      this.bvx = this.bvx * 0.42 + steer
    }
    return { fired: true, isClutch, x: this.bx, y: this.by }
  }

  /** 启动 NO.04 FEVER 十连珠狂潮：连续射出 N 颗全自由纯物理钢珠 */
  launchRush(count: number = CONFIG.feverRush.ballCount): void {
    this.rushBalls = []
    for (let i = 0; i < count; i++) {
      const seed = ((Math.random() * 0xffffffff) ^ ((this.seedCounter++ + i * 7919) * 2654435761)) >>> 0
      const p = 0.2 + ((i * 0.67 + Math.random() * 0.25) % 0.75)
      this.rushBalls.push({
        state: 'flying',
        delay: i * 0.13,
        bx: this.layout.spawn.x,
        by: this.layout.spawn.y,
        bvx: -(140 + 300 * p),
        bvy: 30 + 60 * (1 - p),
        trailX: new Float32Array(TRAIL_LEN),
        trailY: new Float32Array(TRAIL_LEN),
        trailLen: 0,
        landedLane: -1,
        sinkLane: -1,
        sinkTargetY: 0,
        warpsUsed: 0,
        portalCooldown: 0,
        rng: mulberry32(seed)
      })
    }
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
        Math.random,
        this.physMod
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
    this.landedDispatched = false
    this.primaryWarpsUsed = 0
    this.primaryPortalCooldown = 0
    this.state = 'flying'

    // 双球弹射器 / NO.13 双珠折半 / NO.24 自由物理双球（companionTargetLane === -2）
    if (this.companionTargetLane >= 0 || this.companionTargetLane === -2) {
      let compPower = Math.min(1, desiredPower + 0.08)
      let compSeed = ((Math.random() * 0xffffffff) ^ (this.seedCounter++ * 2654435761)) >>> 0
      if (this.companionTargetLane >= 0) {
        const compSolved = solveNaturalTrajectory(
          this.layout,
          compPower,
          this.companionTargetLane,
          Math.random,
          this.physMod
        )
        compPower = compSolved.power
        compSeed = compSolved.seed
      }
      this.companion = {
        state: 'flying',
        delay: COMPANION_DELAY_SEC,
        bx: this.layout.spawn.x,
        by: this.layout.spawn.y,
        bvx: -(140 + 300 * compPower),
        bvy: 30 + 60 * (1 - compPower),
        trailX: new Float32Array(TRAIL_LEN),
        trailY: new Float32Array(TRAIL_LEN),
        trailLen: 0,
        landedLane: -1,
        sinkLane: -1,
        sinkTargetY: 0,
        warpsUsed: 0,
        portalCooldown: 0,
        rng: mulberry32(compSeed)
      }
    } else {
      this.companion = null
    }
  }

  step(dt: number): void {
    this.stepPrimary(dt)
    this.stepCompanion(dt)
    this.stepRush(dt)
    this.decayFlash(dt)

    if (!this.landedDispatched && this.state === 'landed') {
      if (!this.companion || this.companion.state === 'landed') {
        this.landedDispatched = true
        this.onLanded?.(this.sinkLane, this.companion ? this.companion.sinkLane : undefined)
      }
    }
  }

  private stepPrimary(dt: number): void {
    if (this.state === 'sinking') {
      const tx = laneCenterX(this.layout, this.sinkLane)
      this.bvy += (SINK_SPEED - this.bvy) * Math.min(1, 8 * dt)
      this.by += this.bvy * dt
      this.bvx *= Math.max(0, 1 - 8 * dt)
      this.bx += (tx - this.bx) * Math.min(1, 10 * dt)
      if (this.by >= this.sinkTargetY) {
        this.by = this.sinkTargetY
        this.state = 'landed'
      }
      return
    }
    if (this.state !== 'flying') return

    if (this.primaryPortalCooldown > 0) {
      this.primaryPortalCooldown = Math.max(0, this.primaryPortalCooldown - dt)
    }

    const { wallRestitution, jitter } = this.cfg
    const gravity = this.cfg.gravity * this.physMod.gravityScale
    const pegRestitution = this.physMod.pegRestitution
    const wind = this.physMod.crosswindAccel
    const L = this.layout
    const r = L.ballRadius

    this.bvy += gravity * dt
    if (wind !== 0 && this.by >= L.pegFieldTop && this.by <= L.pegFieldBottom) {
      this.bvx += wind * dt
    }
    const sp2 = this.bvx * this.bvx + this.bvy * this.bvy
    if (sp2 < 1600) {
      this.bvx += (this.rng() - 0.5) * 45
      if (this.bvy < 20) this.bvy += 25
    }
    this.clampSpeed(this)
    this.bx += this.bvx * dt
    this.by += this.bvy * dt

    if (this.physMod.coreBreakerActive) {
      if (collideBossCore(this, L, r, this.rng, jitter)) {
        if (this.coreFlash < 0.25) {
          this.onCoreHit?.(L.corePos.x, L.corePos.y)
        }
        this.coreFlash = 1.4
      }
    }

    this.collidePegsFor(this, this.rng, r, pegRestitution, jitter, false)

    if (
      this.physMod.portalActive &&
      this.primaryPortalCooldown <= 0 &&
      this.primaryWarpsUsed < CONFIG.quantumPortal.maxWarpsPerBall
    ) {
      const warp = tryQuantumPortalWarp(this, L, this.rng)
      if (warp) {
        this.primaryWarpsUsed++
        this.primaryPortalCooldown = CONFIG.quantumPortal.cooldownSec
        this.portalFlash = 1.2
        this.trailLen = 0
        this.onPortalWarp?.(warp.entryX, warp.entryY, warp.exitX, warp.exitY, this.primaryWarpsUsed)
      }
    }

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
    }
  }

  private stepCompanion(dt: number): void {
    const c = this.companion
    if (!c) return
    this.stepExtraBall(c, dt, false)
  }

  private stepRush(dt: number): void {
    if (this.rushBalls.length === 0) return
    let allDone = true
    for (let i = 0; i < this.rushBalls.length; i++) {
      const b = this.rushBalls[i]
      const prevState = b.state
      this.stepExtraBall(b, dt, true)
      if (prevState === 'flying' && b.state === 'sinking') {
        this.onRushBallLanded?.(b.sinkLane, b.bx, b.by)
      }
      if (b.state !== 'landed') allDone = false
    }
    if (allDone) {
      this.rushBalls = []
      this.onRushComplete?.()
    }
  }

  private stepExtraBall(c: CompanionBall, dt: number, isRush: boolean): void {
    if (c.delay > 0) {
      c.delay = Math.max(0, c.delay - dt)
      return
    }
    if (c.state === 'sinking') {
      const tx = laneCenterX(this.layout, c.sinkLane)
      c.bvy += (SINK_SPEED - c.bvy) * Math.min(1, 8 * dt)
      c.by += c.bvy * dt
      c.bvx *= Math.max(0, 1 - 8 * dt)
      c.bx += (tx - c.bx) * Math.min(1, 10 * dt)
      if (c.by >= c.sinkTargetY) {
        c.by = c.sinkTargetY
        c.state = 'landed'
      }
      return
    }
    if (c.state !== 'flying') return

    if (c.portalCooldown > 0) {
      c.portalCooldown = Math.max(0, c.portalCooldown - dt)
    }

    const { wallRestitution, jitter } = this.cfg
    const gravity = isRush ? this.cfg.gravity : this.cfg.gravity * this.physMod.gravityScale
    const pegRestitution = isRush ? this.cfg.pegRestitution : this.physMod.pegRestitution
    const wind = isRush ? 0 : this.physMod.crosswindAccel
    const L = this.layout
    const r = L.ballRadius

    c.bvy += gravity * dt
    if (wind !== 0 && c.by >= L.pegFieldTop && c.by <= L.pegFieldBottom) {
      c.bvx += wind * dt
    }
    const sp2 = c.bvx * c.bvx + c.bvy * c.bvy
    if (sp2 < 1600) {
      c.bvx += (c.rng() - 0.5) * 45
      if (c.bvy < 20) c.bvy += 25
    }
    this.clampSpeed(c)
    c.bx += c.bvx * dt
    c.by += c.bvy * dt

    if (!isRush && this.physMod.coreBreakerActive) {
      if (collideBossCore(c, L, r, c.rng, jitter)) {
        if (this.coreFlash < 0.25) {
          this.onCoreHit?.(L.corePos.x, L.corePos.y)
        }
        this.coreFlash = 1.4
      }
    }

    this.collidePegsFor(c, c.rng, r, pegRestitution, jitter, isRush)

    if (
      !isRush &&
      this.physMod.portalActive &&
      c.portalCooldown <= 0 &&
      c.warpsUsed < CONFIG.quantumPortal.maxWarpsPerBall
    ) {
      const warp = tryQuantumPortalWarp(c, L, c.rng)
      if (warp) {
        c.warpsUsed++
        c.portalCooldown = CONFIG.quantumPortal.cooldownSec
        this.portalFlash = 1.2
        c.trailLen = 0
        this.onPortalWarp?.(warp.entryX, warp.entryY, warp.exitX, warp.exitY, c.warpsUsed)
      }
    }

    collideBoardGeometry(c, L, r, wallRestitution)

    const idx = c.trailLen < TRAIL_LEN ? c.trailLen : c.trailLen % TRAIL_LEN
    c.trailX[idx] = c.bx
    c.trailY[idx] = c.by
    c.trailLen++

    if (c.by >= L.lanes.landY) {
      const lane = laneIndexOf(L, c.bx)
      c.landedLane = lane
      c.sinkLane = lane
      c.sinkTargetY = L.lanes.landY + SINK_DEPTH
      c.state = 'sinking'
      c.trailLen = 0
    }
  }

  reset(): void {
    this.state = 'idle'
    this.targetLane = -1
    this.companionTargetLane = -1
    this.landedLane = -1
    this.sinkLane = -1
    this.sinkTargetY = 0
    this.trailLen = 0
    this.landedDispatched = false
    this.primaryWarpsUsed = 0
    this.primaryPortalCooldown = 0
    this.companion = null
    this.physMod = { ...DEFAULT_PHYSICS_MODIFIERS }
  }

  private clampSpeed(b: BallState): void {
    const v2 = b.bvx * b.bvx + b.bvy * b.bvy
    if (v2 > MAX_SPEED * MAX_SPEED) {
      const s = MAX_SPEED / Math.sqrt(v2)
      b.bvx *= s
      b.bvy *= s
    }
  }

  private collidePegsFor(
    b: BallState,
    rng: RNG,
    r: number,
    e: number,
    jitter: number,
    isRush: boolean
  ): void {
    const pegs = this.layout.pegs
    const n = this.layout.pegCount
    for (let i = 0; i < n; i++) {
      const px = pegs[i * 3]
      const py = pegs[i * 3 + 1]
      if (!isRush && this.physMod.coreBreakerActive && isPegClearedByCore(this.layout, px, py)) {
        continue
      }
      const pr = pegs[i * 3 + 2]
      const dx = b.bx - px
      const dy = b.by - py
      const distSq = dx * dx + dy * dy
      const isBumper = this.layout.bumperIndices.indexOf(i) >= 0
      const actualPr = isBumper ? CONFIG.bumpers.radius : pr
      const rr = r + actualPr
      if (distSq >= rr * rr || distSq === 0) continue
      const dist = Math.sqrt(distSq)
      const nx = dx / dist
      const ny = dy / dist
      const push = rr - dist
      b.bx += nx * push
      b.by += ny * push

      const bounceRestitution = isBumper ? CONFIG.bumpers.restitution : e
      const vn = b.bvx * nx + b.bvy * ny
      if (vn < 0) {
        const jx = (rng() * 2 - 1) * jitter
        const jy = (rng() * 2 - 1) * jitter
        b.bvx -= (1 + bounceRestitution) * vn * nx
        b.bvy -= (1 + bounceRestitution) * vn * ny
        b.bvx += jx * Math.abs(vn)
        b.bvy += jy * Math.abs(vn)
        const vn2 = b.bvx * nx + b.bvy * ny
        const MIN_BOUNCE = isBumper ? 80 : 55
        if (vn2 < MIN_BOUNCE) {
          const add = MIN_BOUNCE - vn2
          b.bvx += nx * add
          b.bvy += ny * add
        }
      }
      if (isBumper) {
        if (!isRush && this.pegFlash[i] < 0.2) this.onBumperHit?.(i)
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
          const speed = Math.sqrt(b.bvx * b.bvx + b.bvy * b.bvy)
          this.onPegHit?.(b.bx, b.by, nx, ny, depthRatio, speed, isRush ? -1 : i)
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
    if (this.coreFlash > 0.01) this.coreFlash *= k
    else this.coreFlash = 0
    if (this.portalFlash > 0.01) this.portalFlash *= k
    else this.portalFlash = 0
  }
}
