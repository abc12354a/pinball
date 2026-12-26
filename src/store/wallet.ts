import { CONFIG, getMachineDef, type CardDef, type GadgetId, type MachineId } from '../config/config'
import type { CardRelics, RoundContext, SettleResult } from '../game/core/types'

/**
 * 玩家钱包（纯数据，持久化由 persist.ts 承担）：
 * 弹珠余额、卡包、积分、黑科技道具背包、已解锁机台、累计大奖池、鎏金球充能、20 局冲榜历史与统计。
 */

export interface PlayerStats {
  rounds: number
  wins: number
  totalBet: number
  totalWin: number
  totalCards: number
}

export interface MissionProgress {
  progress: number
  claimed: boolean
}

export interface ArcadeRunRecord {
  id: string
  date: string
  finalBalls: number
  peakBalls: number
  roundsPlayed: number
  wins: number
  grade: 'S+' | 'S' | 'A' | 'B' | 'C'
  machineId: MachineId
}

export interface PlayerState {
  version: 1
  balls: number
  cards: Record<string, number>
  points: number
  gadgets: Partial<Record<GadgetId, number>>
  /** 已解锁机台列表 */
  unlockedMachines: MachineId[]
  /** 当前使用机台 ID */
  activeMachine: MachineId
  /** NO.04 鎏金重球充能进度（0..150） */
  goldenBallCharge: number
  /** NO.07 机械翻牌累计大奖池珠数 */
  jackpotPool: number
  /** NO.18 破核打砖块机：跨局持久 Boss 晶核等级（1..3）与剩余血量 */
  breakerCoreLevel: number
  breakerCoreHp: number
  /** 20 局百珠冲榜挑战赛历史战绩（每机台保留前 5） */
  arcadeRunRecords: ArcadeRunRecord[]
  unlockedSkins: string[]
  activeSkin: string
  dailyMissions: Record<string, MissionProgress>
  achievements: Record<string, MissionProgress>
  lastLoginDate: string
  dailyRescuesLeft: number
  title: string
  stats: PlayerStats
}

/** 计算已点亮稀有图鉴对应的永久被动光环 */
export function getCardRelics(p: Pick<PlayerState, 'cards'>): CardRelics {
  return {
    wideGate: (p.cards['lucky'] ?? 0) > 0,
    fastOverdrive: (p.cards['epic'] ?? 0) > 0,
    koiAura: (p.cards['legend'] ?? 0) > 0
  }
}

export function gradeForRunBalls(finalBalls: number): {
  grade: 'S+' | 'S' | 'A' | 'B' | 'C'
  title: string
} {
  for (const tier of CONFIG.arcadeRun.grades) {
    if (finalBalls >= tier.minBalls) {
      return { grade: tier.grade, title: tier.title }
    }
  }
  return { grade: 'C', title: '见习挑战者' }
}

function getTodayString(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function createPlayer(): PlayerState {
  const initialMissions: Record<string, MissionProgress> = {}
  CONFIG.missions.forEach((m) => {
    initialMissions[m.id] = { progress: m.id === 'daily_login' ? 1 : 0, claimed: false }
  })

  const initialAchievements: Record<string, MissionProgress> = {}
  CONFIG.achievements.forEach((a) => {
    initialAchievements[a.id] = { progress: 0, claimed: false }
  })

  return {
    version: 1,
    balls: CONFIG.wallet.initialBalls,
    cards: {},
    points: CONFIG.wallet.initialPoints,
    gadgets: { ...CONFIG.wallet.initialGadgets },
    unlockedMachines: ['classic'],
    activeMachine: 'classic',
    goldenBallCharge: 0,
    jackpotPool: CONFIG.jackpot.initialBalls,
    breakerCoreLevel: 1,
    breakerCoreHp: CONFIG.coreBreaker.tiers[0].maxHp,
    arcadeRunRecords: [],
    unlockedSkins: ['default'],
    activeSkin: 'default',
    dailyMissions: initialMissions,
    achievements: initialAchievements,
    lastLoginDate: getTodayString(),
    dailyRescuesLeft: CONFIG.rescue.dailyLimit,
    title: '弹珠新秀',
    stats: { rounds: 0, wins: 0, totalBet: 0, totalWin: 0, totalCards: 0 }
  }
}

export function checkDailyReset(p: PlayerState): void {
  const today = getTodayString()
  if (p.lastLoginDate !== today) {
    p.lastLoginDate = today
    p.dailyRescuesLeft = CONFIG.rescue.dailyLimit
    p.dailyMissions = {}
    CONFIG.missions.forEach((m) => {
      p.dailyMissions[m.id] = { progress: m.id === 'daily_login' ? 1 : 0, claimed: false }
    })
  }
}

export function cardDefOf(id: string): CardDef | undefined {
  return CONFIG.cardPool.find((c) => c.id === id)
}

/** 结算入账：退珠 / 止损返还 / 翻倍净奖 / 仅由退珠换算的积分 / 图鉴出卡 / 任务成就 */
export function applySettle(p: PlayerState, r: SettleResult, ctx: RoundContext): void {
  if (r.isDoubleRound) {
    if (r.isWin) {
      p.balls += r.winBalls
      p.stats.totalWin += r.winBalls - (r.doubleStake ?? 0)
      if (r.winPoints && r.winPoints > 0) {
        p.points += r.winPoints
      }
    }
    return
  }

  p.balls += r.winBalls
  if (r.refundedBalls && r.refundedBalls > 0) {
    p.balls += r.refundedBalls
  }
  if (r.winPoints && r.winPoints > 0) {
    p.points += r.winPoints
  }

  p.stats.rounds++
  if (r.isWin) p.stats.wins++
  if (!ctx.isFreeRound) p.stats.totalBet += ctx.betTotal
  p.stats.totalWin += r.winBalls
  p.stats.totalCards += r.cards

  for (const id of r.cardIds) {
    p.cards[id] = (p.cards[id] ?? 0) + 1
  }

  checkDailyReset(p)
  if (!ctx.isFreeRound && p.dailyMissions['daily_bet']) {
    p.dailyMissions['daily_bet'].progress += ctx.betTotal
  }
  if (r.isWin && p.dailyMissions['daily_win']) {
    p.dailyMissions['daily_win'].progress += 1
  }

  if (r.isWin && p.achievements['first_win']) {
    p.achievements['first_win'].progress = 1
  }
  if (ctx.betTotal >= 50 && p.achievements['high_roller']) {
    p.achievements['high_roller'].progress = 50
  }
  if (r.winBalls >= 100 && p.achievements['big_jackpot']) {
    p.achievements['big_jackpot'].progress = Math.max(p.achievements['big_jackpot'].progress, r.winBalls)
  }
  if (ctx.comboCount >= 3 && p.achievements['fever_master']) {
    p.achievements['fever_master'].progress = 3
  }
  if (r.cardIds.includes('legend') && p.achievements['koi_blessing']) {
    p.achievements['koi_blessing'].progress = 1
  }

  if (p.stats.rounds >= 50 || p.points >= 500) {
    p.title = '传奇机皇'
  } else if (p.stats.rounds >= 20 || p.points >= 200) {
    p.title = '黄金机师'
  } else if (p.stats.rounds >= 5 || p.points >= 50) {
    p.title = '熟练机手'
  }
}

export function redeemSustain(p: PlayerState): boolean {
  const have = p.cards['sustain'] ?? 0
  if (have <= 0) return false
  p.cards['sustain'] = have - 1
  p.balls += cardDefOf('sustain')?.redeemBalls ?? 20
  return true
}

export function buyGadget(p: PlayerState, gadgetId: GadgetId): boolean {
  const def = CONFIG.gadgets.find((g) => g.id === gadgetId)
  if (!def || p.points < def.costPoints) return false
  p.points -= def.costPoints
  p.gadgets[gadgetId] = (p.gadgets[gadgetId] ?? 0) + 1
  return true
}

export function consumeGadget(p: PlayerState, gadgetId: GadgetId): boolean {
  const have = p.gadgets[gadgetId] ?? 0
  if (have <= 0) return false
  p.gadgets[gadgetId] = have - 1
  return true
}

export function claimMission(p: PlayerState, id: string): boolean {
  checkDailyReset(p)
  const m = p.dailyMissions[id]
  const def = CONFIG.missions.find((x) => x.id === id)
  if (!m || !def || m.claimed || m.progress < def.target) return false
  m.claimed = true
  p.balls += def.rewardBalls
  p.points += def.rewardPoints
  return true
}

export function claimAchievement(p: PlayerState, id: string): boolean {
  const a = p.achievements[id]
  const def = CONFIG.achievements.find((x) => x.id === id)
  if (!a || !def || a.claimed || a.progress < def.target) return false
  a.claimed = true
  p.balls += def.rewardBalls
  p.points += def.rewardPoints
  return true
}

export function claimRescue(p: PlayerState): boolean {
  checkDailyReset(p)
  if (p.balls > CONFIG.rescue.minBallsTrigger || p.dailyRescuesLeft <= 0) return false
  p.balls += CONFIG.rescue.ballsGiven
  p.dailyRescuesLeft--
  return true
}

export function buySkin(p: PlayerState, skinId: string): boolean {
  const def = CONFIG.shop.skins.find((s) => s.id === skinId)
  if (!def || p.unlockedSkins.includes(skinId)) return false
  if (p.points < def.price) return false
  p.points -= def.price
  p.unlockedSkins.push(skinId)
  p.activeSkin = skinId
  return true
}

export function equipSkin(p: PlayerState, skinId: string): boolean {
  if (!p.unlockedSkins.includes(skinId)) return false
  p.activeSkin = skinId
  return true
}

export function buyBallPack(p: PlayerState, packId: string): boolean {
  const def = CONFIG.shop.packs.find((x) => x.id === packId)
  if (!def || p.points < def.costPoints) return false
  p.points -= def.costPoints
  p.balls += def.balls
  return true
}

export function unlockMachine(p: PlayerState, machineId: MachineId): boolean {
  const def = getMachineDef(machineId)
  if (p.unlockedMachines.includes(machineId)) return false
  if (p.points < def.unlockPoints) return false
  p.points -= def.unlockPoints
  p.unlockedMachines.push(machineId)
  p.activeMachine = machineId
  return true
}

export function selectMachine(p: PlayerState, machineId: MachineId): boolean {
  if (!p.unlockedMachines.includes(machineId)) return false
  p.activeMachine = machineId
  return true
}

export function addBalls(p: PlayerState, n: number): void {
  p.balls += n
}
