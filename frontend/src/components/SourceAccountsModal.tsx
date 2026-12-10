import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  Mail,
  MessageSquareHeart,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { cn } from '../lib/utils'
import { Badge } from './ui/Badge'
import { Button } from './ui/Button'

interface SourceAccountsModalProps {
  open: boolean
  onClose: () => void
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

interface SourceInvitation {
  hr_name: string
  company: string
  job_title: string
  message: string
  time: string
  unread: number
  is_invitation?: boolean
  url: string
}

interface SourcePlatformItem {
  id: string
  name: string
  home_url: string
  messages_url: string
  supports_live_scan: boolean
  description: string
  job_count: number
  status: 'logged_in' | 'needs_login' | 'unknown' | 'error'
  account_name: string
  unread_count: number
  invitation_count: number
  invitations: SourceInvitation[]
  checked_at: string
  note: string
}

export function SourceAccountsModal({ open, onClose, onToast }: SourceAccountsModalProps) {
  const [platforms, setPlatforms] = useState<SourcePlatformItem[]>([])
  const [selectedId, setSelectedId] = useState<string>('zhipin')
  const [loading, setLoading] = useState(false)
  const [syncingTarget, setSyncingTarget] = useState<string | null>(null)
  const [onlyInvitations, setOnlyInvitations] = useState(false)

  const loadAccounts = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.fetchSourceAccounts()
      setPlatforms(res.platforms || [])
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取数据源账号状态失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [onToast])

  useEffect(() => {
    if (open) {
      void loadAccounts()
    }
  }, [open, loadAccounts])

  const handleSync = async (platformId?: string) => {
    setSyncingTarget(platformId || 'all')
    try {
      const res = await api.syncSourceAccounts(platformId)
      setPlatforms(res.platforms || [])
      if (res.sync_error) {
        onToast(res.sync_error, 'info')
      } else {
        const label = platformId
          ? platforms.find((p) => p.id === platformId)?.name || platformId
          : '已接入数据源'
        onToast(`${label} 账号状态与 HR 邀请已同步`, 'ok')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '同步账号与 HR 邀请失败', 'error')
    } finally {
      setSyncingTarget(null)
    }
  }

  const handleOpenPage = async (platformId: string, target: 'messages' | 'home' = 'messages') => {
    try {
      const res = await api.openSourceAccount(platformId, target)
      if (res.error) {
        onToast(res.error, 'error')
      } else {
        const name = platforms.find((p) => p.id === platformId)?.name || platformId
        onToast(`已在 Edge 采集浏览器中打开 ${name}`, 'info')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '打开页面失败', 'error')
    }
  }

  if (!open) return null

  const activePlatform = platforms.find((p) => p.id === selectedId) || platforms[0] || null
  const visibleInvitations = (activePlatform?.invitations || []).filter(
    (inv) => !onlyInvitations || inv.is_invitation || inv.unread > 0,
  )

  return (
    <div className="fixed inset-x-0 bottom-0 top-13 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
      <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                数据源账号与 HR 投递邀请中心
              </h2>
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
              直连本机持久化 Edge 浏览器，查看 Boss直聘、智联、实习僧、国聘等已接入账号登录态及 HR 发起的投递邀请与沟通动态
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="signal"
              size="xs"
              disabled={syncingTarget !== null}
              onClick={() => void handleSync()}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', syncingTarget === 'all' && 'animate-spin')} />
              {syncingTarget === 'all' ? '正在同步各平台...' : '一键同步账号与邀请'}
            </Button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body Split: Left Platform List + Right Account & HR Invitations Detail */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[300px_1fr]">
          {/* Left: Platforms */}
          <div className="overflow-y-auto border-b border-[var(--border-subtle)] p-3 space-y-2 md:border-b-0 md:border-r">
            {loading && platforms.length === 0 ? (
              <div className="py-10 text-center text-[12px] text-[var(--text-muted)]">正在加载已接入数据源...</div>
            ) : (
              platforms.map((plat) => {
                const selected = activePlatform?.id === plat.id
                return (
                  <button
                    key={plat.id}
                    type="button"
                    onClick={() => setSelectedId(plat.id)}
                    className={cn(
                      'w-full rounded-xl border p-3 text-left transition-colors cursor-pointer space-y-1.5',
                      selected
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]/50'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-1)] hover:border-[var(--border-strong)]',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">{plat.name}</span>
                      {plat.status === 'logged_in' ? (
                        <Badge tone="pass">已登录</Badge>
                      ) : plat.status === 'needs_login' ? (
                        <Badge tone="warn">需登录</Badge>
                      ) : (
                        <Badge tone="neutral">{plat.supports_live_scan ? '待检测' : '直达链接'}</Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                      <span className="font-mono-num">库内 {plat.job_count} 岗</span>
                      {plat.invitation_count > 0 && (
                        <span className="font-semibold text-[var(--accent)]">
                          {plat.invitation_count} 条 HR 动态
                        </span>
                      )}
                      {plat.unread_count > 0 && (
                        <span className="font-semibold text-[var(--rose)]">
                          {plat.unread_count} 未读
                        </span>
                      )}
                    </div>
                  </button>
                )
              })
            )}
          </div>

          {/* Right: Active Platform Details & HR Invitations */}
          <div className="flex min-h-0 flex-col overflow-hidden p-4 space-y-3">
            {activePlatform && (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-3.5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                        {activePlatform.name}
                      </h3>
                      {activePlatform.account_name && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--emerald-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--emerald)]">
                          <CheckCircle2 className="h-3 w-3" />
                          {activePlatform.account_name}
                        </span>
                      )}
                      {activePlatform.checked_at && (
                        <span className="text-[10.5px] text-[var(--text-muted)]">
                          上次检测：{activePlatform.checked_at}
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] text-[var(--text-secondary)]">
                      {activePlatform.note || activePlatform.description}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activePlatform.supports_live_scan && (
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={syncingTarget !== null}
                        onClick={() => void handleSync(activePlatform.id)}
                      >
                        <RefreshCw
                          className={cn('h-3 w-3', syncingTarget === activePlatform.id && 'animate-spin')}
                        />
                        {syncingTarget === activePlatform.id ? '同步中...' : '同步该平台邀请'}
                      </Button>
                    )}
                    <Button
                      variant="signal"
                      size="xs"
                      onClick={() => void handleOpenPage(activePlatform.id, 'messages')}
                    >
                      <Mail className="h-3 w-3" />
                      打开消息 / 邀请页
                      <ExternalLink className="h-3 w-3" />
                    </Button>
                  </div>
                </div>

                {activePlatform.status === 'needs_login' && (
                  <div className="flex items-center gap-2 rounded-xl border border-[var(--amber)]/35 bg-[var(--amber-soft)] px-3.5 py-2.5 text-[12px] text-[var(--amber)]">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    <span>
                      当前 {activePlatform.name} 账号尚未登录或需要验证。请点击右上角「打开消息 / 邀请页」在浏览器中扫码登录后，再点击「同步该平台邀请」。
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--text-primary)]">
                    <MessageSquareHeart className="h-4 w-4 text-[var(--accent)]" />
                    <span>HR 发起的投递邀请与近期沟通（{visibleInvitations.length}）</span>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={onlyInvitations}
                      onChange={(e) => setOnlyInvitations(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    仅看投递邀请 / 未读
                  </label>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto space-y-2 pr-1">
                  {visibleInvitations.length === 0 ? (
                    <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] text-center text-[12px] text-[var(--text-muted)]">
                      <span>
                        {activePlatform.supports_live_scan
                          ? '暂无已同步的 HR 沟通/投递邀请记录，点击「同步该平台邀请」即可实时读取'
                          : '该平台支持点击「打开消息 / 邀请页」在浏览器中直接查看账号与投递进展'}
                      </span>
                    </div>
                  ) : (
                    visibleInvitations.map((inv, idx) => (
                      <div
                        key={`${inv.hr_name}-${inv.company}-${idx}`}
                        className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-3 hover:border-[var(--border-strong)]"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                              {inv.hr_name}
                            </span>
                            {inv.company && (
                              <span className="text-[12px] text-[var(--text-secondary)]">· {inv.company}</span>
                            )}
                            {inv.job_title && <Badge tone="neutral">{inv.job_title}</Badge>}
                            {inv.is_invitation && <Badge tone="signal">投递邀请 / 意向</Badge>}
                            {inv.unread > 0 && <Badge tone="warn">{inv.unread} 条未读</Badge>}
                          </div>
                          {inv.message && (
                            <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">
                              {inv.message}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          {inv.time && (
                            <span className="font-mono-num text-[10.5px] text-[var(--text-muted)]">{inv.time}</span>
                          )}
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => void handleOpenPage(activePlatform.id, 'messages')}
                          >
                            去回复 <ExternalLink className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
