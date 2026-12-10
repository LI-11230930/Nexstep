import { useCallback, useEffect, useState } from 'react'
import { BellRing, CheckCheck, ArrowRight, UserCheck } from 'lucide-react'
import { api, type NotificationItem } from '../lib/api'
import { cn, formatShortDate } from '../lib/utils'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { SourceAccountsModal } from '../components/SourceAccountsModal'
import type { NavTab } from '../components/ui/CommandPalette'

interface InboxViewProps {
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
  onNavigate: (tab: NavTab) => void
  onUnreadChange?: (n: number) => void
}

const VALID_NAV_TABS: readonly string[] = ['today', 'review', 'data', 'queue', 'insights', 'inbox', 'settings']

export function InboxView({ onToast, onNavigate, onUnreadChange }: InboxViewProps) {
  const [items, setItems] = useState<NotificationItem[]>([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(true)
  const [accountsOpen, setAccountsOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.fetchNotifications(false)
      setItems(res.items)
      setUnread(res.unread_count)
      onUnreadChange?.(res.unread_count)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载消息失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [onToast, onUnreadChange])

  useEffect(() => {
    void load()
  }, [load])

  const markAllRead = async () => {
    try {
      const res = await api.markNotificationsRead()
      onToast(`已将 ${res.marked} 条消息标为已读`, 'ok')
      await load()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败', 'error')
    }
  }

  const resolveTab = (actionTab?: string): NavTab => {
    const raw = (actionTab || '').trim().toLowerCase()
    if (VALID_NAV_TABS.includes(raw)) return raw as NavTab
    if (raw === 'detail') return 'review'
    return 'review'
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-[780px] flex-col overflow-hidden">
      <header className="reveal-block flex flex-wrap items-center justify-between gap-3 pb-4 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[18px] font-semibold tracking-tight text-[var(--text-primary)]">信号通知流</h1>
            <Badge tone={unread > 0 ? 'signal' : 'neutral'} className="font-mono-num">
              {unread} 未读
            </Badge>
          </div>
          <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
            本地桌面弹窗与应用内简报回执历史记录
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="signal" size="xs" onClick={() => setAccountsOpen(true)}>
            <UserCheck className="h-3.5 w-3.5" />
            账号与 HR 邀请
          </Button>
          <Button
            variant="outline"
            size="xs"
            onClick={async () => {
              try {
                await api.sendTestNotification()
                onToast('已触发测试桌面提醒', 'ok')
                await load()
              } catch (err) {
                onToast(err instanceof Error ? err.message : '发送失败', 'error')
              }
            }}
          >
            <BellRing className="h-3.5 w-3.5 text-[var(--accent)]" />
            发送测试提醒
          </Button>
          <Button variant="secondary" size="xs" disabled={unread === 0} onClick={() => void markAllRead()}>
            <CheckCheck className="h-3.5 w-3.5 text-[var(--emerald)]" />
            全部标为已读
          </Button>
        </div>
      </header>

      <div
        className="reveal-block flex-1 min-h-0 overflow-y-auto pl-6 pr-1"
        style={{ animationDelay: '70ms' }}
      >
        {loading && items.length === 0 ? (
          <div className="flex h-48 items-center justify-center text-[13px] text-[var(--text-muted)]">
            正在加载信号时间轴...
          </div>
        ) : items.length === 0 ? (
          <div className="flex h-48 items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] text-[13px] text-[var(--text-muted)]">
            暂无消息通知记录
          </div>
        ) : (
          <div className="relative border-l border-[var(--border-strong)] pl-6 space-y-3.5 pb-4">
            {items.map((item) => (
              <div
                key={item.id}
                className={cn(
                  'relative rounded-2xl border bg-[var(--bg-surface)] px-5 py-4 transition-opacity',
                  item.is_read
                    ? 'border-[var(--border-subtle)] opacity-70'
                    : 'border-[var(--accent-border)]',
                )}
              >
                <span
                  className={cn(
                    'absolute -left-[29px] top-5 h-2.5 w-2.5 rounded-full border-2 border-[var(--bg-canvas)]',
                    item.is_read ? 'bg-[var(--text-muted)]' : 'bg-[var(--accent)]',
                  )}
                />
                <div className="flex items-start justify-between gap-3">
                  <div className="text-[14px] font-semibold text-[var(--text-primary)]">{item.title}</div>
                  <span className="font-mono-num shrink-0 text-[11px] text-[var(--text-muted)]">
                    {formatShortDate(item.created_at)}
                  </span>
                </div>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">{item.body}</p>
                <div className="mt-3 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Badge tone={item.is_read ? 'neutral' : 'signal'}>{item.category}</Badge>
                    {!item.is_read && <Badge tone="warn">未读</Badge>}
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate(resolveTab(item.action_tab))}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    前往对应板块 <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <SourceAccountsModal
        open={accountsOpen}
        onClose={() => setAccountsOpen(false)}
        onToast={onToast}
      />
    </div>
  )
}
