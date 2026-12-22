import { CONFIG } from '../config/config'
import type { PlayerState } from '../store/wallet'
import {
  CardsIcon,
  GemIcon,
  PinballLogoIcon,
  SlidersIcon,
  SteelBallIcon,
  SupplyIcon,
  TrophyIcon,
  VolumeOffIcon,
  VolumeOnIcon
} from './Icons'

export interface CabinetMarqueeProps {
  player: PlayerState
  soundOn: boolean
  onToggleSound: () => void
  onOpenCards: () => void
  onOpenMissions: () => void
  onOpenSupply: () => void
  onOpenSettings: () => void
}

export default function CabinetMarquee({
  player,
  soundOn,
  onToggleSound,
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

  return (
    <header className="marquee-bar">
      <div className="brand-cluster">
        <button
          id="btn-pilot-profile"
          type="button"
          className="brand-emblem"
          onClick={onOpenMissions}
          aria-label="打开机师成就与任务"
        >
          <PinballLogoIcon size={18} />
        </button>
        <div className="brand-copy">
          <h1 className="brand-title">
            <span>弹珠堂</span>
            <span className="brand-en">PINBALL HALL</span>
          </h1>
          <span className="pilot-meta">
            Lv.{level} · {player.title}
          </span>
        </div>
      </div>

      <div className="vault-cluster">
        <button
          id="btn-balls-vault"
          type="button"
          className="vault-pill"
          onClick={onOpenSupply}
          aria-label="弹珠余额与补给"
        >
          <SteelBallIcon size={15} />
          <span className="vault-value tabular">{player.balls}</span>
          <span className="vault-plus" aria-hidden="true">
            +
          </span>
        </button>

        <button
          id="btn-points-vault"
          type="button"
          className="vault-pill"
          onClick={onOpenCards}
          aria-label="积分余额与卡册"
        >
          <GemIcon size={14} style={{ color: 'var(--jade-bright)' }} />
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
          id="nav-supply"
          type="button"
          className="nav-btn"
          onClick={onOpenSupply}
          aria-label="弹珠补给站"
        >
          <SupplyIcon size={15} />
          <span className="nav-btn-label">补给</span>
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
          aria-label="设置与玩法规则"
          title="设置与玩法规则"
        >
          <SlidersIcon size={15} />
        </button>
      </nav>
    </header>
  )
}
