import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ExternalLink,
  FileOutput,
  PackageCheck,
  CalendarClock,
  MessageSquarePlus,
  ShieldAlert,
  Send,
  Mail,
  Copy,
  ChevronDown,
  ChevronUp,
  MoreHorizontal,
} from 'lucide-react'
import { api, type ApplicationItem } from '../lib/api'
import { cn, formatChannelLabel } from '../lib/utils'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { CompanyAvatar } from '../components/ui/CompanyAvatar'
import { ScoreRing } from '../components/ui/ScoreRing'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { EmailApplyModal } from '../components/EmailApplyModal'
import { QueueCalendarView } from '../components/QueueCalendarView'

interface QueueViewProps {
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

const STAGES: { label: string; targetStatus: string; matches: string[] }[] = [
  { label: '待提交', targetStatus: '待提交', matches: ['待提交'] },
  { label: '已投递', targetStatus: '已投递', matches: ['已投递'] },
  { label: '笔试中', targetStatus: '笔试中', matches: ['笔试中', '测评中', '待笔试'] },
  { label: '面试 / Offer', targetStatus: '面试中', matches: ['面试中', '已Offer', 'Offer'] },
]

function resolveStageIndex(status: string): number {
  const idx = STAGES.findIndex((s) => s.matches.includes(status))
  return idx >= 0 ? idx : 0
}

export function QueueView({ onToast }: QueueViewProps) {
  const [apps, setApps] = useState<ApplicationItem[]>([])
  const [jobType, setJobType] = useState<'all' | '校招' | '实习'>('all')
  const [viewMode, setViewMode] = useState<'tracks' | 'calendar'>('tracks')
  const [loading, setLoading] = useState(true)
  const [emailPkgId, setEmailPkgId] = useState<number | null>(null)
  const [quickFields, setQuickFields] = useState<{ key: string; label: string; value: string }[]>([])
  const [showQuickCopy, setShowQuickCopy] = useState(true)
  const [moreToolsOpen, setMoreToolsOpen] = useState(false)

  // Safe semi-auto HR outreach panel state (Boss直聘 / 智联招聘 via CDP)
  const [outreachOpen, setOutreachOpen] = useState(false)
  const [outreachLoading, setOutreachLoading] = useState(false)
  const [outreachExecuting, setOutreachExecuting] = useState(false)
  const [sentToday, setSentToday] = useState(0)
  const [dailyCap, setDailyCap] = useState(25)
  const [sendResumeAllowed, setSendResumeAllowed] = useState(true)
  const [haltNotice, setHaltNotice] = useState('')
  const [candidates, setCandidates] = useState<
    {
      application_id: number
      job_id: number
      platform: string
      platform_label: string
      company: string
      title: string
      url: string
      greeting: string
      already_sent: boolean
      selected: boolean
    }[]
  >([])

  const loadOutreach = useCallback(async () => {
    setOutreachLoading(true)
    try {
      const res = await api.fetchOutreachCandidates(dailyCap)
      setSentToday(res.sent_today ?? 0)
      setCandidates(
        (res.candidates || []).map((c) => ({
          ...c,
          selected: !c.already_sent,
        })),
      )
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取 Boss/智联候选列表失败', 'error')
    } finally {
      setOutreachLoading(false)
    }
  }, [dailyCap, onToast])

  const loadApps = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.fetchApplications({ job_type: jobType === 'all' ? undefined : jobType })
      setApps(res.applications)
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载投递管线失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [jobType, onToast])

  useEffect(() => {
    void loadApps()
  }, [loadApps])

  useEffect(() => {
    let cancelled = false
    void api
      .fetchQuickCopyFields()
      .then((res) => {
        if (!cancelled) setQuickFields(res.fields || [])
      })
      .catch(() => {
        // Quick-copy strip is optional; silently ignore if master profile isn't imported yet
      })
    return () => {
      cancelled = true
    }
  }, [])

  const copyQuickField = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      onToast(`已复制「${label}」到剪贴板`, 'ok')
    } catch {
      onToast('复制失败，请检查剪贴板权限', 'error')
    }
  }

  const upcomingDeadlines = useMemo(
    () => apps.filter((a) => Boolean(a.deadline)).slice(0, 6),
    [apps],
  )

  const advanceStatus = async (app: ApplicationItem, nextStatus: string) => {
    try {
      await api.updateApplicationStatus(app.id, nextStatus)
      onToast(`${app.company} 状态更新为「${nextStatus}」`, 'ok')
      await loadApps()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '状态更新失败', 'error')
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5 overflow-hidden">
      {/* Top 14-Day Deadline Horizon Bar */}
      <section className="reveal-block rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-[var(--amber)]" />
              <h1 className="text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
                截止地平线与横向旅程轨
              </h1>
              <span className="font-mono-num text-[12px] text-[var(--text-muted)]">共 {apps.length} 项</span>
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
              点击任意岗位轨道节点即时推进网申阶段，支持一键唤起 Edge 直达
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              size="xs"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'tracks', label: '旅程轨' },
                { value: 'calendar', label: '月度日历' },
              ]}
            />
            <SegmentedControl
              size="xs"
              value={jobType}
              onChange={setJobType}
              options={[
                { value: 'all', label: '全部' },
                { value: '校招', label: '校招' },
                { value: '实习', label: '实习' },
              ]}
            />
            <div className="relative">
              <Button
                variant="outline"
                size="xs"
                onClick={() => setMoreToolsOpen((v) => !v)}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
                更多工具
              </Button>
              {moreToolsOpen && (
                <div className="absolute right-0 top-full z-30 mt-1.5 w-44 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-xl backdrop-blur-xl">
                  <button
                    type="button"
                    onClick={async () => {
                      setMoreToolsOpen(false)
                      try {
                        const res = await api.prepareDelivery()
                        onToast(`已整理 ${res.prepared_count} 份投递包目录`, 'ok')
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : '整理失败', 'error')
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-2)] cursor-pointer"
                  >
                    <PackageCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
                    整理投递包目录
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setMoreToolsOpen(false)
                      try {
                        const res = await api.exportAutofill()
                        onToast(`已导出自动填表配置（覆盖 ${res.basic_fields_filled ?? 0} 个字段）`, 'ok')
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : '导出失败', 'error')
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-2)] cursor-pointer"
                  >
                    <FileOutput className="h-3.5 w-3.5 text-[var(--emerald)]" />
                    导出填表 JSON
                  </button>
                </div>
              )}
            </div>
            <Button
              variant="signal"
              size="xs"
              onClick={() => {
                const next = !outreachOpen
                setOutreachOpen(next)
                if (next) void loadOutreach()
              }}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              {outreachOpen ? '收起 HR 批量直聊' : 'Boss / 智联批量直聊'}
            </Button>
          </div>
        </div>

        {/* Safe Semi-Auto HR Outreach Drawer (Boss直聘 & 智联招聘) */}
        {outreachOpen && (
          <div className="mt-2 rounded-2xl border border-[var(--accent-border)] bg-[var(--bg-surface-1)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[13.5px] font-bold text-[var(--text-primary)]">
                    Boss直聘 / 智联招聘 · 安全半自动批量沟通
                  </span>
                  <Badge tone="signal">今日已发 {sentToday} / {dailyCap}</Badge>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                  通过本机已登录的持久浏览器（CDP 9222）拟人化发送（6–14s 随机间隔、SQLite 去重、遇验证码/滑块立即安全熔断停机）。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendResumeAllowed}
                    onChange={(e) => setSendResumeAllowed(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>平台允许时自动发送定制简历</span>
                </label>
                <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                  <span>日上限</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={dailyCap}
                    onChange={(e) => setDailyCap(Math.max(1, Math.min(50, Number(e.target.value) || 25)))}
                    className="h-7 w-14 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[11.5px] text-[var(--text-primary)]"
                  />
                </div>
                <Button
                  variant="signal"
                  size="xs"
                  disabled={outreachExecuting || candidates.filter((c) => c.selected && !c.already_sent).length === 0}
                  onClick={async () => {
                    const chosen = candidates.filter((c) => c.selected && !c.already_sent)
                    if (chosen.length === 0) return
                    setOutreachExecuting(true)
                    setHaltNotice('')
                    try {
                      const res = await api.executeOutreachBatch({
                        items: chosen.map((c) => ({
                          application_id: c.application_id,
                          job_id: c.job_id,
                          platform: c.platform,
                          company: c.company,
                          title: c.title,
                          url: c.url,
                          greeting: c.greeting,
                          send_resume: sendResumeAllowed,
                        })),
                        send_resume_when_allowed: sendResumeAllowed,
                        daily_cap: dailyCap,
                      })
                      if (res.halted && res.halt_reason) {
                        setHaltNotice(res.halt_reason)
                        onToast(res.halt_reason, 'error')
                      } else {
                        onToast(`已完成 ${res.sent_count} 位 HR 的个性化沟通`, 'ok')
                      }
                      await Promise.all([loadOutreach(), loadApps()])
                    } catch (err) {
                      const msg = err instanceof Error ? err.message : '批量沟通执行失败'
                      setHaltNotice(msg)
                      onToast(msg, 'error')
                    } finally {
                      setOutreachExecuting(false)
                    }
                  }}
                >
                  <Send className="h-3.5 w-3.5" />
                  {outreachExecuting
                    ? '安全发送中...'
                    : `确认批量发起 (${candidates.filter((c) => c.selected && !c.already_sent).length})`}
                </Button>
              </div>
            </div>

            {haltNotice && (
              <div className="flex items-start gap-2 rounded-xl border border-[var(--amber)]/35 bg-[var(--amber-soft)] px-3.5 py-2.5 text-[11.5px] text-[var(--amber)]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{haltNotice}</span>
              </div>
            )}

            {outreachLoading ? (
              <div className="py-4 text-center text-[12px] text-[var(--text-muted)]">正在识别 Boss直聘 / 智联招聘队列岗位...</div>
            ) : candidates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 text-center text-[12px] text-[var(--text-secondary)]">
                当前投递队列中暂无 Boss直聘 或 智联招聘 链接的岗位。先在「审阅台」通过对应平台岗位后即可在此批量确认话术。
              </div>
            ) : (
              <div className="max-h-[240px] space-y-2 overflow-y-auto pr-1">
                {candidates.map((cand, idx) => (
                  <div
                    key={cand.application_id}
                    className={cn(
                      'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2',
                      cand.already_sent && 'opacity-55',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--text-primary)] cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={cand.already_sent}
                          checked={cand.selected}
                          onChange={(e) => {
                            const next = [...candidates]
                            next[idx] = { ...cand, selected: e.target.checked }
                            setCandidates(next)
                          }}
                          className="accent-[var(--accent)]"
                        />
                        <span>{cand.company}</span>
                        <span className="font-normal text-[var(--text-secondary)]">· {cand.title}</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={cand.platform === 'boss' ? 'signal' : 'pass'}>{cand.platform_label}</Badge>
                        {cand.already_sent && <Badge tone="neutral">已沟通过</Badge>}
                      </div>
                    </div>
                    <textarea
                      rows={2}
                      disabled={cand.already_sent}
                      value={cand.greeting}
                      onChange={(e) => {
                        const next = [...candidates]
                        next[idx] = { ...cand, greeting: e.target.value }
                        setCandidates(next)
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-2 text-[11.5px] leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Dashed Horizon Ruler */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-dashed border-[var(--border-strong)] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {upcomingDeadlines.length === 0 ? (
              <span className="text-[12px] text-[var(--text-muted)]">当前队列暂无明确截止日期节点</span>
            ) : (
              upcomingDeadlines.map((d) => (
                <div
                  key={d.id}
                  className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 py-1 text-[11.5px]"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--amber)]" />
                  <span className="font-medium text-[var(--text-primary)]">{d.company}</span>
                  <span className="font-mono-num text-[var(--amber)]">{d.deadline}</span>
                </div>
              ))
            )}
          </div>
          {quickFields.length > 0 && (
            <button
              type="button"
              onClick={() => setShowQuickCopy((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Copy className="h-3 w-3" />
              <span>网申快捷复制条</span>
              {showQuickCopy ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          )}
        </div>

        {/* Collapsible 1-Click Quick-Copy Field Strip */}
        {showQuickCopy && quickFields.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3 py-2">
            <span className="mr-1 text-[11px] font-medium text-[var(--text-muted)]">点击即复制：</span>
            {quickFields.map((f) => (
              <button
                key={f.key}
                type="button"
                title={f.value}
                onClick={() => void copyQuickField(f.label, f.value)}
                className="inline-flex max-w-[200px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent)] cursor-pointer"
              >
                <span className="shrink-0 font-semibold text-[var(--text-secondary)]">{f.label}</span>
                <span className="truncate font-mono-num text-[var(--text-muted)]">{f.value}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Main Content: Journey Tracks OR Monthly Calendar */}
      {viewMode === 'calendar' ? (
        <section className="reveal-block flex-1 min-h-0 overflow-y-auto pr-1" style={{ animationDelay: '70ms' }}>
          <QueueCalendarView
            apps={apps}
            onOpenEmail={(pid) => setEmailPkgId(pid)}
            onAdvanceStatus={(app, st) => void advanceStatus(app, st)}
          />
        </section>
      ) : (
        <section
          className="reveal-block flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1"
          style={{ animationDelay: '70ms' }}
        >
          {loading && apps.length === 0 ? (
            <div className="flex h-48 items-center justify-center text-[13px] text-[var(--text-muted)]">
              正在加载投递旅程轨...
            </div>
          ) : apps.length === 0 ? (
            <div className="flex h-48 items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] text-[13px] text-[var(--text-muted)]">
              当前暂无已通过待投递岗位，请先前往「审阅台」审核入队
            </div>
          ) : (
            apps.map((app) => {
              const curStage = resolveStageIndex(app.status)
              return (
                <div
                  key={app.id}
                  className="grid grid-cols-1 items-center gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3.5 lg:grid-cols-[290px_1fr_220px] hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <CompanyAvatar name={app.company} logoUrl={app.company_logo_url} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-semibold text-[var(--text-primary)]">{app.company}</div>
                      <div className="truncate text-[12px] text-[var(--text-secondary)]">{app.title}</div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <Badge tone="neutral">{formatChannelLabel(app.channel)}</Badge>
                        {app.cities?.[0] && <span>{app.cities[0]}</span>}
                        {app.score !== null && <ScoreRing score={app.score} size={22} strokeWidth={2.2} />}
                      </div>
                    </div>
                  </div>

                  {/* Interactive 4-Node Horizontal Progress Rail */}
                  <div className="grid grid-cols-4 gap-2">
                    {STAGES.map((st, idx) => {
                      const isDone = idx < curStage
                      const isCurrent = idx === curStage
                      return (
                        <button
                          key={st.label}
                          type="button"
                          onClick={() => void advanceStatus(app, st.targetStatus)}
                          className={cn(
                            'flex items-center justify-center rounded-xl border px-2.5 py-2 text-[12px] cursor-pointer',
                            isCurrent
                              ? 'border-[var(--accent-border)] bg-[var(--accent)] font-semibold text-white'
                              : isDone
                                ? 'border-[var(--emerald)]/35 bg-[var(--emerald-soft)] font-medium text-[var(--emerald)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]',
                          )}
                        >
                          {st.label}
                        </button>
                      )
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {app.package_id != null && (
                      <Button
                        variant={app.channel === 'email' ? 'signal' : 'secondary'}
                        size="xs"
                        onClick={() => setEmailPkgId(app.package_id)}
                      >
                        <Mail className="h-3 w-3" />
                        邮箱直投
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={async () => {
                        try {
                          await api.openApplicationInEdge(app.id)
                          onToast(`已在 Edge 中打开 ${app.company}`, 'info')
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : '打开失败', 'error')
                        }
                      }}
                    >
                      Edge 直达 <ExternalLink className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              )
            })
          )}
        </section>
      )}

      <EmailApplyModal
        packageId={emailPkgId}
        onClose={() => setEmailPkgId(null)}
        onSent={() => void loadApps()}
        onToast={onToast}
      />
    </div>
  )
}
