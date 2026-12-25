import { CONFIG, getMachineDef } from '../config/config'
import type { ArcadeRunState } from '../store/gameStore'
import type { PlayerState } from '../store/wallet'
import {
  CardsIcon,
  GemIcon,
  PinballLogoIcon,
  SlidersIcon,
  SteelBallIcon,
  TrophyIcon,
  VolumeOffIcon,
  VolumeOnIcon
} from './Icons'

export interface CabinetMarqueeProps {
  player: PlayerState
  activeRun: ArcadeRunState | null
  soundOn: boolean
  onToggleSound: () => void
  onOpenMachines: () => void
  onOpenArcadeRun: () => void
  onOpenCards: () => void
  onOpenMissions: () => void
  onOpenSupply: () => void
  onOpenSettings: () => void
}

export default function CabinetMarquee({
  player,
  activeRun,
  soundOn,
  onToggleSound,
  onOpenMachines,
  onOpenArcadeRun,
  onOpenCards,
  onOpenMissions,
  onOpenSupply,
  onOpenSettings
}: CabinetMarqueeProps) {
  const hasUnclaimedMissions =
    CONFIG.missions.some((m) => {
      const p = player.dailyMissions[m.id]
      return p && !p.claimed && p.progress >= m.target
    }) ||
    CONFIG.achievements.some((a) => {
      const p = player.achievements[a.id]
      return p && !p.claimed && p.progress >= a.target
    })

  const level = Math.max(1, Math.floor(player.stats.rounds / 5) + 1)
  const machine = getMachineDef(player.activeMachine)
  const inRun = Boolean(activeRun && !activeRun.finished)
  const shownBalls = inRun && activeRun ? activeRun.balls : player.balls

  return (
    <header className="marquee-bar">
      <div className="brand-cluster">
        <button
          id="btn-machine-switcher"
          type="button"
          className="brand-emblem"
          style={{ boxShadow: `inset 0 0 0 2px ${machine.accentHex}` }}
          onClick={onOpenMachines}
          aria-label={`切换机台（当前 ${machine.code} ${machine.name}）`}
          title={`切换机台（当前 ${machine.code} ${machine.name}）`}
        >
          <PinballLogoIcon size={19} />
        </button>
        <div className="brand-copy">
          <h1 className="brand-title">
            <span>弹珠堂</span>
            <button
              id="btn-machine-code-pill"
              type="button"
              className="brand-tag"
              style={{ backgroundColor: machine.accentHex }}
              onClick={onOpenMachines}
              aria-label="切换机台型号"
            >
              {machine.code} ▾
            </button>
          </h1>
          <span className="pilot-meta">
            {inRun && activeRun
              ? `冲榜赛 ${activeRun.roundsPlayed}/${activeRun.maxRounds} 局 · ${machine.name}`
              : `Lv.${level} · ${machine.name}`}
          </span>
        </div>
      </div>

      <div className="vault-oled" aria-label="资产余额显示">
        <button
          id="btn-balls-vault"
          type="button"
          className="vault-item"
          onClick={inRun ? onOpenArcadeRun : onOpenSupply}
          aria-label={inRun ? '冲榜赛进度与弹珠' : '弹珠余额与补给'}
        >
          <SteelBallIcon size={15} />
          <span className="vault-value tabular">{shownBalls}</span>
          {inRun && activeRun ? (
            <span
              className="tabular"
              style={{
                fontSize: '10px',
                fontWeight: 800,
                padding: '1px 5px',
                borderRadius: '999px',
                background: 'var(--vermilion)',
                color: '#fff'
              }}
            >
              {activeRun.roundsPlayed}/{activeRun.maxRounds}
            </span>
          ) : (
            <span className="vault-plus" aria-hidden="true">
              +
            </span>
          )}
        </button>

        <span className="vault-divider" aria-hidden="true" />

        <button
          id="btn-points-vault"
          type="button"
          className="vault-item"
          onClick={onOpenCards}
          aria-label="积分与卡册"
        >
          <GemIcon size={14} style={{ color: 'var(--md-sys-color-tertiary)' }} />
          <span className="vault-value tabular">{player.points}</span>
        </button>
      </div>

      <nav className="nav-cluster" aria-label="机台功能导航">
        <button
          id="nav-cards"
          type="button"
          className="nav-btn"
          onClick={onOpenCards}
          aria-label="卡牌工坊与商城"
        >
          <CardsIcon size={15} />
          <span className="nav-btn-label">卡册</span>
        </button>

        <button
          id="nav-missions"
          type="button"
          className="nav-btn"
          onClick={onOpenMissions}
          aria-label="任务与成就"
        >
          <TrophyIcon size={15} />
          <span className="nav-btn-label">任务</span>
          {hasUnclaimedMissions && <span className="nav-alert-dot" aria-label="有可领取奖励" />}
        </button>

        <button
          id="nav-sound"
          type="button"
          className="nav-btn icon-only"
          onClick={onToggleSound}
          aria-label={soundOn ? '关闭音效' : '开启音效'}
          title={soundOn ? '关闭音效' : '开启音效'}
        >
          {soundOn ? <VolumeOnIcon size={15} /> : <VolumeOffIcon size={15} />}
        </button>

        <button
          id="nav-settings"
          type="button"
          className="nav-btn icon-only"
          onClick={onOpenSettings}
          aria-label="规则与设置"
          title="规则与设置"
        >
          <SlidersIcon size={15} />
        </button>
      </nav>
    </header>
  )
}
