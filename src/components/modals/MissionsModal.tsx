import { useState } from 'react'
import { CONFIG } from '../../config/config'
import type { GameStore } from '../../store/gameStore'
import { soundManager } from '../../audio/soundManager'
import { TrophyIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface MissionsModalProps {
  store: GameStore
  onClose: () => void
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warn') => void
}

export default function MissionsModal({ store, onClose, onNotify }: MissionsModalProps) {
  const [activeTab, setActiveTab] = useState('daily')
  const p = store.player
  const winRate = p.stats.rounds > 0 ? Math.round((p.stats.wins / p.stats.rounds) * 100) : 0
  const level = Math.max(1, Math.floor(p.stats.rounds / 5) + 1)

  const handleClaimMission = (id: string) => {
    if (store.claimMission(id)) {
      soundManager.playCoin()
      onNotify('每日任务奖励已发放！', 'success')
    }
  }

  const handleClaimAchievement = (id: string) => {
    if (store.claimAchievement(id)) {
      soundManager.playWin()
      onNotify('荣耀成就奖励已领取！', 'success')
    }
  }

  const items = activeTab === 'daily' ? CONFIG.missions : CONFIG.achievements

  return (
    <ModalShell
      title="机师档案 · 任务与成就"
      icon={<TrophyIcon size={18} />}
      tabs={[
        { id: 'daily', label: '每日任务' },
        { id: 'achieve', label: '荣耀成就' }
      ]}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onClose={onClose}
    >
      <div className="list-row-card highlight">
        <div className="row-info">
          <div className="row-title">
            {p.title} · Lv.{level}
          </div>
          <div className="row-sub tabular">
            总局数 {p.stats.rounds} · 命中胜率 {winRate}% · 累计退珠 {p.stats.totalWin}
          </div>
        </div>
      </div>

      <div className="list-stack">
        {items.map((item) => {
          const progMap = activeTab === 'daily' ? p.dailyMissions : p.achievements
          const prog = progMap[item.id] ?? { progress: 0, claimed: false }
          const ready = !prog.claimed && prog.progress >= item.target
          const pct = Math.min(100, Math.round((prog.progress / item.target) * 100))

          return (
            <div key={item.id} className={`list-row-card ${ready ? 'highlight' : ''}`}>
              <div className="row-info">
                <div className="row-title">{item.name}</div>
                <div className="row-sub">{item.desc}</div>
                <div className="progress-bar">
                  <div className="progress-fill" style={{ width: `${pct}%` }} />
                </div>
                <div className="row-sub tabular" style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
                  {Math.min(prog.progress, item.target)} / {item.target} · 奖励 +{item.rewardBalls} 珠 / +
                  {item.rewardPoints} 积分
                </div>
              </div>

              {prog.claimed ? (
                <button type="button" className="btn-ghost" disabled style={{ flexShrink: 0 }}>
                  已领
                </button>
              ) : ready ? (
                <button
                  type="button"
                  className="btn-brass"
                  style={{ flexShrink: 0 }}
                  onClick={() =>
                    activeTab === 'daily'
                      ? handleClaimMission(item.id)
                      : handleClaimAchievement(item.id)
                  }
                >
                  领取
                </button>
              ) : (
                <button type="button" className="btn-ghost" disabled style={{ flexShrink: 0 }}>
                  进行中
                </button>
              )}
            </div>
          )
        })}
      </div>
    </ModalShell>
  )
}
