import type { GadgetId, MachineId, ModifierId } from '../../config/config'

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

/** 点亮稀有图鉴后生效的永久被动光环 */
export interface CardRelics {
  /** R 四叶幸运卡：顶部奖励门加宽 +15% */
  wideGate: boolean
  /** SR 鎏金稀有卡：弹跳钉充能减 1（4 撞即喷泉） */
  fastOverdrive: boolean
  /** SSR 御守锦鲤卡：中奖退珠永久 +5% & 锦鲤金边 */
  koiAura: boolean
}

export interface SettleResult {
  isWin: boolean
  winBalls: number
  winPoints?: number
  totalPoints?: number
  refundedBalls?: number
  doubleHit?: boolean
  /** 是否为 NO.04 鎏金重球 1.5× 暴击命中 */
  goldenBallHit?: boolean
  /** NO.07 机械累计大奖池爆池珠数 */
  jackpotWon?: number
  /** NO.09 / NO.13 赏金电弧钉三连撞过载奖励 */
  bountyComboTriggered?: boolean
  /** 本局是否触发 NO.04 FEVER 十连珠狂潮 */
  feverRushTriggered?: boolean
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
  /** 本局摇出的基础倍数（不含奖励门加成，用于判断单灯高倍奖池） */
  baseMult: number
  litLanes: number[]
  targetLane: number
  companionTargetLane: number
  isWin: boolean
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
  /** NO.04 鎏金重球：本局是否为炽金重球发射 */
  isGoldenBall: boolean
  /** NO.13 命运改装机：本局翻出的随机 Roguelike 词条 */
  activeModifier: ModifierId | null
  /** NO.09 / NO.13：本局通电的赏金电弧钉索引与已撞击索引 */
  bountyPegIndices: number[]
  bountyPegHits: number[]
  /** 本局穿过滑动奖励门的次数 */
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
  | { t: 'BOUNTY_PEG_HIT'; pegIndex: number }
  | { t: 'CONFIRM_BET' }
  | { t: 'WINDOW_TIMEOUT' }
  | { t: 'CHARGE_START' }
  | { t: 'CHARGE_END'; power: number }
  | { t: 'BUMPER_HIT'; index: number }
  | { t: 'LANDED'; lane: number; companionLane?: number }
  | { t: 'SETTLE_DONE' }
