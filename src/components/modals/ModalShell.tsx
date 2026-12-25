import { useEffect, type ReactNode } from 'react'
import { CloseIcon } from '../Icons'

export interface ModalShellProps {
  title: string
  icon?: ReactNode
  tabs?: { id: string; label: string }[]
  activeTab?: string
  onTabChange?: (id: string) => void
  onClose: () => void
  footer?: ReactNode
  children: ReactNode
}

export default function ModalShell({
  title,
  icon,
  tabs,
  activeTab,
  onTabChange,
  onClose,
  footer,
  children
}: ModalShellProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-drag-handle" aria-hidden="true" />
        <div className="modal-header">
          <h2 className="modal-title">
            {icon && <span className="modal-title-icon">{icon}</span>}
            <span>{title}</span>
          </h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="关闭弹窗">
            <CloseIcon size={16} />
          </button>
        </div>

        {tabs && tabs.length > 0 && (
          <div className="modal-tabs" role="tablist">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`modal-tab ${activeTab === tab.id ? 'active' : ''}`}
                onClick={() => onTabChange?.(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        <div className="modal-body">{children}</div>

        <div className="modal-footer">
          {footer ?? (
            <button type="button" className="btn-brass" onClick={onClose}>
              完成
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
