import { CONFIG, type MachineId } from '../../config/config'
import type { GameStore } from '../../store/gameStore'
import { soundManager } from '../../audio/soundManager'
import { PinballLogoIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface MachineSelectModalProps {
  store: GameStore
  onClose: () => void
  onMachineApplied: (machineId: MachineId) => void
  onOpenArcadeRun: () => void
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warn') => void
}

export default function MachineSelectModal({
  store,
  onClose,
  onMachineApplied,
  onOpenArcadeRun,
  onNotify
}: MachineSelectModalProps) {
  const p = store.player

  const handleSelect = (id: MachineId) => {
    const def = CONFIG.machines.find((m) => m.id === id)
    if (!def) return
    const r = store.switchMachine(id)
    if (!r.ok) {
      onNotify(r.reason ?? '切换机台失败', 'warn')
      return
    }
    soundManager.playCoin()
    onMachineApplied(id)
    onNotify(`已切换至「${def.code} · ${def.name}」`, 'success')
    onClose()
  }

  const handleUnlock = (id: MachineId) => {
    const def = CONFIG.machines.find((m) => m.id === id)
    if (!def) return
    const r = store.unlockMachine(id)
    if (!r.ok) {
      onNotify(r.reason ?? '解锁机台失败', 'warn')
      return
    }
    soundManager.playWin()
    onMachineApplied(id)
    onNotify(`成功解锁并切换至「${def.code} · ${def.name}」!`, 'success')
    onClose()
  }

  return (
    <ModalShell
      title="切换实体机台 · 街机陈列室"
      icon={<PinballLogoIcon size={18} />}
      onClose={onClose}
    >
      <div className="list-row-card highlight">
        <div className="row-info">
          <div className="row-title">🏆 20 局百珠冲榜挑战赛</div>
          <div className="row-sub">100 初始珠 · 限 20 局冲 S+ 段位排行榜（独立沙盒不花主钱包）</div>
        </div>
        <button
          id="btn-open-arcade-run"
          type="button"
          className="btn-brass"
          style={{ flexShrink: 0 }}
          onClick={onOpenArcadeRun}
        >
          {store.activeRun && !store.activeRun.finished ? '查看进度' : '去冲榜'}
        </button>
      </div>

      <div className="hardware-label">
        <span>4 台机台各有独立珐琅漆面与招牌专属玩法</span>
        <span className="tabular">当前积分 {p.points}</span>
      </div>

      <div className="list-stack">
        {CONFIG.machines.map((m) => {
          const unlocked = p.unlockedMachines.includes(m.id)
          const active = p.activeMachine === m.id
          return (
            <div
              key={m.id}
              id={`machine-card-${m.id}`}
              className={`machine-card ${active ? 'active' : ''}`}
            >
              <div
                className="machine-swatch"
                style={{
                  background: `radial-gradient(circle at 35% 25%, ${m.enamelStops[0]}, ${m.enamelStops[2]} 85%)`,
                  borderColor: m.accentHex
                }}
              >
                <span className="machine-swatch-code tabular">{m.code}</span>
                <span
                  className="machine-swatch-dot"
                  style={{ backgroundColor: m.accentHex }}
                />
              </div>

              <div className="row-info">
                <div className="row-title machine-title-row">
                  <span>{m.name}</span>
                  <span className="rarity-tag r-SR">{m.tagline}</span>
                </div>
                <div className="row-sub">{m.desc}</div>
                <div className="machine-specs tabular">
                  <span>倍数：{m.multLevels.map((x) => `${x}×`).join(' / ')}</span>
                  <span>弹跳钉：{m.bumperIndices.length} 颗</span>
                  <span>喷泉：+{m.overdriveRewardBalls} 珠</span>
                </div>
              </div>

              <div className="machine-card-action">
                {active ? (
                  <button type="button" className="btn-ghost" disabled>
                    使用中
                  </button>
                ) : unlocked ? (
                  <button
                    id={`btn-select-machine-${m.id}`}
                    type="button"
                    className="btn-brass"
                    onClick={() => handleSelect(m.id)}
                  >
                    切换
                  </button>
                ) : (
                  <button
                    id={`btn-unlock-machine-${m.id}`}
                    type="button"
                    className="btn-brass tabular"
                    disabled={p.points < m.unlockPoints}
                    onClick={() => handleUnlock(m.id)}
                  >
                    {m.unlockPoints} 积分解锁
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </ModalShell>
  )
}
