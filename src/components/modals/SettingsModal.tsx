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
              1. 7 大特色实体机台（当前：{machine.code} · {machine.name}）
            </div>
            <div className="row-sub">
              点击左上角机台徽标可切换：NO.04 经典机（鎏金重球 + FEVER 十连珠狂潮）、NO.07 狂暴高倍机（4×–20× + 累计 JACKPOT 大奖池）、NO.09 集卡专机（双翡翠槽 + 赏金电弧钉）、NO.13 命运改装机（3 局契约 3 选 1 肉鸽构筑，含双刃剑/物理变异/甜蜜点）、NO.18 破核打砖块机（跨局 Boss 晶核破核爆仓）、NO.21 量子传送门机（蓝进橙出无限循环 +2×）、NO.24 脉冲微操机（100% 纯自由物理 + 空中电磁上挑压哨救球）！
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
            <div className="row-title">2. 顶部滑动奖励门、听牌慢动作 & 充能喷泉</div>
            <div className="row-sub">
              看准时机穿门即时 +2×（NO.13 双门巡航可连穿 +4×，NO.21 量子跃迁后可二次穿门）；高倍单灯 / 翻倍 / 鎏金球逼近底部亮灯轨道时触发电影级 0.38× 听牌慢动作特写！撞击弹跳钉满格引爆【充能喷泉 +{machine.overdriveRewardBalls} 珠】。
            </div>
          </div>

          <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row-title">3. 20 局百珠冲榜挑战赛（按机台分榜）& 免费盲盒 / 翻倍局</div>
            <div className="row-sub">
              机台陈列室可开启【20 局冲榜挑战赛】（独立 100 珠沙盒冲 S+，7 台机台各自独立分榜）；连黑 3–5 局触发【老板暗箱免费盲盒局】，单局赢 ≥ 25 珠可搏【翻倍闪电球】。
            </div>
          </div>

          <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row-title">4. 纯弹珠换积分 & 稀有图鉴永久光环</div>
            <div className="row-sub">
              积分严格按获得弹珠换算（每赢 10 珠 +1 分，中奖至少 +1 分）。赢满 40 珠起触发图鉴出卡（R 5.5% / SR 2.0% / SSR 0.5%），点亮即永久激活光环：R 奖励门 +15% 宽、SR 4 撞即喷泉、SSR 全机台退珠 +5% + 锦鲤金边！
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
              <div className="row-title" style={{ color: 'var(--md-sys-color-error)' }}>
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
