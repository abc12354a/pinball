import { useState } from 'react'
import { CONFIG, getMachineDef, type MachineId } from '../../config/config'
import type { ArcadeRunState, GameStore } from '../../store/gameStore'
import { gradeForRunBalls } from '../../store/wallet'
import { soundManager } from '../../audio/soundManager'
import { FlameIcon, TrophyIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface ArcadeRunModalProps {
  store: GameStore
  activeRun: ArcadeRunState | null
  onClose: () => void
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warn') => void
}

export default function ArcadeRunModal({
  store,
  activeRun,
  onClose,
  onNotify
}: ArcadeRunModalProps) {
  const [filterMachine, setFilterMachine] = useState<'all' | MachineId>(store.player.activeMachine)
  const records =
    filterMachine === 'all'
      ? store.player.arcadeRunRecords.slice(0, 5)
      : store.player.arcadeRunRecords.filter((r) => r.machineId === filterMachine).slice(0, 5)
  const finished = Boolean(activeRun?.finished)
  const inProgress = Boolean(activeRun && !activeRun.finished)

  const handleStart = () => {
    const r = store.startArcadeRun()
    if (!r.ok) {
      onNotify(r.reason ?? '无法开启冲榜赛', 'warn')
      return
    }
    soundManager.playFever()
    onNotify(`20 局百珠冲榜赛开始！初始 ${CONFIG.arcadeRun.startBalls} 珠，祝你好运！`, 'success')
    onClose()
  }

  const handleExit = () => {
    store.exitArcadeRun()
    onNotify('已退出冲榜赛，返回常规街机厅', 'info')
    onClose()
  }

  const finalGrade = activeRun?.lastRecord
    ? gradeForRunBalls(activeRun.lastRecord.finalBalls)
    : activeRun
      ? gradeForRunBalls(activeRun.balls)
      : null

  return (
    <ModalShell
      title={finished ? '冲榜结算 · 街机段位战绩卡' : '20 局百珠冲榜挑战赛'}
      icon={finished ? <FlameIcon size={18} /> : <TrophyIcon size={18} />}
      onClose={finished ? handleExit : onClose}
      footer={
        finished ? (
          <div style={{ display: 'flex', gap: '8px', width: '100%' }}>
            <button type="button" className="btn-ghost" style={{ flex: 1 }} onClick={handleExit}>
              返回常规模式
            </button>
            <button type="button" className="btn-brass" style={{ flex: 1 }} onClick={handleStart}>
              再来一局冲榜
            </button>
          </div>
        ) : undefined
      }
    >
      {finished && activeRun && finalGrade ? (
        <div className="run-scorecard">
          <div className={`run-grade-badge grade-${finalGrade.grade.replace('+', 'p')}`}>
            {finalGrade.grade}
          </div>
          <div className="run-grade-title">{finalGrade.title}</div>
          <div className="run-stat-grid tabular">
            <div className="run-stat-box">
              <span className="run-stat-label">终局弹珠</span>
              <strong className="run-stat-val">{activeRun.balls}</strong>
            </div>
            <div className="run-stat-box">
              <span className="run-stat-label">最高峰值</span>
              <strong className="run-stat-val">{activeRun.peakBalls}</strong>
            </div>
            <div className="run-stat-box">
              <span className="run-stat-label">完成局数</span>
              <strong className="run-stat-val">
                {activeRun.roundsPlayed}/{activeRun.maxRounds}
              </strong>
            </div>
            <div className="run-stat-box">
              <span className="run-stat-label">命中胜率</span>
              <strong className="run-stat-val">
                {activeRun.roundsPlayed > 0
                  ? `${Math.round((activeRun.wins / activeRun.roundsPlayed) * 100)}%`
                  : '0%'}
              </strong>
            </div>
          </div>
          <div className="row-sub" style={{ textAlign: 'center' }}>
            本次成绩已自动计入本地殿堂排行榜，主钱包资产未受影响。
          </div>
        </div>
      ) : (
        <div className="list-row-card highlight" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '10px' }}>
          <div className="row-info">
            <div className="row-title">独立沙盒冲榜 · 不花主钱包弹珠</div>
            <div className="row-sub">
              开局固定发放 <strong>{CONFIG.arcadeRun.startBalls} 颗体验珠</strong> +{' '}
              <strong>4 款体验黑科技道具</strong>，限时 <strong>{CONFIG.arcadeRun.maxRounds} 局</strong>
              （无低保，低于 5 珠提前结算）。可自由切换已解锁的 7 台机台，你的稀有图鉴光环全程生效！
            </div>
          </div>

          {inProgress && activeRun ? (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="rarity-tag r-SR tabular">
                进行中：第 {activeRun.roundsPlayed}/{activeRun.maxRounds} 局 · 余 {activeRun.balls} 珠
              </span>
              <button
                id="btn-exit-arcade-run"
                type="button"
                className="btn-danger"
                onClick={handleExit}
              >
                放弃并返回
              </button>
            </div>
          ) : (
            <button
              id="btn-start-arcade-run"
              type="button"
              className="btn-brass"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={handleStart}
            >
              立即开启 20 局百珠冲榜
            </button>
          )}
        </div>
      )}

      <div className="hardware-label" style={{ marginTop: '4px' }}>
        <span>
          {filterMachine === 'all'
            ? '全机台综合榜（TOP 5）'
            : `${getMachineDef(filterMachine).code} 专属分榜（TOP 5）`}
        </span>
        <span className="tabular">S+ 需 ≥ 400 珠</span>
      </div>

      <div className="filter-chip-row" role="tablist" aria-label="按机台筛选冲榜榜">
        <button
          type="button"
          className={`m3-filter-chip ${filterMachine === 'all' ? 'selected' : ''}`}
          onClick={() => setFilterMachine('all')}
        >
          全部
        </button>
        {CONFIG.machines.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`m3-filter-chip ${filterMachine === m.id ? 'selected' : ''}`}
            onClick={() => setFilterMachine(m.id)}
          >
            {m.code}
          </button>
        ))}
      </div>

      {records.length === 0 ? (
        <div className="list-row-card">
          <div className="row-sub">
            {filterMachine === 'all'
              ? '暂无冲榜战绩，点击上方按钮打一局 20 局挑战赛冲击 S+ 段位吧！'
              : `${getMachineDef(filterMachine).code} ${getMachineDef(filterMachine).name} 暂无专属分榜战绩，快去挑战吧！`}
          </div>
        </div>
      ) : (
        <div className="list-stack">
          {records.map((rec, idx) => {
            const m = getMachineDef(rec.machineId)
            return (
              <div key={rec.id} className={`list-row-card ${idx === 0 ? 'highlight' : ''}`}>
                <div className="row-info">
                  <div className="row-title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span className="tabular">#{idx + 1}</span>
                    <span className={`rarity-tag ${rec.grade.startsWith('S') ? 'r-SSR' : 'r-SR'}`}>
                      {rec.grade}
                    </span>
                    <span className="tabular">{rec.finalBalls} 珠</span>
                  </div>
                  <div className="row-sub tabular">
                    {m.code} {m.name} · 峰值 {rec.peakBalls} 珠 · {rec.wins}/{rec.roundsPlayed} 胜 · {rec.date}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </ModalShell>
  )
}
