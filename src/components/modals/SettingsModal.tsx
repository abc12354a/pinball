import { useState } from 'react'
import { CONFIG } from '../../config/config'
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
            <div className="row-title">1. 投珠、摇倍与亮灯轨道</div>
            <div className="row-sub">
              单局 5 颗起投、上限 50 颗。点击【开始摇倍】后机械翻页鼓摇出 2×～10× 倍数并点亮对应数量的目标红灯；亮灯后的 6 秒加注窗口内可继续加注，也可直接拉杆发射。
            </div>
            <div className="paytable-row">
              {CONFIG.mult.levels.map((m) => (
                <div key={m} className="paytable-cell">
                  <span className="paytable-mult">{m}×</span>
                  <span className="paytable-lamps">
                    亮 {CONFIG.lanes.litPatternByMult[m]?.length ?? 1} 灯
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row-title">2. 黄金蘑菇钉与 FEVER 连击</div>
            <div className="row-sub">
              钉阵中段镶嵌 2 颗皇家鎏金弹跳钉，每次撞击即刻回弹并奖励 +1 弹珠。连续中奖累计 COMBO 收益加成，3 连胜自动激活【FEVER 狂热】，下局保底额外多亮 1 盏灯。
            </div>
          </div>

          <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row-title">3. 弹珠模式 ⇄ 卡片模式</div>
            <div className="row-sub">
              弹珠模式命中即返还「投注 × 倍数」颗弹珠；卡片模式命中率提升至 3 倍，命中直接抽取 1～3 张图鉴卡片（含 SSR 锦鲤卡与可兑珠的续航卡）。
            </div>
          </div>

          <div className="list-row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row-title">4. 操作方式与快捷键</div>
            <div className="row-sub">
              支持下拉右侧弹簧拉杆、直接按住机台画布蓄力，或使用键盘：数字键 1/2/3/4 投珠，Enter 开始，按住 Space 蓄力、松手发射。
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
