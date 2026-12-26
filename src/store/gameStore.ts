import { useSyncExternalStore } from 'react'
import { CONFIG, getMachineDef, type GadgetId, type MachineId } from '../config/config'
import type { StateMachine } from '../game/core/stateMachine'
import type { CardRelics, RoundContext, SettleResult } from '../game/core/types'
import {
  applySettle,
  buyBallPack,
  buyGadget,
  buySkin,
  claimAchievement,
  claimMission,
  claimRescue,
  consumeGadget,
  createPlayer,
  equipSkin,
  getCardRelics,
  gradeForRunBalls,
  redeemSustain,
  selectMachine,
  unlockMachine,
  type ArcadeRunRecord,
  type PlayerState
} from './wallet'
import { loadPlayer, savePlayer } from './persist'

/**
 * GameStore —— 钱包 / 道具 / 4 大机台专属状态 / 20 局冲榜沙盒 / 持久化的单一出口。
 */

export interface ArcadeRunState {
  balls: number
  peakBalls: number
  roundsPlayed: number
  maxRounds: number
  wins: number
  gadgets: Partial<Record<GadgetId, number>>
  machineId: MachineId
  breakerCoreLevel: number
  breakerCoreHp: number
  finished: boolean
  lastRecord: ArcadeRunRecord | null
}

export interface CoreHitOutcome {
  shardBalls: number
  shattered: boolean
  shatterBalls: number
  shatterPoints: number
  shatteredTierName: string
  guaranteedCardId: string | null
  nextLevel: number
  nextHp: number
  nextMaxHp: number
}

export interface GameSnapshot {
  version: number
  player: PlayerState
  activeRun: ArcadeRunState | null
}

export class GameStore {
  player: PlayerState
  activeRun: ArcadeRunState | null = null
  private sm: StateMachine | null = null
  private listeners: (() => void)[] = []
  private snap: GameSnapshot
  private snapVersion = 0

  constructor(initial?: PlayerState) {
    this.player = initial ?? loadPlayer()
    this.snap = { version: 0, player: this.player, activeRun: null }
  }

  attach(sm: StateMachine): () => void {
    this.sm = sm
    return () => {
      if (this.sm === sm) this.sm = null
    }
  }

  get relics(): CardRelics {
    return getCardRelics(this.player)
  }

  get isGoldenBallReady(): boolean {
    return this.player.goldenBallCharge >= CONFIG.goldenBall.chargeTarget
  }

  get effectiveBalls(): number {
    return this.activeRun && !this.activeRun.finished ? this.activeRun.balls : this.player.balls
  }

  get effectiveGadgets(): Partial<Record<GadgetId, number>> {
    return this.activeRun && !this.activeRun.finished
      ? this.activeRun.gadgets
      : this.player.gadgets
  }

  get effectiveCoreState(): { level: number; hp: number; maxHp: number; name: string } {
    const inRun = Boolean(this.activeRun && !this.activeRun.finished)
    const level = inRun && this.activeRun ? this.activeRun.breakerCoreLevel : this.player.breakerCoreLevel
    const tier =
      CONFIG.coreBreaker.tiers.find((t) => t.level === level) ?? CONFIG.coreBreaker.tiers[0]
    const rawHp = inRun && this.activeRun ? this.activeRun.breakerCoreHp : this.player.breakerCoreHp
    return {
      level: tier.level,
      hp: Math.max(1, Math.min(tier.maxHp, rawHp)),
      maxHp: tier.maxHp,
      name: tier.name
    }
  }

  /** 启动 20 局百珠冲榜挑战赛（独立沙盒，不影响主钱包弹珠与积分） */
  startArcadeRun(): { ok: boolean; reason?: string } {
    if (this.sm && this.sm.phase !== 'IDLE') {
      return { ok: false, reason: '请完成当前回合后再进入冲榜挑战赛' }
    }
    this.activeRun = {
      balls: CONFIG.arcadeRun.startBalls,
      peakBalls: CONFIG.arcadeRun.startBalls,
      roundsPlayed: 0,
      maxRounds: CONFIG.arcadeRun.maxRounds,
      wins: 0,
      gadgets: { ...CONFIG.arcadeRun.starterGadgets },
      machineId: this.player.activeMachine,
      breakerCoreLevel: 1,
      breakerCoreHp: CONFIG.coreBreaker.tiers[0].maxHp,
      finished: false,
      lastRecord: null
    }
    this.sm?.resetSessionState()
    this.commit()
    return { ok: true }
  }

  /** 退出/结束 20 局冲榜赛，回到常规模式 */
  exitArcadeRun(): void {
    this.activeRun = null
    this.sm?.resetSessionState()
    this.commit()
  }

  private finalizeRunIfNeeded(): void {
    const run = this.activeRun
    if (!run || run.finished) return
    if (run.roundsPlayed >= run.maxRounds || run.balls < CONFIG.bet.min) {
      run.finished = true
      const { grade } = gradeForRunBalls(run.balls)
      const d = new Date()
      const dateStr = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      const rec: ArcadeRunRecord = {
        id: `${Date.now()}`,
        date: dateStr,
        finalBalls: run.balls,
        peakBalls: run.peakBalls,
        roundsPlayed: run.roundsPlayed,
        wins: run.wins,
        grade,
        machineId: this.player.activeMachine
      }
      run.lastRecord = rec
      const sameMachine = [...this.player.arcadeRunRecords.filter((r) => r.machineId === rec.machineId), rec]
        .sort((a, b) => b.finalBalls - a.finalBalls)
        .slice(0, 5)
      const otherMachines = this.player.arcadeRunRecords.filter((r) => r.machineId !== rec.machineId)
      this.player.arcadeRunRecords = [...sameMachine, ...otherMachines].sort(
        (a, b) => b.finalBalls - a.finalBalls
      )
    }
  }

  handleSettle = (r: SettleResult, ctx: RoundContext): void => {
    const run = this.activeRun
    if (run && !run.finished) {
      if (r.isDoubleRound) {
        if (r.isWin) {
          run.balls += r.winBalls
          if (run.balls > run.peakBalls) run.peakBalls = run.balls
        }
      } else {
        run.roundsPlayed++
        if (r.isWin) run.wins++
        run.balls += r.winBalls
        if (r.refundedBalls && r.refundedBalls > 0) run.balls += r.refundedBalls
        if (run.balls > run.peakBalls) run.peakBalls = run.balls
        if (ctx.isGoldenBall) this.player.goldenBallCharge = 0
        if (r.jackpotWon && r.jackpotWon > 0) {
          this.player.jackpotPool = CONFIG.jackpot.initialBalls
        }
      }
      this.finalizeRunIfNeeded()
      this.commit()
      return
    }

    // 常规模式入账
    if (ctx.isGoldenBall) {
      this.player.goldenBallCharge = 0
    }
    if (r.jackpotWon && r.jackpotWon > 0) {
      this.player.jackpotPool = CONFIG.jackpot.initialBalls
    }
    applySettle(this.player, r, ctx)
    this.commit()
  }

  handleBumperReward = (balls: number): void => {
    const run = this.activeRun
    if (run && !run.finished) {
      run.balls += balls
      if (run.balls > run.peakBalls) run.peakBalls = run.balls
      this.commit()
      return
    }
    this.player.balls += balls
    this.commit()
  }

  /** 充能满格弹珠喷泉 / FEVER 十连珠狂潮结算：按获得弹珠数同步换算积分 */
  handleBumperOverdrive = (balls: number): number => {
    const run = this.activeRun
    if (run && !run.finished) {
      run.balls += balls
      if (run.balls > run.peakBalls) run.peakBalls = run.balls
      this.commit()
      return 0
    }
    const pts = Math.floor(balls / CONFIG.card.ballWinPointsDivisor)
    this.player.balls += balls
    if (pts > 0) this.player.points += pts
    this.commit()
    return pts
  }

  /** NO.18 破核打砖块机：钢珠撞击跨局 Boss 能量晶核，扣血掉碎片并在归零时引爆破核爆仓 */
  handleCoreHit = (): CoreHitOutcome => {
    const run = this.activeRun
    const inRun = Boolean(run && !run.finished)
    const curLevel = inRun && run ? run.breakerCoreLevel : this.player.breakerCoreLevel
    const tiers = CONFIG.coreBreaker.tiers
    const tierIdx = Math.max(0, tiers.findIndex((t) => t.level === curLevel))
    const tier = tiers[tierIdx] ?? tiers[0]
    const curHp = inRun && run ? run.breakerCoreHp : this.player.breakerCoreHp

    const shardBalls = CONFIG.coreBreaker.hitShardBalls
    const nextHpRaw = curHp - 1

    if (nextHpRaw > 0) {
      if (inRun && run) {
        run.breakerCoreHp = nextHpRaw
        run.balls += shardBalls
        if (run.balls > run.peakBalls) run.peakBalls = run.balls
      } else {
        this.player.breakerCoreHp = nextHpRaw
        this.player.balls += shardBalls
      }
      this.commit()
      return {
        shardBalls,
        shattered: false,
        shatterBalls: 0,
        shatterPoints: 0,
        shatteredTierName: tier.name,
        guaranteedCardId: null,
        nextLevel: tier.level,
        nextHp: nextHpRaw,
        nextMaxHp: tier.maxHp
      }
    }

    // 核心碎裂爆仓！升级到下一阶晶核（Lv.1 → Lv.2 → Lv.3 → Lv.1 循环）
    const nextTier = tiers[(tierIdx + 1) % tiers.length]
    const totalAward = shardBalls + tier.shatterBalls
    let shatterPoints = 0
    let guaranteedCardId: string | null = null

    if (inRun && run) {
      run.breakerCoreLevel = nextTier.level
      run.breakerCoreHp = nextTier.maxHp
      run.balls += totalAward
      if (run.balls > run.peakBalls) run.peakBalls = run.balls
    } else {
      this.player.breakerCoreLevel = nextTier.level
      this.player.breakerCoreHp = nextTier.maxHp
      this.player.balls += totalAward
      shatterPoints = Math.floor(tier.shatterBalls / CONFIG.card.ballWinPointsDivisor)
      if (shatterPoints > 0) this.player.points += shatterPoints
      if (tier.guaranteedCard) {
        // Lv.3 Boss 核破核保底随机赠 1 张图鉴卡（走稀有权重）
        const pool = CONFIG.cardPool
        const totalW = pool.reduce((s, c) => s + c.weight, 0)
        let r = Math.random() * totalW
        let chosen = pool[0]
        for (const c of pool) {
          r -= c.weight
          if (r <= 0) {
            chosen = c
            break
          }
        }
        guaranteedCardId = chosen.id
        this.player.cards[chosen.id] = (this.player.cards[chosen.id] ?? 0) + 1
        this.player.stats.totalCards++
      }
    }
    this.commit()
    return {
      shardBalls,
      shattered: true,
      shatterBalls: tier.shatterBalls,
      shatterPoints,
      shatteredTierName: tier.name,
      guaranteedCardId,
      nextLevel: nextTier.level,
      nextHp: nextTier.maxHp,
      nextMaxHp: nextTier.maxHp
    }
  }

  insert(n: number): { ok: boolean; reason?: string } {
    if (this.sm?.ctx.isFreeRound || this.sm?.ctx.isDoubleRound) {
      return { ok: false, reason: '特殊回合无需额外投珠' }
    }
    const run = this.activeRun
    const availBalls = run && !run.finished ? run.balls : this.player.balls
    if (availBalls < n) {
      return {
        ok: false,
        reason: run ? '冲榜弹珠不足' : '弹珠不足，可前往补给站领取'
      }
    }
    const betTotal = this.sm?.ctx.betTotal ?? 0
    if (betTotal + n > CONFIG.bet.max) return { ok: false, reason: `单局上限 ${CONFIG.bet.max} 颗` }
    if (this.sm) this.sm.dispatch({ t: 'INSERT', n })

    if (run && !run.finished) {
      run.balls -= n
    } else {
      this.player.balls -= n
    }

    // NO.04 鎏金重球充能：累计投珠充能
    const machine = getMachineDef(this.player.activeMachine)
    if (machine.signatureFeature === 'golden_rush') {
      this.player.goldenBallCharge = Math.min(
        CONFIG.goldenBall.chargeTarget,
        this.player.goldenBallCharge + n
      )
    }
    // NO.07 机械翻牌 JACKPOT 大奖池：每局投注 8% 注入全局奖池（至少 +1 珠）
    if (machine.signatureFeature === 'jackpot') {
      const add = Math.max(1, Math.round(n * CONFIG.jackpot.contributionRate))
      this.player.jackpotPool = Math.min(CONFIG.jackpot.maxBalls, this.player.jackpotPool + add)
    }

    this.commit()
    return { ok: true }
  }

  /** 启动连黑触发的免费盲盒局（0 成本开局） */
  startFreeRound(bet: number): boolean {
    if (!this.sm || this.sm.phase !== 'IDLE') return false
    this.sm.dispatch({ t: 'START_FREE_ROUND', bet })
    return true
  }

  /** 启动中奖后翻倍博弈（扣除刚才赢得的奖金押入闪电决胜球） */
  startDoubleChallenge(stake: number): { ok: boolean; reason?: string } {
    if (!this.sm || this.sm.phase !== 'IDLE') {
      return { ok: false, reason: '当前状态无法发起翻倍挑战' }
    }
    const run = this.activeRun
    const avail = run && !run.finished ? run.balls : this.player.balls
    if (stake <= 0 || avail < stake) {
      return { ok: false, reason: '弹珠不足，无法押注翻倍' }
    }
    if (run && !run.finished) {
      run.balls -= stake
    } else {
      this.player.balls -= stake
    }
    this.commit()
    this.sm.dispatch({ t: 'START_DOUBLE_ROUND', stake })
    return { ok: true }
  }

  /** 购买黑科技作弊道具 */
  buyGadget(gadgetId: GadgetId): boolean {
    const ok = buyGadget(this.player, gadgetId)
    if (ok) this.commit()
    return ok
  }

  /** 在当前回合激活黑科技道具（先校验状态机可适用，再扣减背包） */
  useGadget(gadgetId: GadgetId): { ok: boolean; reason?: string } {
    if (!this.sm) return { ok: false, reason: '机台未就绪' }
    const def = CONFIG.gadgets.find((g) => g.id === gadgetId)
    if (!def) return { ok: false, reason: '未知道具' }
    if (this.sm.ctx.isDoubleRound) {
      return { ok: false, reason: '翻倍决胜局禁止使用道具' }
    }
    const bag = this.effectiveGadgets
    if ((bag[gadgetId] ?? 0) <= 0) {
      return {
        ok: false,
        reason: this.activeRun ? '冲榜赛该道具已用完' : '道具库存不足，可在积分黑市购买'
      }
    }
    if (!def.usablePhases.includes(this.sm.phase as 'READY' | 'BET_WINDOW' | 'FIRE')) {
      return { ok: false, reason: `请于「${def.timing}」激活此道具` }
    }
    if (gadgetId !== 'reroll_mult' && this.sm.ctx.activeGadgets.includes(gadgetId)) {
      return { ok: false, reason: '本局已激活该道具' }
    }
    if (gadgetId === 'extra_lamp' && this.sm.ctx.litLanes.length >= CONFIG.board.laneCount) {
      return { ok: false, reason: '所有轨道灯已全部点亮' }
    }
    this.sm.dispatch({ t: 'APPLY_GADGET', gadget: gadgetId })
    if (this.activeRun && !this.activeRun.finished) {
      this.activeRun.gadgets[gadgetId] = (this.activeRun.gadgets[gadgetId] ?? 1) - 1
    } else {
      consumeGadget(this.player, gadgetId)
    }
    this.commit()
    return { ok: true }
  }

  redeem(): boolean {
    const ok = redeemSustain(this.player)
    if (ok) this.commit()
    return ok
  }

  claimMission(id: string): boolean {
    const ok = claimMission(this.player, id)
    if (ok) this.commit()
    return ok
  }

  claimAchievement(id: string): boolean {
    const ok = claimAchievement(this.player, id)
    if (ok) this.commit()
    return ok
  }

  claimRescue(): boolean {
    if (this.activeRun && !this.activeRun.finished) return false
    const ok = claimRescue(this.player)
    if (ok) this.commit()
    return ok
  }

  buySkin(skinId: string): boolean {
    const ok = buySkin(this.player, skinId)
    if (ok) this.commit()
    return ok
  }

  equipSkin(skinId: string): boolean {
    const ok = equipSkin(this.player, skinId)
    if (ok) this.commit()
    return ok
  }

  buyBallPack(packId: string): boolean {
    const ok = buyBallPack(this.player, packId)
    if (ok) this.commit()
    return ok
  }

  unlockMachine(machineId: MachineId): { ok: boolean; reason?: string } {
    if (this.sm && this.sm.phase !== 'IDLE') {
      return { ok: false, reason: '请完成本局后再解锁切换机台' }
    }
    const ok = unlockMachine(this.player, machineId)
    if (!ok) return { ok: false, reason: '积分不足或已拥有该机台' }
    this.sm?.dispatch({ t: 'SET_MACHINE', machineId })
    this.commit()
    return { ok: true }
  }

  switchMachine(machineId: MachineId): { ok: boolean; reason?: string } {
    if (this.sm && this.sm.phase !== 'IDLE') {
      return { ok: false, reason: '请完成本局后再切换机台' }
    }
    const ok = selectMachine(this.player, machineId)
    if (!ok) return { ok: false, reason: '请先使用积分解锁该机台' }
    if (this.activeRun && !this.activeRun.finished) {
      this.activeRun.machineId = machineId
    }
    this.sm?.dispatch({ t: 'SET_MACHINE', machineId })
    this.commit()
    return { ok: true }
  }

  refill(n = 100): void {
    this.player.balls += n
    this.commit()
  }

  reset(): void {
    this.activeRun = null
    this.player = createPlayer()
    this.commit()
  }

  getSnapshot = (): GameSnapshot => this.snap

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.push(fn)
    return () => {
      const i = this.listeners.indexOf(fn)
      if (i >= 0) this.listeners.splice(i, 1)
    }
  }

  private commit(): void {
    savePlayer(this.player)
    this.snapVersion++
    this.snap = {
      version: this.snapVersion,
      player: this.player,
      activeRun: this.activeRun ? { ...this.activeRun, gadgets: { ...this.activeRun.gadgets } } : null
    }
    for (let i = 0; i < this.listeners.length; i++) this.listeners[i]()
  }
}

export function useGameStore(store: GameStore): GameSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
