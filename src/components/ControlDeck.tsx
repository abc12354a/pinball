import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { CONFIG } from '../config/config'
import type { GameMode, Phase, SettleResult } from '../game/core/types'
import { soundManager } from '../audio/soundManager'
import { BoltIcon, CardsIcon, FlameIcon, SteelBallIcon } from './Icons'

const PHASE_COPY: Record<Phase, string> = {
  IDLE: '待机中 · 可自选筹码或一键开局',
  READY: '已投珠 · 点击开始摇倍数',
  ROLL_MULT: '机械翻页鼓摇倍中…',
  BET_WINDOW: '目标灯已亮 · 可加注或直接发射',
  FIRE: '拉杆 / 按住发射按钮蓄力出球',
  PHYSICS: '真实物理弹跳落道中…',
  SETTLE: '正在结算中奖奖励…',
  BONUS_CHECK: '准备下一局…'
}

export interface ControlDeckProps {
  phase: Phase
  mult: number
  betTotal: number
  windowEndTs: number
  mode: GameMode
  canStart: boolean
  feverActive: boolean
  comboCount: number
  lastSettle: SettleResult | null
  onInsert: (n: number) => void
  onQuickPlay: () => void
  onConfirmBet: () => void
  onToggleMode: (target: GameMode) => void
  onChargeStart: () => void
  onChargeEnd: () => void
  onFire: (power?: number) => void
}

export default function ControlDeck({
  phase,
  mult,
  betTotal,
  windowEndTs,
  mode,
  canStart,
  feverActive,
  comboCount,
  lastSettle,
  onInsert,
  onQuickPlay,
  onConfirmBet,
  onToggleMode,
  onChargeStart,
  onChargeEnd,
  onFire
}: ControlDeckProps) {
  const [windowPct, setWindowPct] = useState(0)
  const [holdingFire, setHoldingFire] = useState(false)
  const holdStartRef = useRef(0)

  useEffect(() => {
    if (phase !== 'BET_WINDOW') {
      setWindowPct(0)
      return
    }
    const update = () => {
      const remain = Math.max(0, windowEndTs - Date.now())
      setWindowPct((remain / CONFIG.bet.windowMs) * 100)
    }
    update()
    const timer = window.setInterval(update, 70)
    return () => window.clearInterval(timer)
  }, [phase, windowEndTs])

  const canInsert = phase === 'IDLE' || phase === 'READY' || phase === 'BET_WINDOW'
  const canSwitchMode = phase === 'IDLE' || phase === 'READY'
  const isFirePhase = phase === 'FIRE' || phase === 'BET_WINDOW'
  const isIdleQuick = phase === 'IDLE' && betTotal === 0
  const remainingMax = Math.max(0, CONFIG.bet.max - betTotal)

  const handleChip = (n: number) => {
    if (!canInsert || remainingMax <= 0) return
    const amount = Math.min(n, remainingMax)
    if (amount <= 0) return
    soundManager.playCoin()
    onInsert(amount)
  }

  const handleHeroPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (!isFirePhase) return
    e.currentTarget.setPointerCapture(e.pointerId)
    holdStartRef.current = Date.now()
    setHoldingFire(true)
    onChargeStart()
  }

  const handleHeroPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!holdingFire) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setHoldingFire(false)
    const heldMs = Date.now() - holdStartRef.current
    if (heldMs < 130) {
      // 轻点快捷标准力道发射
      onFire(0.68)
    } else {
      onChargeEnd()
    }
  }

  const handleHeroClick = () => {
    if (isFirePhase) return
    if (isIdleQuick) {
      onQuickPlay()
      return
    }
    if (canStart) {
      soundManager.playCoin()
      onConfirmBet()
    }
  }

  let heroClass = 'busy'
  let heroLabel = '运行中…'
  if (isFirePhase) {
    heroClass = holdingFire ? 'fire charging' : 'fire'
    heroLabel = holdingFire ? '松手发射母球' : '按住蓄力 / 点按发射'
  } else if (canStart) {
    heroClass = 'start'
    heroLabel = '开始摇倍 · START'
  } else if (isIdleQuick) {
    heroClass = 'quick-play'
    heroLabel = `一键投 ${CONFIG.bet.min} 珠 · 开始`
  } else if (phase === 'IDLE' && betTotal > 0) {
    heroClass = 'busy'
    heroLabel = `还需投 ${Math.max(0, CONFIG.bet.min - betTotal)} 珠开局`
  } else if (phase === 'ROLL_MULT') {
    heroClass = 'busy'
    heroLabel = '翻页鼓摇倍中…'
  }

  const dotClass = isFirePhase ? 'fire' : canStart ? 'ready' : ''

  return (
    <section className="operator-deck" aria-label="机台硬件操作台">
      {/* ── 1. 嵌入式深色 OLED 遥测屏 ── */}
      <div className="oled-screen">
        <div className="oled-header">
          <span className="oled-phase">
            <span className={`oled-dot ${dotClass}`} />
            {PHASE_COPY[phase]}
          </span>
          {feverActive ? (
            <span className="live-chip fever">
              <FlameIcon size={11} /> FEVER +{comboCount}
            </span>
          ) : comboCount > 1 ? (
            <span className="live-chip">
              <BoltIcon size={11} /> ×{comboCount}
            </span>
          ) : null}
        </div>

        <div className="oled-readouts">
          <div className="oled-stat">
            <span className="oled-label">STAKE · 投注</span>
            <div className="oled-num tabular">
              {betTotal}
              <span className="oled-unit">/ {CONFIG.bet.max}</span>
            </div>
          </div>

          <div className="oled-stat align-right">
            <span className="oled-label">MULTIPLIER · 倍数</span>
            <div className={`oled-num tabular ${mult > 0 ? 'amber' : 'dim'}`}>
              {mult > 0 ? `${mult}×` : '—'}
              {mult > 0 && (
                <span className="oled-unit">
                  {(CONFIG.lanes.litPatternByMult[mult]?.length ?? 0) + (feverActive ? 1 : 0)}灯
                </span>
              )}
            </div>
          </div>
        </div>

        {phase === 'BET_WINDOW' && (
          <div className="window-rail" aria-label="加注窗口倒计时">
            <div className="window-fill" style={{ width: `${windowPct}%` }} />
          </div>
        )}

        <div className={`oled-ticker ${lastSettle?.isWin && (phase === 'IDLE' || phase === 'SETTLE') ? 'win' : ''}`}>
          {mult > 0 && (phase === 'BET_WINDOW' || phase === 'FIRE' || phase === 'PHYSICS') ? (
            <span style={{ color: 'var(--marigold-bright)' }}>
              {mode === 'card'
                ? '本局命中将抽取 1–3 张稀有图鉴卡'
                : `本局命中预计退珠 +${betTotal * mult} 颗`}
            </span>
          ) : lastSettle ? (
            lastSettle.isWin ? (
              <span>
                命中亮灯！
                {lastSettle.winBalls > 0 ? ` 退珠 +${lastSettle.winBalls}` : ''}
                {lastSettle.cards > 0 ? ` · 抽卡 ${lastSettle.cards} 张` : ''}
              </span>
            ) : (
              <span>未落入亮灯轨道，再试一局</span>
            )
          ) : (
            <span>纯物理真实弹道 · 零底段跳洞</span>
          )}
        </div>
      </div>

      {/* ── 2. 实体模式拨动开关 ── */}
      <div className="mode-switch-bar" role="radiogroup" aria-label="产出模式切换">
        <button
          id="mode-ball"
          type="button"
          role="radio"
          aria-checked={mode === 'ball'}
          disabled={!canSwitchMode && mode !== 'ball'}
          className={`mode-btn ${mode === 'ball' ? 'selected' : ''}`}
          onClick={() => onToggleMode('ball')}
        >
          <span className="mode-btn-title">
            <SteelBallIcon size={14} /> 弹珠模式
          </span>
          <span className="mode-btn-sub">命中返还 投注×倍数</span>
        </button>

        <button
          id="mode-card"
          type="button"
          role="radio"
          aria-checked={mode === 'card'}
          disabled={!canSwitchMode && mode !== 'card'}
          className={`mode-btn ${mode === 'card' ? 'selected card' : ''}`}
          onClick={() => onToggleMode('card')}
        >
          <span className="mode-btn-title">
            <CardsIcon size={14} /> 卡片模式
          </span>
          <span className="mode-btn-sub">命中率 ×3 · 直接抽卡</span>
        </button>
      </div>

      {/* ── 3. 实体键帽筹码键 ── */}
      <div className="stake-block">
        <div className="hardware-label">
          <span>投珠加注</span>
          <span className="tabular">起投 {CONFIG.bet.min} 颗</span>
        </div>
        <div className="keycap-grid">
          <button
            id="bet-5"
            type="button"
            className="stake-key"
            disabled={!canInsert || remainingMax <= 0}
            onClick={() => handleChip(5)}
          >
            +5
          </button>
          <button
            id="bet-10"
            type="button"
            className="stake-key"
            disabled={!canInsert || remainingMax <= 0}
            onClick={() => handleChip(10)}
          >
            +10
          </button>
          <button
            id="bet-20"
            type="button"
            className="stake-key"
            disabled={!canInsert || remainingMax <= 0}
            onClick={() => handleChip(20)}
          >
            +20
          </button>
          <button
            id="bet-max"
            type="button"
            className="stake-key max-key"
            disabled={!canInsert || remainingMax <= 0}
            onClick={() => handleChip(CONFIG.bet.max)}
          >
            MAX
          </button>
        </div>
      </div>

      {/* ── 4. 主机械拍击大键（支持一键开局 & 长按蓄力发射） ── */}
      <div className="hero-action-group">
        <button
          id="btn-primary-action"
          type="button"
          className={`hero-push-btn ${heroClass}`}
          disabled={heroClass === 'busy'}
          onClick={handleHeroClick}
          onPointerDown={handleHeroPointerDown}
          onPointerUp={handleHeroPointerUp}
          onPointerCancel={handleHeroPointerUp}
        >
          {heroLabel}
        </button>

        <div className="kbd-hints" aria-hidden="true">
          <span className="kbd-item">
            <kbd className="kbd-key">1</kbd>–<kbd className="kbd-key">4</kbd> 投珠
          </span>
          <span className="kbd-item">
            <kbd className="kbd-key">Enter</kbd> 开始
          </span>
          <span className="kbd-item">
            <kbd className="kbd-key">Space</kbd> 蓄力发射
          </span>
        </div>
      </div>
    </section>
  )
}
