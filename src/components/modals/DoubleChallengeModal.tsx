import { CONFIG } from '../../config/config'
import { FlameIcon, SteelBallIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface DoubleChallengeModalProps {
  wonBalls: number
  onAccept: () => void
  onDecline: () => void
}

export default function DoubleChallengeModal({
  wonBalls,
  onAccept,
  onDecline
}: DoubleChallengeModalProps) {
  const doubleTarget = wonBalls * 2

  return (
    <ModalShell
      title="翻倍博弈 · 闪电决胜球"
      icon={<FlameIcon size={18} />}
      onClose={onDecline}
      footer={
        <>
          <button
            id="btn-double-decline"
            type="button"
            className="btn-ghost"
            onClick={onDecline}
          >
            落袋为安 (+{wonBalls} 珠)
          </button>
          <button
            id="btn-double-accept"
            type="button"
            className="btn-brass"
            onClick={onAccept}
          >
            押上翻倍 → 冲 +{doubleTarget} 珠
          </button>
        </>
      }
    >
      <div className="double-compare">
        <div className="double-box safe">
          <span className="double-label">当前已到手</span>
          <div className="double-num tabular">
            <SteelBallIcon size={18} /> +{wonBalls}
          </div>
          <span className="double-sub">直接保留全部奖金</span>
        </div>

        <span className="double-arrow" aria-hidden="true">
          →
        </span>

        <div className="double-box risk">
          <span className="double-label">闪电翻倍成功</span>
          <div className="double-num tabular">
            <SteelBallIcon size={18} /> +{doubleTarget}
          </div>
          <span className="double-sub">
            12 轨亮 {CONFIG.doubleChallenge.litLanes.length} 灯 · 50% 胜率
          </span>
        </div>
      </div>

      <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
        <div className="row-title">一球定胜负规则</div>
        <div className="row-sub">
          将本局刚赢得的 {wonBalls} 颗弹珠押入闪电局：盘面将一次性点亮 6 盏红灯（间隔分布，50% 真实物理命中），落入任意亮灯轨立刻翻倍为 {doubleTarget} 颗；未命中则本局奖金归零。
        </div>
      </div>
    </ModalShell>
  )
}
