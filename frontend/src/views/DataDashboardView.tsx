import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search, ShieldCheck, Trash2, RefreshCw, ExternalLink, BarChart3, ChevronDown, ChevronUp, Radar, FilePlus2, UserCheck, Sparkles } from 'lucide-react'
import { graphic, type EChartsCoreOption } from 'echarts/core'
import { api, type DashboardJobItem, type JobsDashboardResponse } from '../lib/api'
import { cn, formatShortDate } from '../lib/utils'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { CompanyAvatar } from '../components/ui/CompanyAvatar'
import { EChartBox } from '../components/ui/EChartBox'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { ManualIngestModal } from '../components/ManualIngestModal'
import { SourceAccountsModal } from '../components/SourceAccountsModal'
import type { StudioTheme } from '../App'
import type { ToastAction } from '../components/ui/Toast'

interface DataDashboardViewProps {
  onToast: (text: string, tone?: 'ok' | 'error' | 'info', action?: ToastAction) => void
  theme: StudioTheme
  onOpenPackage?: (packageId: number) => void
  onNavigateLocation?: (location: 'review' | 'queue' | 'trash', packageId?: number) => void
}

const SPECTRUM_VARS = [
  'var(--accent)',
  'var(--emerald)',
  'var(--info)',
  'var(--amber)',
  'var(--rose)',
  'var(--text-muted)',
]

export function DataDashboardView({
  onToast,
  theme,
  onOpenPackage,
  onNavigateLocation,
}: DataDashboardViewProps) {
  const [data, setData] = useState<JobsDashboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [ingestOpen, setIngestOpen] = useState(false)
  const [accountsOpen, setAccountsOpen] = useState(false)

  const [source, setSource] = useState('all')
  const [jobType, setJobType] = useState<'all' | '校招' | '实习'>('all')
  const [status, setStatus] = useState<'active' | 'all' | 'expired'>('active')
  const [query, setQuery] = useState('')
  const [onlyCustom, setOnlyCustom] = useState(false)
  const [selectedJob, setSelectedJob] = useState<DashboardJobItem | null>(null)
  const [expandedCompanies, setExpandedCompanies] = useState<Record<string, boolean>>({})
  const [showTrendDrawer, setShowTrendDrawer] = useState(false)

  const isDark = theme === 'dark'
  const textColor = isDark ? '#9AA3B2' : '#505A6B'
  const gridLine = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'
  const tooltipBg = isDark ? '#1A1E28' : '#18202C'
  const chartAccent = isDark ? '#687BB8' : '#44588E'

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.fetchJobsDashboard({
        source,
        job_type: jobType,
        status,
        q: query,
        only_custom_matched: onlyCustom,
        limit: 120,
      })
      setData(res)
      setSelectedJob((prev) => {
        if (prev && res.jobs.some((j) => j.id === prev.id)) {
          return res.jobs.find((j) => j.id === prev.id) ?? res.jobs[0] ?? null
        }
        return res.jobs[0] ?? null
      })
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载全库数据失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [source, jobType, status, query, onlyCustom, onToast])

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData()
    }, 100)
    return () => clearTimeout(timer)
  }, [loadData])

  const trendOption = useMemo<EChartsCoreOption>(() => {
    const trend = data?.breakdowns.daily_trend ?? []
    const hasManual = trend.some((d) => Number(d.manual_count || 0) > 0)
    return {
      grid: { left: 36, right: hasManual ? 36 : 16, top: 22, bottom: 22 },
      legend: {
        top: 0,
        right: 8,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: textColor, fontSize: 10.5 },
        data: ['每日总入库', '手动录入'],
      },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: 'rgba(255,255,255,0.12)',
        textStyle: { color: '#fff', fontSize: 12 },
      },
      xAxis: {
        type: 'category',
        data: trend.map((d) => d.date.slice(5)),
        axisLine: { lineStyle: { color: gridLine } },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 11 },
      },
      yAxis: [
        {
          type: 'value',
          splitLine: { lineStyle: { color: gridLine } },
          axisLabel: { color: textColor, fontSize: 11 },
        },
        ...(hasManual
          ? [
              {
                type: 'value',
                minInterval: 1,
                splitLine: { show: false },
                axisLabel: { color: '#f59e0b', fontSize: 10.5 },
              },
            ]
          : []),
      ],
      series: [
        {
          name: '每日总入库',
          type: 'line',
          yAxisIndex: 0,
          smooth: 0.4,
          symbolSize: 5,
          data: trend.map((d) => d.count),
          lineStyle: { color: chartAccent, width: 2 },
          itemStyle: { color: chartAccent },
          areaStyle: {
            color: new graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: isDark ? 'rgba(104, 123, 184, 0.20)' : 'rgba(68, 88, 142, 0.16)' },
              { offset: 1, color: 'rgba(104, 123, 184, 0.01)' },
            ]),
          },
        },
        {
          name: '手动录入',
          type: 'bar',
          yAxisIndex: hasManual ? 1 : 0,
          barMaxWidth: 14,
          data: trend.map((d) => Number(d.manual_count || 0)),
          itemStyle: { color: '#f59e0b', borderRadius: [3, 3, 0, 0] },
        },
      ],
    }
  }, [data, gridLine, isDark, textColor, tooltipBg, chartAccent])

  const sources = data?.breakdowns.by_source ?? []
  const visibleSourcePills = useMemo(() => {
    const top = sources.slice(0, 6)
    const manualItem = sources.find((s) => s.key === 'manual') ?? {
      key: 'manual',
      label: '手动录入',
      count: 0,
      active: 0,
    }
    if (top.some((s) => s.key === 'manual')) return top
    return [...top, manualItem]
  }, [sources])

  const companyGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        company: string
        logoUrl?: string
        riskLevel?: string
        topScore: number
        cities: string[]
        sources: string[]
        jobs: DashboardJobItem[]
      }
    >()
    for (const job of data?.jobs ?? []) {
      const key = (job.company || '未知企业').trim()
      const existing = map.get(key)
      if (!existing) {
        map.set(key, {
          company: key,
          logoUrl: job.company_logo_url,
          riskLevel: job.company_check?.risk_level,
          topScore: job.custom_score,
          cities: [...(job.cities ?? [])],
          sources: job.source_label ? [job.source_label] : [],
          jobs: [job],
        })
      } else {
        existing.jobs.push(job)
        if (job.custom_score > existing.topScore) existing.topScore = job.custom_score
        if (!existing.logoUrl && job.company_logo_url) existing.logoUrl = job.company_logo_url
        for (const c of job.cities ?? []) {
          if (c && !existing.cities.includes(c)) existing.cities.push(c)
        }
        if (job.source_label && !existing.sources.includes(job.source_label)) {
          existing.sources.push(job.source_label)
        }
      }
    }
    return Array.from(map.values())
  }, [data?.jobs])

  const activeSourceLabel =
    source === 'all' ? '全部来源' : sources.find((s) => s.key === source)?.label || source
  const activeStatusLabel = status === 'active' ? '在招' : status === 'expired' ? '过期' : '全部状态'
  const activeTypeLabel = jobType === 'all' ? '全部批次' : jobType
  const summary = data?.summary

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5 overflow-hidden">
      {/* Top Signal Spectrum Strip */}
      <section className="reveal-block rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <h1 className="text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">全库信号光谱带</h1>
            <span className="font-mono-num text-[12px] text-[var(--text-secondary)]">
              在招 {summary?.active_jobs ?? 0} / 总收录 {summary?.total_jobs ?? 0} · 企业 {summary?.unique_companies ?? 0} 家 · 近 24h +{summary?.recent_24h ?? 0}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="xs"
              onClick={() => setShowTrendDrawer((v) => !v)}
            >
              <BarChart3 className="h-3.5 w-3.5 text-[var(--accent)]" />
              趋势图
              {showTrendDrawer ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={busyAction !== null}
              onClick={async () => {
                setBusyAction('cc')
                try {
                  const res = await api.batchFreeCompanyCheck(50)
                  onToast(`免费背调完成：核验 ${res.processed} 家企业`, 'ok')
                  await loadData()
                } catch (err) {
                  onToast(err instanceof Error ? err.message : '批量背调失败', 'error')
                } finally {
                  setBusyAction(null)
                }
              }}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--emerald)]" />
              {busyAction === 'cc' ? '背调中...' : '批量免费背调'}
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={busyAction !== null}
              onClick={async () => {
                setBusyAction('exp')
                try {
                  const res = await api.archiveExpiredJobs()
                  onToast(`归档 ${res.archived} 条过期岗位`, 'ok')
                  await loadData()
                } catch (err) {
                  onToast(err instanceof Error ? err.message : '归档失败', 'error')
                } finally {
                  setBusyAction(null)
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              清理过期岗
            </Button>
            <Button
              variant="signal"
              size="xs"
              disabled={busyAction !== null}
              title="独立运行迁入的校招采集源（腾讯/网易/GiveMeOC）+ 全部内置公开源 + 自动检测本地 CSV/校招表/Edge 9222 标签页"
              onClick={async () => {
                setBusyAction('sync_all')
                onToast('正在启动全源自动检测与深度采岗（含原校招站点独立采集源）...', 'info')
                try {
                  const res = await api.triggerSyncAllSources()
                  const srcCount = res.detected_sources?.length ?? res.sources_count ?? 0
                  onToast(
                    `全源采岗完成：检测到 ${srcCount} 个数据源，新增 ${res.total_inserted} 岗、更新 ${res.total_updated} 岗`,
                    'ok',
                  )
                  await loadData()
                } catch (err) {
                  onToast(err instanceof Error ? err.message : '全源采岗失败', 'error')
                } finally {
                  setBusyAction(null)
                }
              }}
            >
              <Radar className={cn('h-3.5 w-3.5', busyAction === 'sync_all' && 'animate-spin')} />
              {busyAction === 'sync_all' ? '全源采岗中...' : '全源深度采岗'}
            </Button>
            <Button
              variant="signal"
              size="xs"
              disabled={busyAction !== null}
              onClick={async () => {
                setBusyAction('batch_tailor')
                try {
                  const res = await api.triggerRunScreen()
                  const built = Number(res.steps?.stage2?.packages_built ?? 0)
                  onToast(
                    built > 0
                      ? `已为 ${built} 个初筛达标岗位生成定制简历并送入「人工审阅」`
                      : '当前达标岗位均已制包或暂无新达标岗位',
                    built > 0 ? 'ok' : 'info',
                  )
                  await loadData()
                } catch (err) {
                  onToast(err instanceof Error ? err.message : '批量生成定制简历失败', 'error')
                } finally {
                  setBusyAction(null)
                }
              }}
            >
              <Sparkles className={cn('h-3.5 w-3.5', busyAction === 'batch_tailor' && 'animate-spin')} />
              {busyAction === 'batch_tailor' ? '批量制包中...' : '批量送入审阅'}
            </Button>
            <Button variant="outline" size="xs" onClick={() => setAccountsOpen(true)}>
              <UserCheck className="h-3.5 w-3.5 text-[var(--emerald)]" />
              账号与 HR 邀请
            </Button>
            <Button variant="outline" size="xs" onClick={() => setIngestOpen(true)}>
              <FilePlus2 className="h-3.5 w-3.5 text-[var(--accent)]" />
              粘贴推文 / 录岗
            </Button>
            <Button variant="secondary" size="xs" onClick={() => void loadData()}>
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              刷新
            </Button>
          </div>
        </div>

        {/* Interactive Proportional Spectrum Bar */}
        {sources.length > 0 && (
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-2)] gap-0.5">
            {sources.slice(0, 7).map((s, idx) => {
              const active = source === 'all' || source === s.key
              return (
                <button
                  key={s.key}
                  type="button"
                  title={`${s.label}: ${s.active} 在招`}
                  onClick={() => setSource((prev) => (prev === s.key ? 'all' : s.key))}
                  className="h-full cursor-pointer transition-opacity"
                  style={{
                    flex: Math.max(1, s.active || s.count),
                    backgroundColor: SPECTRUM_VARS[idx % SPECTRUM_VARS.length],
                    opacity: active ? 0.9 : 0.25,
                  }}
                />
              )
            })}
          </div>
        )}

        {/* Filter Pills + Search */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSource('all')}
              className={cn(
                'rounded-full border px-3 py-1 text-[11.5px] cursor-pointer',
                source === 'all'
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]',
              )}
            >
              全部来源
            </button>
            {visibleSourcePills.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setSource((prev) => (prev === s.key ? 'all' : s.key))}
                className={cn(
                  'rounded-full border px-3 py-1 text-[11.5px] cursor-pointer',
                  source === s.key
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]',
                )}
              >
                {s.label} <span className="font-mono-num opacity-75">{s.active}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜企业、岗位、城市..."
                className="h-7 w-48 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] pl-8 pr-3 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none"
              />
            </div>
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
            <SegmentedControl
              size="xs"
              value={status}
              onChange={setStatus}
              options={[
                { value: 'active', label: '在招' },
                { value: 'expired', label: '过期' },
                { value: 'all', label: '全部' },
              ]}
            />
            <label className="inline-flex items-center gap-1 text-[11.5px] text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyCustom}
                onChange={(e) => setOnlyCustom(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              仅规则达标
            </label>
          </div>
        </div>

        {showTrendDrawer && (
          <div className="border-t border-[var(--border-subtle)] pt-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <span>
                趋势联动范围：<strong className="text-[var(--text-primary)]">{activeSourceLabel}</strong> ·{' '}
                <strong className="text-[var(--text-primary)]">{activeTypeLabel}</strong> ·{' '}
                <strong className="text-[var(--text-primary)]">{activeStatusLabel}</strong>
              </span>
              <span className="font-mono-num">
                近 {(data?.breakdowns.daily_trend ?? []).length} 个采岗日共{' '}
                {(data?.breakdowns.daily_trend ?? []).reduce((acc, d) => acc + d.count, 0)} 岗
              </span>
            </div>
            <EChartBox option={trendOption} height={135} />
          </div>
        )}
      </section>

      {/* Main Split: Intelligence Stream + Glass Inspector Slice */}
      <section
        className="reveal-block grid flex-1 min-h-0 grid-cols-1 gap-4 lg:grid-cols-[1fr_360px]"
        style={{ animationDelay: '70ms' }}
      >
        <div className="flex min-h-0 flex-col overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2">
          {loading && !data ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--text-muted)]">
              正在检索全库情报流...
            </div>
          ) : companyGroups.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--text-muted)]">
              暂无符合当前光谱过滤条件的岗位
            </div>
          ) : (
            companyGroups.map((group) => {
              const isExpanded = Boolean(expandedCompanies[group.company])
              const containsSelected = group.jobs.some((j) => j.id === selectedJob?.id)
              const risk = group.riskLevel
              return (
                <div
                  key={group.company}
                  className={cn(
                    'shrink-0 overflow-hidden rounded-xl border transition-colors',
                    containsSelected || isExpanded
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]/55'
                      : 'border-transparent bg-[var(--bg-surface-2)]/70 hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface-2)]',
                  )}
                >
                  {/* Collapsed Company Summary Row */}
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedCompanies((prev) => ({ ...prev, [group.company]: !prev[group.company] }))
                      setSelectedJob(group.jobs[0])
                    }}
                    className="grid w-full cursor-pointer grid-cols-[1.6fr_0.9fr_auto_96px] items-center gap-3 px-3.5 py-2.5 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CompanyAvatar name={group.company} logoUrl={group.logoUrl} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                            {group.company}
                          </span>
                          {risk === 'pass' && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--emerald)]" />}
                          {risk === 'warning' && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--amber)]" />}
                          {risk === 'severe' && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--rose)]" />}
                          <span className="shrink-0 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 font-mono-num text-[10.5px] font-semibold text-[var(--accent)]">
                            {group.jobs.length} 岗
                          </span>
                        </div>
                        <div className="truncate text-[11.5px] text-[var(--text-secondary)]">
                          {group.jobs.length === 1
                            ? group.jobs[0].title
                            : `点击展开查看 ${group.jobs.length} 个在招/关联岗位（含 ${group.jobs[0].title} 等）`}
                        </div>
                      </div>
                    </div>
                    <div className="truncate text-[12px] text-[var(--text-secondary)]">
                      {group.cities.slice(0, 2).join('、') || '全国'}
                    </div>
                    <Badge tone="neutral">{group.sources[0] || '多源'}</Badge>
                    <div className="flex items-center justify-end gap-2">
                      <span className="font-mono-num text-[12.5px] font-semibold text-[var(--text-primary)]">
                        {group.topScore}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4 text-[var(--accent)]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
                      )}
                    </div>
                  </button>

                  {/* Expanded Concrete Job List under this Company */}
                  {isExpanded && (
                    <div className="space-y-1 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-3 py-2">
                      {group.jobs.map((job) => {
                        const active = selectedJob?.id === job.id
                        return (
                          <div
                            key={job.id}
                            onClick={() => setSelectedJob(job)}
                            className={cn(
                              'grid cursor-pointer grid-cols-[1.5fr_0.9fr_auto_74px] items-center gap-2.5 rounded-lg border px-3 py-2 text-[12px] transition-colors',
                              active
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--text-primary)]'
                                : 'border-transparent bg-[var(--bg-surface-1)] hover:border-[var(--border-subtle)]',
                            )}
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-[var(--text-primary)]">{job.title}</span>
                              <Badge tone="signal">{job.job_type}</Badge>
                            </div>
                            <div className="truncate text-[11.5px] text-[var(--text-secondary)]">
                              {job.cities?.slice(0, 2).join('、') || '全国'}
                            </div>
                            <Badge tone="neutral">{job.source_label}</Badge>
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-mono-num text-[12px] font-semibold text-[var(--text-primary)]">
                                {job.custom_score}
                              </span>
                              <div className="h-1.5 w-8 overflow-hidden rounded-full bg-[var(--bg-surface-3)]">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-[var(--accent)] to-[var(--emerald)]"
                                  style={{ width: `${Math.min(100, Math.max(8, job.custom_score))}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        {/* Right: Persistent Glass Inspector Slice */}
        <aside className="flex min-h-0 flex-col justify-between rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 overflow-y-auto">
          {!selectedJob ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--text-muted)]">
              点击左侧任意情报条目查看切片详情
            </div>
          ) : (
            <>
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <Badge
                    tone={
                      selectedJob.company_check?.risk_level === 'severe'
                        ? 'danger'
                        : selectedJob.company_check?.risk_level === 'warning'
                          ? 'warn'
                          : 'pass'
                    }
                  >
                    {selectedJob.company_check?.reg_status || '免费背调待触发'}
                  </Badge>
                  <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                    {formatShortDate(selectedJob.created_at)}
                  </span>
                </div>

                <div className="flex items-start gap-3">
                  <CompanyAvatar name={selectedJob.company} logoUrl={selectedJob.company_logo_url} size="lg" />
                  <div className="min-w-0">
                    <h2 className="text-[16px] font-semibold text-[var(--text-primary)] break-words">
                      {selectedJob.company}
                    </h2>
                    <div className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{selectedJob.title}</div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="signal">{selectedJob.job_type}</Badge>
                  <Badge tone="neutral">{selectedJob.source_label}</Badge>
                  <Badge tone="neutral">{selectedJob.channel_label}</Badge>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5 space-y-2 text-[12px]">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">工作城市</span>
                    <span className="text-[var(--text-primary)]">{selectedJob.cities?.join('、') || '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">规则评估分</span>
                    <span className="font-mono-num font-semibold text-[var(--emerald)]">{selectedJob.custom_score} 分</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">初筛分</span>
                    <span className="font-mono-num text-[var(--text-primary)]">{selectedJob.match_score ?? '未匹配'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)]">截止日期</span>
                    <span className="font-mono-num text-[var(--text-primary)]">{selectedJob.deadline || '未注明'}</span>
                  </div>
                </div>

                {selectedJob.company_check?.risk_summary && (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                    {selectedJob.company_check.risk_summary}
                  </div>
                )}

                {(selectedJob.custom_hits ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedJob.custom_hits.map((h, i) => (
                      <Badge key={i} tone="signal">{h}</Badge>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="signal"
                    size="sm"
                    disabled={busyAction !== null}
                    onClick={async () => {
                      setBusyAction(`tailor-${selectedJob.id}`)
                      try {
                        const res = await api.tailorSingleJob(selectedJob.id)
                        if (res.already_exists) {
                          const loc = res.existing_location || 'review'
                          const locLabel =
                            res.existing_location_label ||
                            (loc === 'queue' ? '投递' : loc === 'trash' ? '垃圾箱' : '审阅')
                          onToast(`请前往${locLabel}界面查看`, 'info', {
                            label: `前往${locLabel}`,
                            onClick: () => {
                              if (onNavigateLocation) {
                                onNavigateLocation(loc, res.package_id)
                              } else if (onOpenPackage && res.package_id) {
                                onOpenPackage(res.package_id)
                              }
                            },
                          })
                        } else {
                          onToast(`已为 ${selectedJob.company} 生成单页定制简历，正在前往审阅台`, 'ok')
                          await loadData()
                          if (onOpenPackage && res.package_id) {
                            onOpenPackage(res.package_id)
                          }
                        }
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : '定制简历生成失败', 'error')
                      } finally {
                        setBusyAction(null)
                      }
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {busyAction === `tailor-${selectedJob.id}` ? '定制生成中...' : '生成定制简历'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      try {
                        await api.verifyCompany(selectedJob.company, true)
                        onToast(`已核验「${selectedJob.company}」`, 'ok')
                        await loadData()
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : '核验失败', 'error')
                      }
                    }}
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[var(--emerald)]" />
                    即时背调
                  </Button>
                </div>
                {selectedJob.url && (
                  <a
                    href={selectedJob.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    打开原页 <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </>
          )}
        </aside>
      </section>
      <ManualIngestModal
        open={ingestOpen}
        onClose={() => setIngestOpen(false)}
        onImported={() => void loadData()}
        onToast={onToast}
      />
      <SourceAccountsModal
        open={accountsOpen}
        onClose={() => setAccountsOpen(false)}
        onToast={onToast}
      />
    </div>
  )
}
