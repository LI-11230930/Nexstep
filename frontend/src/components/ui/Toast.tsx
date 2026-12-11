import { CheckCircle2, AlertCircle, Info, ArrowRight } from 'lucide-react'

export interface ToastAction {
  label?: string
  onClick: () => void
}

export interface ToastMessage {
  id: number
  text: string
  tone?: 'ok' | 'error' | 'info'
  action?: ToastAction
}

export function ToastStack({
  items,
  onDismiss,
}: {
  items: ToastMessage[]
  onDismiss?: (id: number) => void
}) {
  if (items.length === 0) return null
  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 pointer-events-none">
      {items.map((item) => {
        const clickable = Boolean(item.action)
        const handleClick = () => {
          if (!item.action) return
          item.action.onClick()
          onDismiss?.(item.id)
        }
        return (
          <div
            key={item.id}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
            onClick={clickable ? handleClick : undefined}
            onKeyDown={
              clickable
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      handleClick()
                    }
                  }
                : undefined
            }
            className={`pointer-events-auto glass-dock flex items-center gap-2 rounded-xl border border-[var(--border-strong)] px-3.5 py-2.5 text-[12.5px] text-[var(--text-primary)] shadow-2xl ${
              clickable ? 'cursor-pointer transition-transform hover:scale-[1.01] hover:border-[var(--accent)]' : ''
            }`}
          >
            {item.tone === 'error' ? (
              <AlertCircle className="h-4 w-4 text-[var(--rose)] shrink-0" />
            ) : item.tone === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 text-[var(--emerald)] shrink-0" />
            ) : (
              <Info className="h-4 w-4 text-[var(--accent)] shrink-0" />
            )}
            <span>{item.text}</span>
            {item.action && (
              <span className="ml-1 inline-flex items-center gap-0.5 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                {item.action.label || '前往查看'}
                <ArrowRight className="h-3 w-3" />
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}
