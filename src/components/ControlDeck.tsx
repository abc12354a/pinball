import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { CONFIG, type GadgetId, type ModifierId } from '../config/config'
import type { Phase, SettleResult } from '../game/core/types'
import { soundManager } from '../audio/soundManager'
import { BoltIcon, FlameIcon, SparkleIcon } from './Icons'

const CHARGE_PERIOD_MS = 1600

const PHASE_COPY: Record<Phase, string> = {
  IDLE: '待机中 · 可自选筹码或一键开局',
  READY: '已投珠 · 点击开始摇倍数',
  ROLL_MULT: '倍率转盘摇奖中…',
  BET_WINDOW: '目标灯已亮 · 可加注 / 开道具 / 长按蓄力发射',
  FIRE: '长按底部按钮蓄力出球（松手即发）',
  PHYSICS: '真实物理弹跳落道中…',
  SETTLE: '正在结算中奖奖励…',
  BONUS_CHECK: '准备下一局…'
}

export interface ControlDeckProps {
  phase: Phase
  mult: number
  betTotal: number
  litCount: number
  windowEndTs: number
  canStart: boolean
  charging: boolean
  chargeStartTs: number
  feverActive: boolean
  comboCount: number
  isFreeRound: boolean
  isDoubleRound: boolean
  isGoldenBall: boolean
  activeModifier: ModifierId | null
  activeModifiers: ModifierId[]
  modifierCycleRound: number
  sweetSpotRange: [number, number] | null
  isRushActive: boolean
  isPulseMachine: boolean
  canActivePulse: boolean
  activePulseUsed: boolean
  portalWarps: number
  gadgetsOwned: Partial<Record<GadgetId, number>>
  activeGadgets: GadgetId[]
  lastSettle: SettleResult | null
  onInsert: (n: number) => void
  onQuickPlay: () => void
  onConfirmBet: () => void
  onUseGadget: (id: GadgetId) => void
  onOpenGadgetShop: () => void
  onChargeStart: () => void
  onChargeEnd: () => void
  onFire: (power?: number) => void
  onActivePulse: () => void
}

export default function ControlDeck({
  phase,
  mult,
  betTotal,
  litCount,
  windowEndTs,
  canStart,
  charging,
  chargeStartTs,
  feverActive,
  comboCount,
  isFreeRound,
  isDoubleRound,
  isGoldenBall,
  activeModifier,
  activeModifiers,
  modifierCycleRound,
  sweetSpotRange,
  isRushActive,
  isPulseMachine,
  canActivePulse,
  activePulseUsed,
  portalWarps,
  gadgetsOwned,
  activeGadgets,
  lastSettle,
  onInsert,
  onQuickPlay,
  onConfirmBet,
  onUseGadget,
  onOpenGadgetShop,
  onChargeStart,
  onChargeEnd,
  onFire,
  onActivePulse
}: ControlDeckProps) {
  const [windowPct, setWindowPct] = useState(0)
  const [holdingFire, setHoldingFire] = useState(false)
  const [chargePower, setChargePower] = useState(0)
  const holdStartRef = useRef(0)
  const lastTickBucketRef = useRef(-1)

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

  const isChargingActive = charging || holdingFire

  useEffect(() => {
    if (!isChargingActive) {
      setChargePower(0)
      lastTickBucketRef.current = -1
      return
    }
    const startTs = chargeStartTs > 0 ? chargeStartTs : holdStartRef.current || Date.now()
    let rafId = 0
    const tick = () => {
      const held = Math.max(0, Date.now() - startTs)
      const ph = (held % CHARGE_PERIOD_MS) / (CHARGE_PERIOD_MS / 2)
      const p = Math.max(0, Math.min(1, ph <= 1 ? ph : 2 - ph))
      setChargePower(p)

      const bucket = Math.floor(p * 7)
      if (bucket !== lastTickBucketRef.current && held > 90) {
        lastTickBucketRef.current = bucket
        soundManager.playRollTick(0.85 + p * 0.65)
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isChargingActive, chargeStartTs])

  const canInsert =
    !isRushActive &&
    !isFreeRound &&
    !isDoubleRound &&
    (phase === 'IDLE' || phase === 'READY' || phase === 'BET_WINDOW')
  const isFirePhase = !isRushActive && (phase === 'FIRE' || phase === 'BET_WINDOW')
  const isIdleQuick = !isRushActive && phase === 'IDLE' && betTotal === 0
  const remainingMax = Math.max(0, CONFIG.bet.max - betTotal)
  const modDefs = (activeModifiers.length > 0 ? activeModifiers : activeModifier ? [activeModifier] : [])
    .map((id) => CONFIG.modifiers.find((x) => x.id === id))
    .filter((x): x is (typeof CONFIG.modifiers)[number] => Boolean(x))
  const hasTwinSplit = activeModifiers.includes('twin_split')

  const handleChip = (n: number) => {
    if (!canInsert || remainingMax <= 0) return
    const amount = Math.min(n, remainingMax)
    if (amount <= 0) return
    soundManager.playCoin()
    onInsert(amount)
  }

  const handleHeroPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (canActivePulse) {
      e.preventDefault()
      onActivePulse()
      return
    }
    if (!isFirePhase) return
    e.currentTarget.setPointerCapture(e.pointerId)
    holdStartRef.current = Date.now()
    setHoldingFire(true)
    soundManager.vibrate('light')
    onChargeStart()
  }

  const handleHeroPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!holdingFire) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setHoldingFire(false)
    const heldMs = Date.now() - holdStartRef.current
    // 蓄力甜蜜点词条下始终按真实长按力度释放，避免短按固定值误触
    if (heldMs < 140 && !sweetSpotRange) {
      onFire(0.68)
    } else {
      soundManager.vibrate('medium')
      onChargeEnd()
    }
  }

  const handleHeroClick = () => {
    if (isFirePhase || isRushActive || canActivePulse) return
    if (isIdleQuick) {
      onQuickPlay()
      return
    }
    if (canStart) {
      soundManager.playCoin()
      onConfirmBet()
    }
  }

  const chargePct = Math.round(chargePower * 100)
  const inSweetSpot = Boolean(
    isChargingActive &&
      sweetSpotRange &&
      chargePower >= sweetSpotRange[0] &&
      chargePower <= sweetSpotRange[1]
  )
  const chargeTier = inSweetSpot ? 'sweet' : chargePower >= 0.8 ? 'high' : chargePower >= 0.45 ? 'mid' : 'low'

  let heroClass = 'busy'
  let heroLabel = '运行中…'
  if (isRushActive) {
    heroClass = 'busy'
    heroLabel = '⚡ FEVER 十连珠狂潮中…'
  } else if (canActivePulse) {
    heroClass = 'pulse-ready'
    heroLabel = '⚡ 电磁上挑救球（1/1）'
  } else if (phase === 'PHYSICS' && isPulseMachine && activePulseUsed) {
    heroClass = 'busy'
    heroLabel = '⚡ 脉冲已释放 · 等待落道…'
  } else if (isFirePhase) {
    heroClass = isChargingActive ? `fire charging tier-${chargeTier}` : 'fire ready-pulse'
    heroLabel = isChargingActive
      ? inSweetSpot
        ? '★ 命中甜蜜点 · 立即松手!'
        : '松手发射弹珠'
      : isDoubleRound
        ? '⚡ 长按蓄力 · 闪电决胜球'
        : isGoldenBall
          ? '★ 长按蓄力 · 鎏金重球 1.5×'
          : sweetSpotRange
            ? '★ 长按蓄力 · 瞄准黄金区间'
            : activeGadgets.includes('twin_ball') || hasTwinSplit
              ? '长按蓄力 · 双球齐发'
              : '长按蓄力发射'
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
    heroLabel = '倍率转盘摇奖中…'
  }

  const dotClass = isFirePhase || canActivePulse ? 'fire' : canStart ? 'ready' : ''

  return (
    <section className="operator-deck" aria-label="机台硬件操作台">
      {/* ── 1. 嵌入式深色 OLED 遥测屏 ── */}
      <div className="oled-screen">
        <div className="oled-header">
          <span className="oled-phase">
            <span className={`oled-dot ${dotClass}`} />
            {isRushActive
              ? 'FEVER RUSH · 10 颗纯物理钢珠乱舞中！'
              : canActivePulse
                ? '100% 纯自由物理 · 点按钮/盘面/空格 电磁上挑！'
                : isDoubleRound
                  ? '闪电翻倍局 · 6 灯亮起 (50% 翻倍)'
                  : isFreeRound
                    ? '免费盲盒奇遇局 · 0 成本发射'
                    : modDefs.length > 0
                      ? `改装【${modDefs.map((d) => d.name).join(' + ')}】· 周期 ${Math.min(
                          CONFIG.roguelike.cycleRounds,
                          modifierCycleRound + 1
                        )}/${CONFIG.roguelike.cycleRounds}`
                      : PHASE_COPY[phase]}
          </span>
          {isRushActive ? (
            <span className="live-chip fever">
              <FlameIcon size={11} /> 10 球狂潮
            </span>
          ) : isDoubleRound ? (
            <span className="live-chip fever">
              <FlameIcon size={11} /> 2× 决胜
            </span>
          ) : isGoldenBall ? (
            <span className="live-chip fever">
              <SparkleIcon size={11} /> 鎏金 1.5×
            </span>
          ) : isFreeRound ? (
            <span className="live-chip card">
              <SparkleIcon size={11} /> 免费局
            </span>
          ) : feverActive ? (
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
            <span className="oled-label">
              {isDoubleRound ? 'WAGER · 翻倍押注' : isFreeRound ? 'FREE · 免费筹码' : 'STAKE · 投注'}
            </span>
            <div className="oled-num tabular">
              {betTotal}
              {!isDoubleRound && <span className="oled-unit">/ {CONFIG.bet.max}</span>}
            </div>
          </div>

          <div className="oled-stat align-right">
            <span className="oled-label">MULTIPLIER · 倍数</span>
            <div className={`oled-num tabular ${mult > 0 ? 'amber' : 'dim'}`}>
              {mult > 0 ? `${mult}×` : '—'}
              {litCount > 0 && <span className="oled-unit">{litCount}灯</span>}
            </div>
          </div>
        </div>

        {phase === 'BET_WINDOW' && (
          <div className="window-rail" aria-label="加注窗口倒计时">
            <div className="window-fill" style={{ width: `${windowPct}%` }} />
          </div>
        )}

        <div
          className={`oled-ticker ${
            lastSettle?.isWin && (phase === 'IDLE' || phase === 'SETTLE') ? 'win' : ''
          }`}
        >
          {isRushActive ? (
            <span style={{ color: 'var(--md-sys-color-primary)', fontWeight: 700 }}>
              每颗钢珠落入亮灯轨道即刻 +5 珠，零引导纯物理弹跳！
            </span>
          ) : mult > 0 && (phase === 'BET_WINDOW' || phase === 'FIRE' || phase === 'PHYSICS') ? (
            <span style={{ color: 'var(--md-sys-color-primary)', fontWeight: 700 }}>
              {isDoubleRound
                ? `命中任一亮灯直接翻倍至 +${betTotal * 2} 珠`
                : `${portalWarps > 0 ? `🌀 跃迁 ×${portalWarps} · ` : ''}本局命中预计退珠 +${Math.round(
                    betTotal *
                      mult *
                      (isGoldenBall ? CONFIG.goldenBall.winMult : 1) *
                      (activeModifiers.includes('all_in') ? CONFIG.roguelike.allInWinScale : 1)
                  )} 颗${
                    isGoldenBall
                      ? '（鎏金 1.5× + 保底出卡）'
                      : hasTwinSplit && !activeGadgets.includes('twin_ball')
                        ? '（双珠折半：单中 0.55× / 双中 1.4×）'
                        : activeGadgets.includes('twin_ball')
                          ? '（双中 1.5×）'
                          : sweetSpotRange
                            ? `（甜蜜点 ${Math.round(sweetSpotRange[0] * 100)}–${Math.round(sweetSpotRange[1] * 100)}% +2×）`
                            : ''
                  }`}
            </span>
          ) : lastSettle ? (
            lastSettle.isDoubleRound ? (
              lastSettle.isWin ? (
                <span>
                  翻倍成功！+{lastSettle.winBalls} 珠
                  {lastSettle.totalPoints ? ` · +${lastSettle.totalPoints} 积分` : ''}
                </span>
              ) : (
                <span>翻倍挑战惜败，下次再搏！</span>
              )
            ) : lastSettle.isWin ? (
              <span>
                {lastSettle.jackpotWon
                  ? `JACKPOT 爆池(${lastSettle.jackpotWon})！`
                  : lastSettle.goldenBallHit
                    ? '鎏金重球暴击！'
                    : lastSettle.clutchPulseHit
                      ? '极限压哨救球！'
                      : lastSettle.portalWarps && lastSettle.portalWarps > 0
                        ? `量子跃迁 ×${lastSettle.portalWarps}！`
                        : lastSettle.doubleHit
                          ? '双星暴击！'
                          : lastSettle.sweetSpotHit
                            ? '甜蜜点命中！'
                            : '命中亮灯！'}
                {lastSettle.winBalls > 0 ? ` +${lastSettle.winBalls} 珠` : ''}
                {lastSettle.totalPoints ? ` · +${lastSettle.totalPoints} 积分` : ''}
                {lastSettle.cards > 0 ? ` · ${lastSettle.cards} 图鉴卡` : ''}
              </span>
            ) : lastSettle.bountyComboTriggered ? (
              <span style={{ color: 'var(--md-sys-color-primary)', fontWeight: 700 }}>
                电弧三连炸！+{lastSettle.winBalls} 珠
                {lastSettle.totalPoints ? ` · +${lastSettle.totalPoints} 积分` : ''}
              </span>
            ) : lastSettle.pinComboTriggered ? (
              <span style={{ color: 'var(--md-sys-color-primary)', fontWeight: 700 }}>
                橡胶钉连撞赏金！+{lastSettle.winBalls} 珠
                {lastSettle.totalPoints ? ` · +${lastSettle.totalPoints} 积分` : ''}
              </span>
            ) : lastSettle.collectorSlotHit ? (
              <span style={{ color: 'var(--md-sys-color-tertiary)', fontWeight: 700 }}>
                翡翠抽卡槽触发！额外收获 1 张图鉴卡
              </span>
            ) : lastSettle.refundedBalls && lastSettle.refundedBalls > 0 ? (
              <span style={{ color: 'var(--md-sys-color-tertiary)', fontWeight: 700 }}>
                止损返还 +{lastSettle.refundedBalls} 珠
              </span>
            ) : (
              <span>未落入亮灯轨道，再试一局</span>
            )
          ) : (
            <span>纯物理真实弹道 · 赢弹珠换积分（每 {CONFIG.card.ballWinPointsDivisor} 珠 +1 分）</span>
          )}
        </div>
      </div>

      {/* ── 2. 黑科技作弊道具快捷栏 ── */}
      <div className="gadget-strip" aria-label="黑科技作弊道具栏">
        {CONFIG.gadgets.map((g) => {
          const owned = gadgetsOwned[g.id] ?? 0
          const isActive = activeGadgets.includes(g.id)
          const phaseOk =
            !isDoubleRound &&
            g.usablePhases.includes(phase as 'READY' | 'BET_WINDOW' | 'FIRE') &&
            (g.id === 'reroll_mult' || !isActive)
          const usable = owned > 0 && phaseOk

          return (
            <button
              key={g.id}
              id={`gadget-${g.id}`}
              type="button"
              className={`gadget-pill ${isActive ? 'equipped' : ''} ${usable ? 'ready' : ''} ${
                owned === 0 ? 'empty' : ''
              }`}
              title={`${g.name}（${g.timing}）：${g.desc}`}
              onClick={() => {
                if (owned === 0) onOpenGadgetShop()
                else onUseGadget(g.id)
              }}
            >
              <span className="gadget-name">{g.shortName}</span>
              <span className="gadget-qty tabular">{isActive ? 'ON' : owned > 0 ? `×${owned}` : '+'}</span>
            </button>
          )
        })}
      </div>

      {/* ── 4. 实体键帽筹码键 ── */}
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

      {/* ── 5. M3 长按蓄力主发射按钮 ── */}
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
          {isFirePhase && (
            <span
              className="hero-charge-fill"
              style={{
                transform: `scaleX(${isChargingActive ? Math.max(0.06, chargePower) : 0})`
              }}
              aria-hidden="true"
            >
              <span className="hero-charge-shimmer" />
            </span>
          )}
          {isFirePhase && sweetSpotRange && (
            <span
              className={`hero-sweet-spot ${inSweetSpot ? 'hit' : ''}`}
              style={{
                left: `${sweetSpotRange[0] * 100}%`,
                width: `${(sweetSpotRange[1] - sweetSpotRange[0]) * 100}%`
              }}
              aria-hidden="true"
            />
          )}
          <span className="hero-btn-content">
            <span>{heroLabel}</span>
            {canActivePulse && (
              <span className="hero-power-badge live tabular">
                压哨 +{CONFIG.activePulse.clutchMultBonus}×
              </span>
            )}
            {isFirePhase && (
              <span className={`hero-power-badge tabular ${isChargingActive ? 'live' : ''}`}>
                {isChargingActive
                  ? inSweetSpot
                    ? `★ ${chargePct}%`
                    : chargePct >= 92
                      ? 'MAX'
                      : `${chargePct}%`
                  : sweetSpotRange
                    ? `★ ${Math.round(sweetSpotRange[0] * 100)}–${Math.round(sweetSpotRange[1] * 100)}%`
                    : '按住蓄力'}
              </span>
            )}
          </span>
        </button>

        <div className="kbd-hints" aria-hidden="true">
          <span className="kbd-item">
            <kbd className="kbd-key">1</kbd>–<kbd className="kbd-key">4</kbd> 投珠
          </span>
          <span className="kbd-item">
            <kbd className="kbd-key">Enter</kbd> 开始
          </span>
          <span className="kbd-item">
            <kbd className="kbd-key">Space</kbd> {isPulseMachine ? '蓄力 / 空中上挑' : '长按蓄力发射'}
          </span>
        </div>
      </div>
    </section>
  )
}
