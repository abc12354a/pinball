import { useSyncExternalStore } from 'react'
import { CONFIG, type GadgetId, type MachineId } from '../config/config'
import type { StateMachine } from '../game/core/stateMachine'
import type { RoundContext, SettleResult } from '../game/core/types'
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
  redeemSustain,
  selectMachine,
  unlockMachine,
  type PlayerState
} from './wallet'
import { loadPlayer, savePlayer } from './persist'

/**
 * GameStore —— 钱包/道具/模式/持久化的单一出口，桥接状态机 ↔ React。
 */

export interface GameSnapshot {
  version: number
  player: PlayerState
}

export class GameStore {
  player: PlayerState
  private sm: StateMachine | null = null
  private listeners: (() => void)[] = []
  private snap: GameSnapshot
  private snapVersion = 0

  constructor(initial?: PlayerState) {
    this.player = initial ?? loadPlayer()
    this.snap = { version: 0, player: this.player }
  }

  attach(sm: StateMachine): () => void {
    this.sm = sm
    return () => {
      if (this.sm === sm) this.sm = null
    }
  }

  handleSettle = (r: SettleResult, ctx: RoundContext): void => {
    applySettle(this.player, r, ctx)
    this.commit()
  }

  handleBumperReward = (balls: number): void => {
    this.player.balls += balls
    this.commit()
  }

  /** 充能满格弹珠喷泉：按获得的喷泉弹珠数同步换算积分 */
  handleBumperOverdrive = (balls: number): number => {
    const pts = Math.floor(balls / CONFIG.card.ballWinPointsDivisor)
    this.player.balls += balls
    if (pts > 0) this.player.points += pts
    this.commit()
    return pts
  }

  insert(n: number): { ok: boolean; reason?: string } {
    if (this.sm?.ctx.isFreeRound || this.sm?.ctx.isDoubleRound) {
      return { ok: false, reason: '特殊回合无需额外投珠' }
    }
    if (this.player.balls < n) return { ok: false, reason: '弹珠不足，可前往补给站领取' }
    const betTotal = this.sm?.ctx.betTotal ?? 0
    if (betTotal + n > CONFIG.bet.max) return { ok: false, reason: `单局上限 ${CONFIG.bet.max} 颗` }
    if (this.sm) this.sm.dispatch({ t: 'INSERT', n })
    this.player.balls -= n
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
    if (stake <= 0 || this.player.balls < stake) {
      return { ok: false, reason: '弹珠不足，无法押注翻倍' }
    }
    this.player.balls -= stake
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
    if ((this.player.gadgets[gadgetId] ?? 0) <= 0) {
      return { ok: false, reason: '道具库存不足，可在积分黑市购买' }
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
    consumeGadget(this.player, gadgetId)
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
    this.sm?.dispatch({ t: 'SET_MACHINE', machineId })
    this.commit()
    return { ok: true }
  }

  refill(n = 100): void {
    this.player.balls += n
    this.commit()
  }

  reset(): void {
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
    this.snap = { version: this.snapVersion, player: this.player }
    for (let i = 0; i < this.listeners.length; i++) this.listeners[i]()
  }
}

export function useGameStore(store: GameStore): GameSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
