import { CONFIG, type ModifierCategory, type ModifierDef, type ModifierId } from '../../config/config'
import { BoltIcon, SparkleIcon } from '../Icons'
import ModalShell from './ModalShell'

export interface ModifierDraftModalProps {
  choices: ModifierDef[]
  existingModifiers: ModifierId[]
  cycleRound: number
  canSkip: boolean
  onSelect: (id: ModifierId) => void
  onSkip: () => void
  onClose: () => void
}

const CATEGORY_META: Record<ModifierCategory, { label: string; className: string }> = {
  risk: { label: '高危双刃剑', className: 'cat-risk' },
  physics: { label: '物理变异', className: 'cat-physics' },
  skill: { label: '技巧机关', className: 'cat-skill' }
}

export default function ModifierDraftModal({
  choices,
  existingModifiers,
  cycleRound,
  canSkip,
  onSelect,
  onSkip,
  onClose
}: ModifierDraftModalProps) {
  const isSecondPick = existingModifiers.length > 0
  const heldDefs = existingModifiers
    .map((id) => CONFIG.modifiers.find((m) => m.id === id))
    .filter((m): m is ModifierDef => Boolean(m))

  return (
    <ModalShell
      title={
        isSecondPick
          ? `命运改装 · 追加协同词条（第 ${cycleRound + 1}/${CONFIG.roguelike.cycleRounds} 局）`
          : `命运改装 · 3 选 1 词条构筑（3 局契约）`
      }
      icon={<SparkleIcon size={18} />}
      onClose={onClose}
      footer={
        canSkip ? (
          <button type="button" className="btn-ghost" onClick={onSkip}>
            跳过追加，保持当前词条
          </button>
        ) : (
          <button type="button" className="btn-ghost" onClick={onClose}>
            稍后再选
          </button>
        )
      }
    >
      <div className="list-row-card highlight" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '6px' }}>
        <div className="row-title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <BoltIcon size={15} />
          <span>
            {isSecondPick
              ? '最多搭载 2 张词条联动，将在本周期剩余 2 局同时生效'
              : '每 3 局为一个改装周期，自由搭配双刃剑 / 物理变异 / 蓄力技巧'}
          </span>
        </div>
        {heldDefs.length > 0 && (
          <div className="row-sub">
            当前已搭载：
            <strong>{heldDefs.map((d) => `【${d.name}】${d.badge}`).join(' + ')}</strong>
          </div>
        )}
      </div>

      <div className="draft-card-list">
        {choices.map((mod) => {
          const cat = CATEGORY_META[mod.category]
          return (
            <button
              key={mod.id}
              id={`draft-mod-${mod.id}`}
              type="button"
              className={`draft-card ${cat.className}`}
              onClick={() => onSelect(mod.id)}
            >
              <div className="draft-card-top">
                <span className={`draft-cat-chip ${cat.className}`}>{cat.label}</span>
                <span className="draft-badge tabular">{mod.badge}</span>
              </div>
              <div className="draft-card-title">{mod.name}</div>
              <div className="draft-card-rows">
                <div className="draft-row upside">
                  <span className="draft-dot">+</span>
                  <span>{mod.upside}</span>
                </div>
                <div className="draft-row tradeoff">
                  <span className="draft-dot">!</span>
                  <span>{mod.tradeoff}</span>
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </ModalShell>
  )
}
