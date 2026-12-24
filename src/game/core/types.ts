import type { GadgetId, MachineId } from '../../config/config'

/** 游戏阶段状态机 */
export type Phase =
  | 'IDLE'
  | 'READY'
  | 'ROLL_MULT'
  | 'BET_WINDOW'
  | 'FIRE'
  | 'PHYSICS'
  | 'SETTLE'
  | 'BONUS_CHECK'

/** 产出模式：弹珠（退珠）⇄ 卡片（直接抽卡） */
export type GameMode = 'ball' | 'card'

export interface SettleResult {
  isWin: boolean
  winBalls: number
  winPoints?: number
  totalPoints?: number
  refundedBalls?: number
  doubleHit?: boolean
  /** 是否触发 NO.09 集卡专机翡翠抽卡槽保底奖励 */
  collectorSlotHit?: boolean
  /** 本局是否穿过顶部滑动奖励门（Bonus Gate） */
  bonusGateTriggered?: boolean
  isDoubleRound?: boolean
  doubleStake?: number
  cards: number
  cardIds: string[]
}

/** 一局上下文 */
export interface RoundContext {
  /** 当前所在机台型号 */
  machineId: MachineId
  betTotal: number
  mult: number
  litLanes: number[]
  targetLane: number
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
  lossStreak: number
  isFreeRound: boolean
  overloadTriggered: boolean
  isDoubleRound: boolean
  doubleStake: number
  /** 本局穿过滑动奖励门的次数（单球或双球各可触发一次） */
  gateHits: number
  activeGadgets: GadgetId[]
  bumperCharge: number
  bumperHits: number
  roundSeq: number
}

export type GameEvent =
  | { t: 'INSERT'; n: number }
  | { t: 'SET_MACHINE'; machineId: MachineId }
  | { t: 'START_FREE_ROUND'; bet: number }
  | { t: 'START_DOUBLE_ROUND'; stake: number }
  | { t: 'APPLY_GADGET'; gadget: GadgetId }
  | { t: 'GATE_HIT' }
  | { t: 'CONFIRM_BET' }
  | { t: 'WINDOW_TIMEOUT' }
  | { t: 'CHARGE_START' }
  | { t: 'CHARGE_END'; power: number }
  | { t: 'BUMPER_HIT'; index: number }
  | { t: 'LANDED'; lane: number; companionLane?: number }
  | { t: 'SETTLE_DONE' }
