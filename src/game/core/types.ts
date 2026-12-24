import type { GadgetId } from '../../config/config'

/** 游戏阶段状态机 */
export type Phase =
  | 'IDLE' // 待机/投珠
  | 'READY' // ≥5 珠，可按开始
  | 'ROLL_MULT' // 倍数滚动动画
  | 'BET_WINDOW' // 亮灯 + 加注倒计时
  | 'FIRE' // 拉杆蓄力/发射
  | 'PHYSICS' // 钉板滚动（100% 真实物理弹道）
  | 'SETTLE' // 落道判定 → 退珠/出卡结算动画
  | 'BONUS_CHECK' // 结算后的瞬时过渡

/** 产出模式：弹珠（退珠）⇄ 卡片（直接抽卡） */
export type GameMode = 'ball' | 'card'

export interface SettleResult {
  isWin: boolean
  /** 中奖退珠数（含本金与连击/双星暴击；或止损返还） */
  winBalls: number
  /** 本局直接获得的积分（命中基础分 / 参与保底分；不含卡面附加分） */
  winPoints?: number
  /** 本局总获得积分（直接积分 + 抽到所有卡片的积分之和，供 UI 展示） */
  totalPoints?: number
  /** 未中奖时触发止损保险丝返还的弹珠数 */
  refundedBalls?: number
  /** 双球模式同时命中两盏灯触发暴击 */
  doubleHit?: boolean
  /** 是否为翻倍博弈决胜球结果 */
  isDoubleRound?: boolean
  /** 翻倍博弈中扣除/结算的本金增量标识 */
  doubleStake?: number
  /** 出卡数 */
  cards: number
  /** 抽到的卡面 ID 列表 */
  cardIds: string[]
}

/** 一局上下文 */
export interface RoundContext {
  betTotal: number
  mult: number
  litLanes: number[]
  targetLane: number
  /** 双球模式副球目标轨道，-1 = 无副球 */
  companionTargetLane: number
  isWin: boolean
  mode: GameMode
  charging: boolean
  chargeStartTs: number
  rollEndTs: number
  windowEndTs: number
  physicsStartTs: number
  settleStartTs: number
  lastSettle: SettleResult | null
  comboCount: number
  feverActive: boolean
  /** 连续未中局数（用于触发老板暗箱免费盲盒局） */
  lossStreak: number
  /** 本局是否为免费盲盒奇遇局 */
  isFreeRound: boolean
  /** 本局是否触发了高倍电路过载加灯 */
  overloadTriggered: boolean
  /** 本局是否为中奖后的翻倍博弈闪电局 */
  isDoubleRound: boolean
  /** 翻倍博弈押注的奖金基数 */
  doubleStake: number
  /** 本局激活的黑科技道具列表 */
  activeGadgets: GadgetId[]
  /** 黄金蘑菇钉充能计数 (0..chargeTarget-1) */
  bumperCharge: number
  bumperHits: number
  roundSeq: number
}

export type GameEvent =
  | { t: 'INSERT'; n: number }
  | { t: 'START_FREE_ROUND'; bet: number }
  | { t: 'START_DOUBLE_ROUND'; stake: number }
  | { t: 'APPLY_GADGET'; gadget: GadgetId }
  | { t: 'CONFIRM_BET' }
  | { t: 'WINDOW_TIMEOUT' }
  | { t: 'CHARGE_START' }
  | { t: 'CHARGE_END'; power: number }
  | { t: 'BUMPER_HIT'; index: number }
  | { t: 'LANDED'; lane: number; companionLane?: number }
  | { t: 'SETTLE_DONE' }
