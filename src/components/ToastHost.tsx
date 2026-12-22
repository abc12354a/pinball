export interface ToastItem {
  id: number
  text: string
  tone?: 'info' | 'success' | 'warn'
}

export interface ToastHostProps {
  toasts: ToastItem[]
}

export default function ToastHost({ toasts }: ToastHostProps) {
  if (toasts.length === 0) return null
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-pill ${t.tone ?? 'info'}`}>
          {t.text}
        </div>
      ))}
    </div>
  )
}
