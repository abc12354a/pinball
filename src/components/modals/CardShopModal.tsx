import { useState } from 'react'
import { CONFIG, type GadgetId } from '../../config/config'
import type { GameStore } from '../../store/gameStore'
import { cardDefOf } from '../../store/wallet'
import { soundManager } from '../../audio/soundManager'
import { BoltIcon, CardsIcon, FlameIcon, GemIcon, SparkleIcon, SteelBallIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface CardShopModalProps {
  store: GameStore
  initialTab?: 'gadgets' | 'album' | 'shop'
  onClose: () => void
  onEquipSkin: (color: string, glow: string) => void
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warn') => void
}

function CardEmblem({ id }: { id: string }) {
  if (id === 'legend') return <FlameIcon size={20} style={{ color: 'var(--vermilion)' }} />
  if (id === 'epic') return <GemIcon size={20} style={{ color: 'var(--marigold-deep)' }} />
  if (id === 'lucky') return <SparkleIcon size={20} style={{ color: 'var(--jade)' }} />
  if (id === 'sustain') return <BoltIcon size={20} style={{ color: 'var(--jade)' }} />
  return <SteelBallIcon size={20} />
}

export default function CardShopModal({
  store,
  initialTab = 'gadgets',
  onClose,
  onEquipSkin,
  onNotify
}: CardShopModalProps) {
  const [activeTab, setActiveTab] = useState<string>(initialTab)
  const p = store.player
  const sustainCount = p.cards['sustain'] ?? 0

  const handleBuyGadget = (id: GadgetId) => {
    const def = CONFIG.gadgets.find((g) => g.id === id)
    if (!def) return
    if (store.buyGadget(id)) {
      soundManager.playCoin()
      onNotify(`已购入「${def.name}」×1`, 'success')
    } else {
      onNotify(`积分不足（需要 ${def.costPoints} 积分，赢得弹珠即可赚取）`, 'warn')
    }
  }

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
      onNotify('积分不足，命中亮灯赢得弹珠可获积分', 'warn')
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
      title="黑科技道具与图鉴工坊"
      icon={<CardsIcon size={18} />}
      tabs={[
        { id: 'gadgets', label: '积分黑市' },
        { id: 'album', label: '稀有图鉴' },
        { id: 'shop', label: '外观与补给' }
      ]}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onClose={onClose}
    >
      {activeTab === 'gadgets' && (
        <>
          <div className="hardware-label">
            <span>黑科技作弊道具 · 局内快捷槽一键激活</span>
            <span className="tabular">当前积分 {p.points}</span>
          </div>
          <div className="list-stack">
            {CONFIG.gadgets.map((g) => {
              const owned = p.gadgets[g.id] ?? 0
              return (
                <div key={g.id} className={`list-row-card ${owned > 0 ? 'highlight' : ''}`}>
                  <div className="row-info">
                    <div className="row-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span>{g.name}</span>
                      <span className="rarity-tag r-SR">{g.timing}</span>
                      {owned > 0 && <span className="rarity-tag r-R">持有 ×{owned}</span>}
                    </div>
                    <div className="row-sub">{g.desc}</div>
                  </div>
                  <button
                    id={`buy-gadget-${g.id}`}
                    type="button"
                    className="btn-brass tabular"
                    disabled={p.points < g.costPoints}
                    style={{ flexShrink: 0 }}
                    onClick={() => handleBuyGadget(g.id)}
                  >
                    {g.costPoints} 积分
                  </button>
                </div>
              )
            })}
          </div>
        </>
      )}

      {activeTab === 'album' && (
        <>
          <div className="hardware-label">
            <span>点亮稀有图鉴永久激活全机台光环 · SSR 基础 0.5%</span>
            <span className="tabular">满 {CONFIG.card.perCard} 珠出卡</span>
          </div>
          <div className="card-album-grid">
            {CONFIG.cardPool.map((c) => {
              const count = p.cards[c.id] ?? 0
              const relicCopy =
                c.id === 'lucky'
                  ? '光环：奖励门 +15% 宽'
                  : c.id === 'epic'
                    ? '光环：4 撞弹跳即喷泉'
                    : c.id === 'legend'
                      ? '光环：退珠 +5%·金边'
                      : null
              return (
                <div
                  key={c.id}
                  className={`album-card r-${c.rarity} ${count === 0 ? 'locked' : ''}`}
                >
                  <span className={`rarity-tag r-${c.rarity}`}>
                    {c.rarity}
                    {relicCopy && count > 0 ? ' · 光环激活' : ''}
                  </span>
                  <div className="album-emblem">
                    <CardEmblem id={c.id} />
                  </div>
                  <div className="album-name">{c.name}</div>
                  <div className="album-desc">
                    {c.type === 'sustain'
                      ? `可兑换 +${c.redeemBalls} 珠`
                      : `基础掉率 ${(c.weight / 10).toFixed(1)}%`}
                  </div>
                  {relicCopy && (
                    <div
                      className="album-desc"
                      style={{
                        color: count > 0 ? 'var(--jade)' : 'var(--ink-muted)',
                        fontWeight: 700
                      }}
                    >
                      {relicCopy}
                    </div>
                  )}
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

      {activeTab === 'shop' && (
        <>
          <div className="hardware-label">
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

          <div className="hardware-label" style={{ marginTop: '6px' }}>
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
