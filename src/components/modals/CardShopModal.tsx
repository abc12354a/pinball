import { useState } from 'react'
import { CONFIG } from '../../config/config'
import type { GameStore } from '../../store/gameStore'
import { cardDefOf } from '../../store/wallet'
import { soundManager } from '../../audio/soundManager'
import { BoltIcon, CardsIcon, FlameIcon, GemIcon, SparkleIcon, SteelBallIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface CardShopModalProps {
  store: GameStore
  onClose: () => void
  onEquipSkin: (color: string, glow: string) => void
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warn') => void
}

function CardEmblem({ id }: { id: string }) {
  if (id === 'legend') return <FlameIcon size={20} style={{ color: 'var(--brass-bright)' }} />
  if (id === 'epic') return <GemIcon size={20} style={{ color: 'var(--brass-bright)' }} />
  if (id === 'lucky') return <SparkleIcon size={20} style={{ color: 'var(--jade-bright)' }} />
  if (id === 'sustain') return <BoltIcon size={20} style={{ color: 'var(--jade-bright)' }} />
  return <SteelBallIcon size={20} />
}

export default function CardShopModal({
  store,
  onClose,
  onEquipSkin,
  onNotify
}: CardShopModalProps) {
  const [activeTab, setActiveTab] = useState('album')
  const p = store.player
  const sustainCount = p.cards['sustain'] ?? 0

  const handleRedeem = () => {
    if (store.redeem()) {
      soundManager.playCoin()
      onNotify(`续航卡兑换 +${cardDefOf('sustain')?.redeemBalls ?? 20} 颗弹珠`, 'success')
    } else {
      onNotify('暂无可用续航卡', 'warn')
    }
  }

  const handleBuySkin = (skinId: string) => {
    const skin = CONFIG.shop.skins.find((s) => s.id === skinId)
    if (!skin) return
    if (store.buySkin(skinId)) {
      soundManager.playCoin()
      onEquipSkin(skin.color, skin.glow)
      onNotify(`已解锁并装配「${skin.name}」`, 'success')
    } else {
      onNotify('积分不足，前往卡片模式赚取积分', 'warn')
    }
  }

  const handleEquipSkin = (skinId: string) => {
    const skin = CONFIG.shop.skins.find((s) => s.id === skinId)
    if (!skin) return
    if (store.equipSkin(skinId)) {
      soundManager.vibrate('light')
      onEquipSkin(skin.color, skin.glow)
      onNotify(`已切换外观「${skin.name}」`, 'info')
    }
  }

  const handleBuyPack = (packId: string) => {
    const pack = CONFIG.shop.packs.find((x) => x.id === packId)
    if (!pack) return
    if (store.buyBallPack(packId)) {
      soundManager.playCoin()
      onNotify(`积分兑换成功 +${pack.balls} 弹珠`, 'success')
    } else {
      onNotify('积分不足', 'warn')
    }
  }

  return (
    <ModalShell
      title="卡牌工坊与积分商城"
      icon={<CardsIcon size={18} />}
      tabs={[
        { id: 'album', label: '卡牌图鉴' },
        { id: 'synergy', label: '收集羁绊' },
        { id: 'shop', label: '积分商城' }
      ]}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onClose={onClose}
    >
      {activeTab === 'album' && (
        <>
          <div className="card-album-grid">
            {CONFIG.cardPool.map((c) => {
              const count = p.cards[c.id] ?? 0
              return (
                <div
                  key={c.id}
                  className={`album-card r-${c.rarity} ${count === 0 ? 'locked' : ''}`}
                >
                  <span className={`rarity-tag r-${c.rarity}`}>{c.rarity}</span>
                  <div className="album-emblem">
                    <CardEmblem id={c.id} />
                  </div>
                  <div className="album-name">{c.name}</div>
                  <div className="album-desc">
                    {c.type === 'sustain' ? `可兑换 +${c.redeemBalls} 珠` : `面值 +${c.points} 积分`}
                  </div>
                  <div className="album-count">持有 {count} 张</div>
                </div>
              )
            })}
          </div>

          {sustainCount > 0 && (
            <button type="button" className="btn-brass" style={{ width: '100%' }} onClick={handleRedeem}>
              使用 1 张续航补给卡兑换 +{cardDefOf('sustain')?.redeemBalls ?? 20} 颗弹珠（剩 {sustainCount} 张）
            </button>
          )}
        </>
      )}

      {activeTab === 'synergy' && (
        <div className="list-stack">
          {[
            {
              id: 'sustain',
              title: '续航补给线',
              desc: '持有续航补给卡，随时兑换 20 颗应急弹珠保障续航'
            },
            {
              id: 'lucky',
              title: '幸运光环',
              desc: '集齐四叶幸运卡，点亮卡片图鉴进阶荣誉'
            },
            {
              id: 'legend',
              title: '御守锦鲤降世',
              desc: '持有 SSR 御守锦鲤卡，达成最高稀有度收集里程碑'
            }
          ].map((item) => {
            const active = (p.cards[item.id] ?? 0) > 0
            return (
              <div key={item.id} className={`list-row-card ${active ? 'highlight' : ''}`}>
                <div className="row-info">
                  <div className="row-title">{item.title}</div>
                  <div className="row-sub">{item.desc}</div>
                </div>
                <span
                  className={`rarity-tag ${active ? 'r-R' : ''}`}
                  style={{ flexShrink: 0 }}
                >
                  {active ? '已激活' : '未解锁'}
                </span>
              </div>
            )
          })}
        </div>
      )}

      {activeTab === 'shop' && (
        <>
          <div className="section-caption">
            <span>母球材质外观</span>
            <span className="tabular">当前积分 {p.points}</span>
          </div>
          <div className="skin-grid">
            {CONFIG.shop.skins.map((skin) => {
              const unlocked = p.unlockedSkins.includes(skin.id)
              const equipped = p.activeSkin === skin.id
              return (
                <div key={skin.id} className="skin-tile">
                  <div
                    className="skin-orb"
                    style={{
                      background: `radial-gradient(circle at 35% 30%, #ffffff, ${skin.color} 46%, ${skin.glow} 100%)`,
                      boxShadow: `0 6px 16px ${skin.glow}55`
                    }}
                  />
                  <div className="album-name">{skin.name}</div>
                  <div className="album-desc tabular">
                    {unlocked ? '已拥有' : `${skin.price} 积分`}
                  </div>
                  {unlocked ? (
                    <button
                      type="button"
                      className={equipped ? 'btn-ghost' : 'btn-brass'}
                      disabled={equipped}
                      style={{ width: '100%', padding: '7px 10px' }}
                      onClick={() => handleEquipSkin(skin.id)}
                    >
                      {equipped ? '装配中' : '装配'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-brass"
                      disabled={p.points < skin.price}
                      style={{ width: '100%', padding: '7px 10px' }}
                      onClick={() => handleBuySkin(skin.id)}
                    >
                      兑换解锁
                    </button>
                  )}
                </div>
              )
            })}
          </div>

          <div className="section-caption" style={{ marginTop: '6px' }}>
            <span>积分兑换弹珠包</span>
          </div>
          <div className="list-stack">
            {CONFIG.shop.packs.map((pack) => (
              <div key={pack.id} className="list-row-card">
                <div className="row-info">
                  <div className="row-title">{pack.name}</div>
                  <div className="row-sub tabular">
                    +{pack.balls} 颗弹珠 · 消耗 {pack.costPoints} 积分
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-brass"
                  disabled={p.points < pack.costPoints}
                  onClick={() => handleBuyPack(pack.id)}
                >
                  兑换
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </ModalShell>
  )
}
