import { useState } from 'react'
import { soundManager } from '../../audio/soundManager'
import { SparkleIcon, SteelBallIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface MysteryBonusModalProps {
  /** 3 个不重复的免费盲盒筹码选项（如 [10, 30, 50]） */
  options: number[]
  onStartFreeRound: (stake: number) => void
  onSkip: () => void
}

export default function MysteryBonusModal({
  options,
  onStartFreeRound,
  onSkip
}: MysteryBonusModalProps) {
  const [pickedIdx, setPickedIdx] = useState<number | null>(null)

  const handlePick = (idx: number) => {
    if (pickedIdx !== null) return
    setPickedIdx(idx)
    const val = options[idx]
    if (val >= 30) {
      soundManager.playSSRShine()
    } else {
      soundManager.playWin()
    }
  }

  const chosenStake = pickedIdx !== null ? options[pickedIdx] : null

  return (
    <ModalShell
      title="突发奇遇 · 老板暗箱免费局"
      icon={<SparkleIcon size={18} />}
      onClose={chosenStake !== null ? () => onStartFreeRound(chosenStake) : onSkip}
      footer={
        chosenStake !== null ? (
          <button
            id="btn-mystery-start"
            type="button"
            className="btn-brass"
            onClick={() => onStartFreeRound(chosenStake)}
          >
            立即 0 成本开局（{chosenStake} 珠）
          </button>
        ) : (
          <button type="button" className="btn-ghost" onClick={onSkip}>
            暂不需要
          </button>
        )
      }
    >
      <div className="list-row-card highlight" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
        <div className="row-title">连黑安慰奖已触发！3 选 1 拆开免费筹码</div>
        <div className="row-sub">
          本局不扣弹珠，任选一枚密封扭蛋即可按抽中珠数（5–50 颗）免费摇倍发射；命中全额退珠，未中零损失！
        </div>
      </div>

      <div className="mystery-capsules">
        {options.map((stake, idx) => {
          const revealed = pickedIdx !== null
          const isPicked = pickedIdx === idx
          return (
            <button
              key={idx}
              id={`mystery-capsule-${idx}`}
              type="button"
              className={`capsule-card ${revealed ? 'revealed' : ''} ${isPicked ? 'picked' : ''}`}
              onClick={() => handlePick(idx)}
              disabled={revealed}
            >
              <span className="capsule-no tabular">NO.0{idx + 1}</span>
              {revealed ? (
                <>
                  <SteelBallIcon size={28} />
                  <span className="capsule-val tabular">{stake} 珠</span>
                  <span className="capsule-tag">{isPicked ? '已抽中' : '擦肩而过'}</span>
                </>
              ) : (
                <>
                  <span className="capsule-mystery">?</span>
                  <span className="capsule-tag">点击拆封</span>
                </>
              )}
            </button>
          )
        })}
      </div>
    </ModalShell>
  )
}
