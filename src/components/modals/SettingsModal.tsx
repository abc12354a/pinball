import { useState } from 'react'
import { getMachineDef } from '../../config/config'
import type { GameStore } from '../../store/gameStore'
import { soundManager } from '../../audio/soundManager'
import { SlidersIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface SettingsModalProps {
  store: GameStore
  soundOn: boolean
  onToggleSound: () => void
  onClose: () => void
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warn') => void
}

export default function SettingsModal({
  store,
  soundOn,
  onToggleSound,
  onClose,
  onNotify
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState('guide')
  const [hapticsOn, setHapticsOn] = useState(soundManager.isHapticsEnabled())
  const [confirmReset, setConfirmReset] = useState(false)
  const machine = getMachineDef(store.player.activeMachine)

  const toggleHaptics = () => {
    const next = !hapticsOn
    setHapticsOn(next)
    soundManager.setHapticsEnabled(next)
    if (next) soundManager.vibrate('medium')
  }

  const handleReset = () => {
    if (!confirmReset) {
      setConfirmReset(true)
      return
    }
    store.reset()
    setConfirmReset(false)
    onNotify('存档已重置，恢复出厂新机状态', 'info')
    onClose()
  }

  return (
    <ModalShell
      title="规则说明与机台设置"
      icon={<SlidersIcon size={18} />}
      tabs={[
        { id: 'guide', label: '玩法与赔率' },
        { id: 'settings', label: '音效与存档' }
      ]}
      activeTab={activeTab}
      onTabChange={(id) => {
        setActiveTab(id)
        setConfirmReset(false)
      }}
      onClose={onClose}
    >
      {activeTab === 'guide' && (
        <div className="list-stack">
          <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row-title">
              1. 当前机台赔率表（{machine.code} · {machine.name}）
            </div>
            <div className="row-sub">
              单局 5 颗起投、上限 50 颗。点击顶栏左上角机台徽章可切换 NO.04 均衡机 / NO.07 狂暴高倍机（最高 20× + 4 颗弹跳钉）/ NO.09 集卡专机（双翡翠抽卡槽）！
            </div>
            <div className="paytable-row">
              {machine.multLevels.map((m) => (
                <div key={m} className="paytable-cell">
                  <span className="paytable-mult">{m}×</span>
                  <span className="paytable-lamps">
                    亮 {machine.litPatternByMult[m]?.length ?? 1} 灯
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row-title">2. 顶部滑动奖励门（Bonus Gate）& 充能喷泉</div>
            <div className="row-sub">
              钉阵上方有一道持续巡航的发光黄铜奖励门，看准时机发射让母球穿过即可在弹珠模式即时追加 +2× 倍数（卡片模式白送 +1 赠卡）！撞击红白金弹跳钉 5 次引爆【充能喷泉 +{machine.overdriveRewardBalls} 珠】。
            </div>
          </div>

          <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row-title">3. 老板暗箱免费局与中奖翻倍挑战</div>
            <div className="row-sub">
              连续 3 局未中后有概率触发【老板暗箱盲盒局】（连黑 5 局必出），3 选 1 抽取 5–50 颗免费筹码 0 成本发射！单局赢得 ≥ 25 珠还可选择【翻倍闪电球】（12 轨亮 6 灯，50% 胜率直接翻倍）。
            </div>
          </div>

          <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row-title">4. 积分获取规则与积分黑市</div>
            <div className="row-sub">
              弹珠模式命中按退珠数直接送基础积分（每 15 珠 +1 分，至少 +1 分），且退珠每满 30 颗必抽 1 张实卡叠加卡面分；卡片模式抽卡数随投注档位梯度提升（1–4 张），高倍大幅提升稀有卡概率；付费局未中也有参与保底积分（每 10 珠 +1 分）。积分可在【卡册 → 积分黑市】兑换 5 款黑科技道具与解锁新机台！
            </div>
          </div>
        </div>
      )}

      {activeTab === 'settings' && (
        <div className="list-stack">
          <div className="list-row-card">
            <div className="row-info">
              <div className="row-title">机械合成音效</div>
              <div className="row-sub">Web Audio 实时合成碰钉、棘轮与中奖落珠声</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={soundOn}
              className={`switch-track ${soundOn ? 'on' : ''}`}
              onClick={onToggleSound}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="list-row-card">
            <div className="row-info">
              <div className="row-title">移动端触感震动</div>
              <div className="row-sub">拉杆棘轮、撞击黄金钉与中奖时的物理反馈</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hapticsOn}
              className={`switch-track ${hapticsOn ? 'on' : ''}`}
              onClick={toggleHaptics}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="list-row-card">
            <div className="row-info">
              <div className="row-title" style={{ color: '#ff9a8f' }}>
                重置本地存档
              </div>
              <div className="row-sub">
                {confirmReset
                  ? '再次点击确认清零所有弹珠、卡册、外观与成就进度'
                  : '清空浏览器本地数据并恢复初始 100 颗体验弹珠'}
              </div>
            </div>
            <button type="button" className="btn-danger" onClick={handleReset}>
              {confirmReset ? '确认清空' : '重置数据'}
            </button>
          </div>
        </div>
      )}
    </ModalShell>
  )
}
