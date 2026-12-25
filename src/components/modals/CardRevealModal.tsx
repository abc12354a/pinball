import { useEffect, useState } from 'react'
import { CONFIG, type CardDef } from '../../config/config'
import { soundManager } from '../../audio/soundManager'
import { BoltIcon, FlameIcon, GemIcon, PinballLogoIcon, SparkleIcon, SteelBallIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface CardRevealModalProps {
  cardIds: string[]
  onClose: () => void
}

function CardArt({ id }: { id: string }) {
  if (id === 'legend') return <FlameIcon size={30} style={{ color: 'var(--brass-bright)' }} />
  if (id === 'epic') return <GemIcon size={30} style={{ color: 'var(--brass-bright)' }} />
  if (id === 'lucky') return <SparkleIcon size={30} style={{ color: 'var(--jade-bright)' }} />
  if (id === 'sustain') return <BoltIcon size={30} style={{ color: 'var(--jade-bright)' }} />
  return <SteelBallIcon size={30} />
}

export default function CardRevealModal({ cardIds, onClose }: CardRevealModalProps) {
  const [flipped, setFlipped] = useState<boolean[]>(() => cardIds.map(() => false))

  const cards: CardDef[] = cardIds.map(
    (id) =>
      CONFIG.cardPool.find((c) => c.id === id) ?? {
        id,
        name: '纪念卡',
        type: 'base',
        points: 1,
        redeemBalls: 0,
        rarity: 'N',
        weight: 0
      }
  )

  useEffect(() => {
    const t = window.setTimeout(() => soundManager.playCardFlip(), 220)
    return () => window.clearTimeout(t)
  }, [])

  const revealOne = (idx: number) => {
    if (flipped[idx]) return
    setFlipped((prev) => {
      const next = [...prev]
      next[idx] = true
      return next
    })
    const card = cards[idx]
    if (card.rarity === 'SSR' || card.rarity === 'SR') {
      soundManager.playSSRShine()
    } else {
      soundManager.playCardFlip()
    }
  }

  const revealAll = () => {
    let delay = 0
    cards.forEach((card, idx) => {
      if (!flipped[idx]) {
        window.setTimeout(() => {
          setFlipped((prev) => {
            const next = [...prev]
            next[idx] = true
            return next
          })
          if (card.rarity === 'SSR' || card.rarity === 'SR') {
            soundManager.playSSRShine()
          } else {
            soundManager.playCardFlip()
          }
        }, delay)
        delay += 130
      }
    })
  }

  const allFlipped = flipped.every(Boolean)
  const hasSSR = cards.some((c) => c.rarity === 'SSR')

  return (
    <ModalShell
      title={hasSSR ? '御守降临 · 抽中传说 SSR 卡！' : '出卡结算 · 点击卡面揭晓'}
      icon={<SparkleIcon size={18} />}
      onClose={onClose}
      footer={
        !allFlipped ? (
          <button type="button" className="btn-brass" onClick={revealAll}>
            全部翻开
          </button>
        ) : (
          <button type="button" className="btn-brass" onClick={onClose}>
            全部收入卡册
          </button>
        )
      }
    >
      <div className="reveal-stage">
        {cards.map((card, idx) => {
          const isFlipped = flipped[idx]
          return (
            <button
              key={idx}
              type="button"
              className={`flip-card ${isFlipped ? 'flipped' : ''}`}
              onClick={() => revealOne(idx)}
              aria-label={isFlipped ? `${card.rarity} ${card.name}` : '点击翻开卡片'}
            >
              <div className="flip-inner">
                <div className="flip-face flip-back">
                  <PinballLogoIcon size={26} />
                  <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.12em' }}>
                    PINBALL
                  </span>
                  <span style={{ fontSize: '10px', color: 'rgba(255, 255, 255, 0.82)' }}>点击翻开</span>
                </div>

                <div className={`flip-face flip-front r-${card.rarity}`}>
                  <span className={`rarity-tag r-${card.rarity}`}>{card.rarity}</span>
                  <CardArt id={card.id} />
                  <div style={{ textAlign: 'center' }}>
                    <div className="album-name">{card.name}</div>
                    <div className="album-desc" style={{ marginTop: '2px' }}>
                      {card.redeemBalls > 0
                        ? `可兑 +${card.redeemBalls} 珠`
                        : card.rarity === 'SSR'
                          ? '传说藏品 · 0.5% 极稀'
                          : card.rarity === 'SR'
                            ? '史诗藏品 · 2% 稀有'
                            : card.rarity === 'R'
                              ? '幸运藏品 · 5.5% 稀有'
                              : '常规纪念收藏'}
                    </div>
                  </div>
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </ModalShell>
  )
}
