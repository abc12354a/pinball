import { CONFIG } from '../../config/config'

/**
 * 钉板布局（纯数据，逻辑坐标，宽 375 基准，高度自适应 480~640）：
 * - 顶部右侧发射口（母球从这里进入钉板）
 * - 中部错排钉阵（9 行，9/8 钉交替）
 * - 底部 12 条落球轨道 + 分道壁 + 落道传感器线
 *
 * 高度参数化：所有 Y 向常量按 k = height/560 等比缩放（X 向不变），
 * 引擎按画布纵横比选高度 → 棋盘宽度撑满屏幕、四周零留白。
 */

export interface BoardLayout {
  width: number
  height: number
  /** 钉子扁平数组 [x, y, r, ...]（Float64Array，零 GC） */
  pegs: Float64Array
  pegCount: number
  ballRadius: number
  /** 钉板左右墙 */
  wallLeft: number
  wallRight: number
  lanes: {
    count: number
    left: number
    width: number
    /** 分道壁顶（进入轨道区，落点在此后钳制） */
    top: number
    /** 传感器线：球心过线即落道 */
    landY: number
  }
  spawn: { x: number; y: number }
  /** 末段引导起始线（最后钉排下方） */
  guideLineY: number
  /** 外分道壁（边缘轨道封口段）：[top, bottom)，之外边缘轨开放 */
  outerDividerTop: number
  outerDividerBottom: number
  /** 钉阵 Y 向范围（碰钉音效的深度比映射用） */
  pegFieldTop: number
  pegFieldBottom: number
  /** 特殊黄金弹性蘑菇钉索引 */
  bumperIndices: number[]
  /** 顶部滑动奖励门（Bonus Gate）所在 Y 坐标 */
  gateY: number
  /** NO.18 破核打砖块机：悬浮 Boss 晶核坐标与半径 */
  corePos: { x: number; y: number; r: number }
  /** NO.21 量子传送门机：左右蓝门入口与顶部橙门出口 */
  portals: {
    entryLeft: { x: number; y: number }
    entryRight: { x: number; y: number }
    exitTop: { x: number; y: number }
  }
}

export function createBoard(
  height: number = CONFIG.board.height,
  bumperIndices: readonly number[] = [40, 42]
): BoardLayout {
  const { width, laneCount } = CONFIG.board
  const h = Math.max(480, Math.min(640, Math.round(height)))
  const k = h / 560 // Y 向缩放系数（基准 560）
  const ballRadius = 10

  const fieldLeft = 24
  const fieldRight = width - 24
  const fieldW = fieldRight - fieldLeft
  const rows = 9
  const pegR = 4
  const outerDividerTop = Math.round(96 * k)
  const outerDividerBottom = Math.round(290 * k)
  const dividerL = fieldLeft + fieldW / laneCount
  const dividerR = fieldRight - fieldW / laneCount
  const funnelPegL = dividerL + pegR + 24
  const funnelPegR = dividerR - pegR - 24
  const fullPegL = fieldLeft + pegR + 24
  const fullPegR = fieldRight - pegR - 24
  const topY = Math.round(128 * k)
  const bottomY = Math.round(444 * k)
  const spacingY = (bottomY - topY) / (rows - 1)

  const pegs: number[] = []
  for (let r = 0; r < rows; r++) {
    const y = topY + spacingY * r
    const inFunnel = y < outerDividerBottom
    const left = inFunnel ? funnelPegL : fullPegL
    const right = inFunnel ? funnelPegR : fullPegR
    const wide = r % 2 === 0
    const n = wide ? 8 : 7
    const spacingX = (right - left) / (n - 1)
    for (let i = 0; i < n; i++) {
      const x = left + spacingX * i
      pegs.push(x, y, pegR)
    }
  }

  const laneTop = bottomY + Math.round(36 * k)
  const landY = laneTop + Math.round(44 * k)
  const validBumpers = bumperIndices.filter((idx) => idx >= 0 && idx < pegs.length / 3)
  const coreY = Math.round(topY + (bottomY - topY) * 0.3125)

  return {
    width,
    height: h,
    pegs: new Float64Array(pegs),
    pegCount: pegs.length / 3,
    ballRadius,
    wallLeft: fieldLeft,
    wallRight: fieldRight,
    lanes: {
      count: laneCount,
      left: fieldLeft,
      width: fieldW / laneCount,
      top: laneTop,
      landY
    },
    spawn: { x: width - 36, y: 50 },
    guideLineY: bottomY - Math.round(6 * k),
    outerDividerTop,
    outerDividerBottom,
    pegFieldTop: topY,
    pegFieldBottom: bottomY,
    bumperIndices: validBumpers,
    gateY: Math.round((outerDividerTop + topY) * 0.5) - 6,
    corePos: { x: width * 0.5, y: coreY, r: CONFIG.coreBreaker.radius },
    portals: {
      entryLeft: { x: fieldLeft + 74, y: bottomY - Math.round(18 * k) },
      entryRight: { x: fieldRight - 74, y: bottomY - Math.round(18 * k) },
      exitTop: { x: width * 0.5, y: topY - Math.round(2 * k) }
    }
  }
}

/** x 坐标 → 轨道索引（越界钳到边缘轨） */
export function laneIndexOf(layout: BoardLayout, x: number): number {
  const { left, width, count } = layout.lanes
  const lane = Math.floor((x - left) / width)
  return Math.max(0, Math.min(count - 1, lane))
}

/** 轨道索引 → 轨道中心 x */
export function laneCenterX(layout: BoardLayout, lane: number): number {
  return layout.lanes.left + layout.lanes.width * (lane + 0.5)
}
