import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, RefreshCw, Sparkles, Sliders, Play, Radar } from 'lucide-react'
import { api, type Stage5OverviewResponse } from '../lib/api'
import { cn } from '../lib/utils'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import type { StudioTheme } from '../App'

interface InsightsViewProps {
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
  theme: StudioTheme
  onQuickAction: (action: 'seed' | 'expand' | 'batch_check' | 'archive_expired' | 'prepare_delivery') => void
}

export function InsightsView({ onToast, onQuickAction }: InsightsViewProps) {
  const [data, setData] = useState<Stage5OverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedKws, setSelectedKws] = useState<string[]>([])
  const [applying, setApplying] = useState(false)
  const [activeStageIdx, setActiveStageIdx] = useState(2)
  const [screening, setScreening] = useState(false)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.fetchStage5Overview(7)
      setData(res)
      setSelectedKws(res.rejection_tuning?.suggested_excluded_keywords ?? [])
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载复盘数据失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [onToast])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  const funnel = data?.weekly_report.funnel
  const appByStatus = funnel?.applications_by_status ?? {}
  const submittedCnt = Number(appByStatus['已投递'] ?? 0)
  const interviewCnt =
    Number(appByStatus['笔试中'] ?? 0) +
    Number(appByStatus['面试中'] ?? 0) +
    Number(appByStatus['已Offer'] ?? 0)
  const approvedCnt = Math.max(
    Number(funnel?.decisions?.approve ?? 0),
    Number(funnel?.applications_total ?? 0),
  )
  const convRate = Number(funnel?.rates?.submission_rate_pct ?? 0)

  const stages = useMemo(() => {
    const total = Number(funnel?.total_jobs ?? 0)
    const active = Number(funnel?.active_jobs ?? 0)
    const matched = Number(funnel?.matches_total ?? 0)
    const pkgs = Number(funnel?.packages_visible ?? 0)
    const pct = (num: number, den: number) => (den > 0 ? `${Math.round((num / den) * 100)}%` : '0%')
    return [
      { name: '全库收录', count: total, rate: '100%', note: '多源公开抓包与 Edge 接管汇总后的全量岗位池。' },
      { name: '有效在招', count: active, rate: pct(active, total), note: '已自动过滤过期或已下架岗位，保持在招列表新鲜有效。' },
      { name: '初筛达标', count: matched, rate: pct(matched, active), note: '通过本地自定义初筛规则、达到入审分数线的高意向岗位。' },
      { name: '定制投递包', count: pkgs, rate: pct(pkgs, matched), note: '已完成单页 A4 定制简历排版与事实核验校验。' },
      { name: '审核通过', count: approvedCnt, rate: pct(approvedCnt, pkgs), note: '已确认入队准备正式投递的优质岗位。' },
      { name: '已投递 / 推进', count: submittedCnt + interviewCnt, rate: `${convRate.toFixed(0)}%`, note: `已投递 ${submittedCnt} 项 · 笔试/面试推进 ${interviewCnt} 项。` },
    ]
  }, [funnel, approvedCnt, submittedCnt, interviewCnt, convRate])

  const activeStage = stages[activeStageIdx] ?? stages[0]

  const toggleKw = (kw: string) => {
    setSelectedKws((prev) => (prev.includes(kw) ? prev.filter((k) => k !== kw) : [...prev, kw]))
  }

  const applyTuning = async () => {
    if (selectedKws.length === 0) return
    setApplying(true)
    try {
      const res = await api.applyRejectionTuning(selectedKws)
      onToast(`已将 ${res.added_keywords.length} 个词条加入排除关键词`, 'ok')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '应用失败', 'error')
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto pr-1">
      {/* Top Horizontal Flowing Conversion River */}
      <section className="reveal-block rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[16.5px] font-semibold tracking-tight text-[var(--text-primary)]">
              横向求职转化长河
            </h1>
            <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
              点击任意转化节点查看当前阶段诊断与瓶颈分析
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone="pass" className="font-mono-num">
              投递推进率 {convRate.toFixed(1)}%
            </Badge>
            <Button variant="secondary" size="xs" onClick={() => void loadOverview()}>
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              刷新周报
            </Button>
          </div>
        </div>

        {/* SVG Flowing River Ribbon */}
        <svg viewBox="0 0 1100 84" className="w-full h-[76px]">
          <defs>
            <linearGradient id="conversionRiverGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.72" />
              <stop offset="55%" stopColor="var(--info)" stopOpacity="0.74" />
              <stop offset="100%" stopColor="var(--emerald)" stopOpacity="0.82" />
            </linearGradient>
          </defs>
          <path
            d="M 10,8 C 220,8 300,25 450,25 C 620,25 700,21 860,21 C 980,21 1030,27 1090,27 L 1090,57 C 1030,57 980,63 860,63 C 700,63 620,59 450,59 C 300,59 220,76 10,76 Z"
            fill="url(#conversionRiverGrad)"
          />
        </svg>

        {/* 6 Interactive Stage Cards */}
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-6">
          {stages.map((st, idx) => {
            const active = idx === activeStageIdx
            return (
              <button
                key={st.name}
                type="button"
                onClick={() => setActiveStageIdx(idx)}
                className={cn(
                  'rounded-xl border p-3.5 text-left cursor-pointer',
                  active
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] -translate-y-0.5'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]',
                )}
              >
                <div className="text-[11px] text-[var(--text-muted)]">{st.name}</div>
                <div className="mt-1 font-mono-num text-[22px] font-semibold text-[var(--text-primary)]">
                  {st.count}
                </div>
                <div className="mt-0.5 font-mono-num text-[11px] text-[var(--emerald)]">{st.rate}</div>
              </button>
            )
          })}
        </div>
      </section>

      {/* Lower 2-Col Deck: Stage Diagnostic + Magnetic Rejection Tuning */}
      <section
        className="reveal-block grid flex-1 min-h-0 grid-cols-1 gap-4 lg:grid-cols-2"
        style={{ animationDelay: '75ms' }}
      >
        {/* Left: Stage Diagnostic & Alerts */}
        <div className="flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                阶段诊断：{activeStage?.name}
              </h2>
              <Badge tone={(data?.reminders.total_alerts ?? 0) > 0 ? 'warn' : 'pass'}>
                {data?.reminders.total_alerts ?? 0} 条预警
              </Badge>
            </div>
            <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              {activeStage?.note}
            </p>

            <div className="rounded-xl border border-[var(--amber)]/25 bg-[var(--amber-soft)] p-3 text-[12px] text-[var(--amber)] space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5" />
                临期与停滞提醒
              </div>
              <div className="leading-relaxed">
                {data?.reminders.summary_text || '当前没有临近截止或长期停滞的待投递岗位。'}
              </div>
            </div>

            {(data?.reminders.deadline_soon ?? []).slice(0, 3).map((d, i) => (
              <div
                key={i}
                className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 py-2 text-[12px]"
              >
                <span className="truncate font-medium text-[var(--text-primary)]">
                  {d.company} · {d.title}
                </span>
                <span className="font-mono-num shrink-0 text-[11px] text-[var(--amber)]">{d.deadline}</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 border-t border-[var(--border-subtle)] pt-3.5">
            <Button variant="secondary" size="sm" onClick={() => onQuickAction('expand')}>
              <Radar className="h-3.5 w-3.5 text-[var(--accent)]" />
              增量同步公开源
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={screening}
              onClick={async () => {
                setScreening(true)
                try {
                  await api.triggerRunScreen()
                  onToast('批量定制简历与投递包生成已完成', 'ok')
                  await loadOverview()
                } catch (err) {
                  onToast(err instanceof Error ? err.message : '批量定制简历失败', 'error')
                } finally {
                  setScreening(false)
                }
              }}
            >
              <Play className="h-3.5 w-3.5 text-[var(--emerald)]" />
              {screening ? '制包中...' : '批量定制简历'}
            </Button>
          </div>
        </div>

        {/* Right: Magnetic Exclusion Keyword Tuning Console */}
        <div className="flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-[14.5px] font-semibold text-[var(--text-primary)]">
                <Sliders className="h-4 w-4 text-[var(--accent)]" />
                排除词磁吸调优台
              </h2>
              <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
                已跳过 {data?.rejection_tuning.rejected_count ?? 0} 岗
              </span>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)]">
              根据你在审阅台的历史跳过记录，自动提取高频噪音词；点击开关即可反哺后续筛选规则。
            </p>

            {(data?.rejection_tuning.top_keywords ?? []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-[12px] text-[var(--text-muted)]">
                暂无高频跳过关键词，在审阅台跳过不匹配岗位后系统将自动归纳建议排除词。
              </div>
            ) : (
              <div className="flex flex-wrap gap-2 pt-1">
                {(data?.rejection_tuning.top_keywords ?? []).map((item) => {
                  const active = selectedKws.includes(item.keyword)
                  return (
                    <button
                      key={item.keyword}
                      type="button"
                      onClick={() => toggleKw(item.keyword)}
                      className={cn(
                        'rounded-full border px-3.5 py-1.5 text-[12px] font-medium cursor-pointer',
                        active
                          ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]',
                      )}
                    >
                      {item.keyword} <span className="font-mono-num opacity-75">({item.count})</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-3.5">
            <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
              已勾选 {selectedKws.length} 个词条
            </span>
            <Button
              variant="signal"
              size="sm"
              disabled={applying || selectedKws.length === 0}
              onClick={() => void applyTuning()}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {applying ? '应用中...' : `加入排除规则 (${selectedKws.length})`}
            </Button>
          </div>
        </div>
      </section>
    </div>
  )
}
