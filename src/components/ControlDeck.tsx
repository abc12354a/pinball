import { useEffect, useState } from 'react'
import { CONFIG } from '../config/config'
import type { GameMode, Phase, SettleResult } from '../game/core/types'
import { soundManager } from '../audio/soundManager'
import { BoltIcon, CardsIcon, FlameIcon, SteelBallIcon } from './Icons'

const PHASE_COPY: Record<Phase, string> = {
  IDLE: '投入至少 5 颗弹珠开局',
  READY: '已就绪 · 按下开始摇倍数',
  ROLL_MULT: '倍数翻页鼓滚动中…',
  BET_WINDOW: '目标灯已亮 · 可继续加注或直接发射',
  FIRE: '下拉右侧拉杆 / 按住画布或空格发射',
  PHYSICS: '母球撞击钉阵落道中…',
  SETTLE: '正在结算奖励…',
  BONUS_CHECK: '回合整理中…'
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
  onConfirmBet: () => void
  onToggleMode: (target: GameMode) => void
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
  onConfirmBet,
  onToggleMode,
  onFire
}: ControlDeckProps) {
  const [windowPct, setWindowPct] = useState(0)

  // BET_WINDOW 6s 倒计时平滑进度条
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
    const timer = window.setInterval(update, 80)
    return () => window.clearInterval(timer)
  }, [phase, windowEndTs])

  const canInsert = phase === 'IDLE' || phase === 'READY' || phase === 'BET_WINDOW'
  const canSwitchMode = phase === 'IDLE' || phase === 'READY'
  const isFirePhase = phase === 'FIRE' || phase === 'BET_WINDOW'
  const remainingMax = Math.max(0, CONFIG.bet.max - betTotal)

  const handleChip = (n: number) => {
    if (!canInsert || remainingMax <= 0) return
    const amount = Math.min(n, remainingMax)
    if (amount <= 0) return
    soundManager.playCoin()
    onInsert(amount)
  }

  const handlePrimary = () => {
    if (isFirePhase) {
      onFire(0.68)
      return
    }
    if (canStart) {
      soundManager.playCoin()
      onConfirmBet()
    }
  }

  const triggerVariant = isFirePhase ? 'fire' : canStart ? 'ready' : 'idle'
  const triggerLabel = isFirePhase
    ? '发射母球 · FIRE'
    : canStart
      ? '开始摇倍 · START'
      : phase === 'IDLE'
        ? '请先投珠 (≥5 颗)'
        : phase === 'ROLL_MULT'
          ? '摇倍中…'
          : '运行中…'

  const dotClass = isFirePhase ? 'active' : canStart ? 'jade' : ''

  return (
    <section className="operator-deck" aria-label="机台操作面板">
      {/* ── 1. 实时局势遥测舱 ── */}
      <div className="telemetry-bay">
        <div className="telemetry-top">
          <span className="phase-label">
            <span className={`phase-dot ${dotClass}`} />
            {PHASE_COPY[phase]}
          </span>
          {feverActive ? (
            <span className="live-chip fever">
              <FlameIcon size={12} /> FEVER +{comboCount}
            </span>
          ) : comboCount > 1 ? (
            <span className="live-chip">
              <BoltIcon size={12} /> COMBO ×{comboCount}
            </span>
          ) : null}
        </div>

        <div className="telemetry-metrics">
          <div className="metric-cell">
            <span className="metric-key">本局下注</span>
            <div className="metric-val tabular">
              {betTotal}
              <span className="metric-sub">/ {CONFIG.bet.max} 珠</span>
            </div>
          </div>
          <div className="metric-cell">
            <span className="metric-key">当前倍数</span>
            <div className={`metric-val tabular ${mult > 0 ? 'gold' : 'muted'}`}>
              {mult > 0 ? `${mult}×` : '—'}
              {mult > 0 && (
                <span className="metric-sub">
                  亮 {(CONFIG.lanes.litPatternByMult[mult]?.length ?? 0) + (feverActive ? 1 : 0)} 灯
                </span>
              )}
            </div>
          </div>
        </div>

        {phase === 'BET_WINDOW' && (
          <div className="window-progress-track" aria-label="加注窗口倒计时">
            <div className="window-progress-fill" style={{ width: `${windowPct}%` }} />
          </div>
        )}
      </div>

      {/* ── 2. 双模式机械拨动开关 ── */}
      <div className="mode-rocker" role="radiogroup" aria-label="产出模式切换">
        <button
          id="mode-ball"
          type="button"
          role="radio"
          aria-checked={mode === 'ball'}
          disabled={!canSwitchMode && mode !== 'ball'}
          className={`mode-option ${mode === 'ball' ? 'selected' : ''}`}
          onClick={() => onToggleMode('ball')}
        >
          <span className="mode-opt-title">
            <SteelBallIcon size={14} /> 弹珠模式
          </span>
          <span className="mode-opt-sub">命中返还 投注×倍数</span>
        </button>

        <button
          id="mode-card"
          type="button"
          role="radio"
          aria-checked={mode === 'card'}
          disabled={!canSwitchMode && mode !== 'card'}
          className={`mode-option ${mode === 'card' ? 'selected card-mode' : ''}`}
          onClick={() => onToggleMode('card')}
        >
          <span className="mode-opt-title">
            <CardsIcon size={14} style={{ color: mode === 'card' ? 'var(--jade-bright)' : undefined }} />{' '}
            卡片模式
          </span>
          <span className="mode-opt-sub">命中率 ×3 · 直接抽卡</span>
        </button>
      </div>

      {/* ── 3. 投珠筹码键 ── */}
      <div className="bet-section">
        <div className="section-caption">
          <span>投珠加注</span>
          <span className="tabular">起投 {CONFIG.bet.min} 颗</span>
        </div>
        <div className="chip-grid">
          <button
            id="bet-5"
            type="button"
            className="bet-chip"
            disabled={!canInsert || remainingMax <= 0}
            onClick={() => handleChip(5)}
          >
            +5
          </button>
          <button
            id="bet-10"
            type="button"
            className="bet-chip"
            disabled={!canInsert || remainingMax <= 0}
            onClick={() => handleChip(10)}
          >
            +10
          </button>
          <button
            id="bet-20"
            type="button"
            className="bet-chip"
            disabled={!canInsert || remainingMax <= 0}
            onClick={() => handleChip(20)}
          >
            +20
          </button>
          <button
            id="bet-max"
            type="button"
            className="bet-chip max-chip"
            disabled={!canInsert || remainingMax <= 0}
            onClick={() => handleChip(CONFIG.bet.max)}
          >
            MAX
          </button>
        </div>
      </div>

      {/* ── 4. 主机械拍击大按钮 ── */}
      <div className="primary-action-wrap">
        <button
          id="btn-primary-action"
          type="button"
          className={`arcade-trigger ${triggerVariant}`}
          disabled={triggerVariant === 'idle'}
          onClick={handlePrimary}
        >
          {triggerLabel}
        </button>
      </div>

      {/* ── 5. 上局结算条 + 桌面快捷键提示 ── */}
      <div className={`result-strip ${lastSettle?.isWin ? 'win' : ''}`}>
        {lastSettle ? (
          lastSettle.isWin ? (
            <span>
              中奖！
              {lastSettle.winBalls > 0 ? ` 退珠 +${lastSettle.winBalls}` : ''}
              {lastSettle.cards > 0 ? ` · 获得 ${lastSettle.cards} 张卡片` : ''}
            </span>
          ) : (
            <span>未落入亮灯轨道，再投一局试试手气</span>
          )
        ) : (
          <span>提示：按住画布蓄力或下拉右侧弹簧拉杆控力发射</span>
        )}
      </div>

      <div className="kbd-hints" aria-hidden="true">
        <span className="kbd-item">
          <kbd className="kbd-key">1</kbd>–<kbd className="kbd-key">4</kbd> 投珠
        </span>
        <span className="kbd-item">
          <kbd className="kbd-key">Enter</kbd> 开始
        </span>
        <span className="kbd-item">
          <kbd className="kbd-key">Space</kbd> 按住蓄力 / 松手发射
        </span>
      </div>
    </section>
  )
}
