import { CONFIG } from '../../config/config'
import type { GameStore } from '../../store/gameStore'
import { soundManager } from '../../audio/soundManager'
import { SupplyIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface SupplyModalProps {
  store: GameStore
  onClose: () => void
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warn') => void
}

export default function SupplyModal({ store, onClose, onNotify }: SupplyModalProps) {
  const p = store.player
  const rescueEligible = p.balls <= CONFIG.rescue.minBallsTrigger && p.dailyRescuesLeft > 0

  const handleRescue = () => {
    if (store.claimRescue()) {
      soundManager.playWin()
      onNotify(`老板请客救济金到账 +${CONFIG.rescue.ballsGiven} 弹珠`, 'success')
    } else {
      onNotify('仅在弹珠 ≤ 5 颗且今日尚有次数时可领取', 'warn')
    }
  }

  const handleRefill = (n: number) => {
    store.refill(n)
    soundManager.playCoin()
    onNotify(`补给已到账 +${n} 颗弹珠`, 'success')
  }

  return (
    <ModalShell title="弹珠补给与救济站" icon={<SupplyIcon size={18} />} onClose={onClose}>
      <div className="list-stack">
        <div className={`list-row-card ${rescueEligible ? 'highlight' : ''}`}>
          <div className="row-info">
            <div className="row-title">老板请客 · 应急救济金</div>
            <div className="row-sub">
              余珠 ≤ {CONFIG.rescue.minBallsTrigger} 颗时免费领取 · 今日剩余 {p.dailyRescuesLeft} 次
            </div>
          </div>
          <button
            type="button"
            className="btn-brass"
            disabled={!rescueEligible}
            style={{ flexShrink: 0 }}
            onClick={handleRescue}
          >
            +{CONFIG.rescue.ballsGiven} 珠
          </button>
        </div>

        {[
          { amount: 100, title: '标准体验装', desc: '单机休闲版免费补充，随玩随补' },
          { amount: 300, title: '机厅加量盒', desc: '适合连续冲刺高倍与连击 FEVER' },
          { amount: 1000, title: '满仓千珠桶', desc: '畅快测试 50 颗 MAX 满注手感' }
        ].map((pack) => (
          <div key={pack.amount} className="list-row-card">
            <div className="row-info">
              <div className="row-title">{pack.title}</div>
              <div className="row-sub">{pack.desc}</div>
            </div>
            <button
              type="button"
              className="btn-ghost tabular"
              style={{ flexShrink: 0 }}
              onClick={() => handleRefill(pack.amount)}
            >
              +{pack.amount} 珠
            </button>
          </div>
        ))}
      </div>
    </ModalShell>
  )
}
