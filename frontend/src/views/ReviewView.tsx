import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Clock,
  X,
  ExternalLink,
  ShieldCheck,
  ShieldAlert,
  Copy,
  SlidersHorizontal,
  Undo2,
  MapPin,
  Sparkles,
  Search,
  Trash2,
} from 'lucide-react'
import { api, type PackageSummary } from '../lib/api'
import { matchesShortcut, useShortcuts } from '../lib/shortcuts'
import { cn, formatChannelLabel, formatDecisionLabel } from '../lib/utils'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { CompanyAvatar } from '../components/ui/CompanyAvatar'
import { Kbd } from '../components/ui/Kbd'
import { ResumeWysiwygEditor } from '../components/ResumeWysiwygEditor'
import { ScoreRing } from '../components/ui/ScoreRing'
import { SegmentedControl } from '../components/ui/SegmentedControl'

interface ReviewViewProps {
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
  onCountsChange?: () => void
  refreshSignal?: number
  focusPackageId?: number | null
  onFocusPackageConsumed?: () => void
}

export function ReviewView({
  onToast,
  onCountsChange,
  refreshSignal = 0,
  focusPackageId = null,
  onFocusPackageConsumed,
}: ReviewViewProps) {
  const [packages, setPackages] = useState<PackageSummary[]>([])
  const [campusCount, setCampusCount] = useState(0)
  const [internCount, setInternCount] = useState(0)
  const [filterActive, setFilterActive] = useState(false)
  const [ignoreFilter, setIgnoreFilter] = useState(false)

  const [jobType, setJobType] = useState<'all' | '校招' | '实习'>('all')
  const [decision, setDecision] = useState<'all' | 'pending' | 'approve' | 'later' | 'reject'>('pending')
  const [cityFilter, setCityFilter] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [availableCities, setAvailableCities] = useState<{ city: string; count: number }[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<PackageSummary | null>(null)
  const [lensTab, setLensTab] = useState<'jd' | 'qa'>('jd')
  const [loading, setLoading] = useState(true)
  const [deciding, setDeciding] = useState(false)
  const [batchBuilding, setBatchBuilding] = useState(false)
  const [verifyingCompany, setVerifyingCompany] = useState(false)
  const [templates, setTemplates] = useState<
    { id: string; name: string; tagline: string; best_for: string; style_note: string; accent_hex: string }[]
  >([])
  const [activeTemplate, setActiveTemplate] = useState<string | undefined>(undefined)
  const [undoBanner, setUndoBanner] = useState<{
    packageId: number
    company: string
    label: string
    kind: 'decision' | 'trash'
  } | null>(null)
  const undoTimerRef = useRef<number | null>(null)
  const { shortcuts } = useShortcuts()

  useEffect(() => {
    void api
      .fetchResumeTemplates()
      .then((res) => {
        setTemplates(res.templates || [])
      })
      .catch(() => {})
  }, [])

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.fetchPackages({
        decision,
        job_type: jobType,
        city: cityFilter || undefined,
        q: searchQuery.trim() || undefined,
        ignore_global_filter: ignoreFilter,
      })
      setPackages(res.packages)
      setCampusCount(res.campus_count)
      setInternCount(res.intern_count)
      setAvailableCities(res.available_cities || [])
      setFilterActive(res.global_filter_active)
      setSelectedId((prev) => {
        if (prev && res.packages.some((p) => p.package_id === prev)) return prev
        return res.packages[0]?.package_id ?? null
      })
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载投递包失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [decision, jobType, cityFilter, searchQuery, ignoreFilter, onToast])

  useEffect(() => {
    void loadList()
  }, [loadList, refreshSignal])

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      return
    }
    let cancelled = false
    api
      .fetchPackageDetail(selectedId)
      .then((d) => {
        if (!cancelled) setDetail(d)
      })
      .catch(() => {
        if (!cancelled) {
          setDetail(packages.find((p) => p.package_id === selectedId) ?? null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [selectedId, packages])

  const activePkg = useMemo(() => {
    const listItem = packages.find((p) => p.package_id === selectedId) ?? null
    if (!detail) return listItem
    if (!listItem) return detail
    return {
      ...detail,
      score: listItem.score,
      custom_rule_score: listItem.custom_rule_score,
      custom_rule_hits: listItem.custom_rule_hits,
    }
  }, [detail, packages, selectedId])

  const handleDecide = useCallback(
    async (act: 'approve' | 'reject' | 'later') => {
      if (!activePkg || deciding) return
      setDeciding(true)
      try {
        await api.submitDecision(activePkg.package_id, act)
        const label = act === 'approve' ? '已加入投递队列' : act === 'later' ? '已标记稍后查看' : '已跳过该岗位'
        onToast(`${activePkg.company} · ${label}`, act === 'approve' ? 'ok' : 'info')
        if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
        setUndoBanner({ packageId: activePkg.package_id, company: activePkg.company, label, kind: 'decision' })
        undoTimerRef.current = window.setTimeout(() => {
          setUndoBanner(null)
        }, 3500)
        await loadList()
        onCountsChange?.()
      } catch (err) {
        onToast(err instanceof Error ? err.message : '提交审核失败', 'error')
      } finally {
        setDeciding(false)
      }
    },
    [activePkg, deciding, loadList, onCountsChange, onToast],
  )

  const handleTrash = useCallback(async () => {
    if (!activePkg || deciding) return
    setDeciding(true)
    try {
      const res = await api.trashPackage(activePkg.package_id)
      const extra = res.removed_applications > 0 ? '（已同步移出投递队列）' : ''
      const label = `已移入垃圾箱${extra}`
      onToast(`${activePkg.company} · ${label}`, 'info')
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
      setUndoBanner({ packageId: activePkg.package_id, company: activePkg.company, label, kind: 'trash' })
      undoTimerRef.current = window.setTimeout(() => {
        setUndoBanner(null)
      }, 3500)
      await loadList()
      onCountsChange?.()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '移入垃圾箱失败', 'error')
    } finally {
      setDeciding(false)
    }
  }, [activePkg, deciding, loadList, onCountsChange, onToast])

  const handleUndoDecision = useCallback(async () => {
    if (!undoBanner) return
    const targetId = undoBanner.packageId
    const kind = undoBanner.kind
    const companyName = undoBanner.company
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    setUndoBanner(null)
    try {
      if (kind === 'trash') {
        await api.restoreTrashPackage(targetId)
        onToast(`已从垃圾箱恢复「${companyName}」`, 'ok')
      } else {
        await api.undoDecision(targetId)
        onToast(`已撤销「${companyName}」的审批决定`, 'info')
      }
      await loadList()
      setSelectedId(targetId)
      onCountsChange?.()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '撤销失败', 'error')
    }
  }, [loadList, onCountsChange, onToast, undoBanner])

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    }
  }, [])

  const handleVerifyCompany = useCallback(async () => {
    if (!activePkg || verifyingCompany) return
    setVerifyingCompany(true)
    try {
      const res = await api.verifyCompany(activePkg.company, true)
      setDetail((prev) => (prev ? { ...prev, company_check: res.company_check } : prev))
      onToast(`已完成「${activePkg.company}」企业背调`, 'ok')
    } catch (err) {
      onToast(err instanceof Error ? err.message : '企业背调失败', 'error')
    } finally {
      setVerifyingCompany(false)
    }
  }, [activePkg, verifyingCompany, onToast])

  useEffect(() => {
    if (!focusPackageId) return
    setSelectedId(focusPackageId)
    onFocusPackageConsumed?.()
  }, [focusPackageId, onFocusPackageConsumed])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return
      }
      if (matchesShortcut(e, shortcuts.review_next) || (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'ArrowRight')) {
        if (!packages.length) return
        e.preventDefault()
        const idx = packages.findIndex((p) => p.package_id === selectedId)
        const next = packages[(idx + 1) % packages.length]
        if (next) setSelectedId(next.package_id)
      } else if (matchesShortcut(e, shortcuts.review_prev) || (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'ArrowLeft')) {
        if (!packages.length) return
        e.preventDefault()
        const idx = packages.findIndex((p) => p.package_id === selectedId)
        const prev = packages[(idx - 1 + packages.length) % packages.length]
        if (prev) setSelectedId(prev.package_id)
      } else if (matchesShortcut(e, shortcuts.review_approve)) {
        e.preventDefault()
        void handleDecide('approve')
      } else if (matchesShortcut(e, shortcuts.review_later)) {
        e.preventDefault()
        void handleDecide('later')
      } else if (matchesShortcut(e, shortcuts.review_reject)) {
        e.preventDefault()
        void handleDecide('reject')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [packages, selectedId, handleDecide, shortcuts])

  const copyText = (txt: string, label: string) => {
    if (!txt) return
    void navigator.clipboard.writeText(txt)
    onToast(`已复制${label}`, 'ok')
  }

  const handleBatchBuildPackages = async () => {
    setBatchBuilding(true)
    try {
      const res = await api.triggerRunScreen()
      const built = Number(res.steps?.stage2?.packages_built ?? 0)
      if (built > 0) {
        onToast(`已为 ${built} 个初筛达标岗位生成定制简历并加入待审`, 'ok')
      } else {
        onToast('当前暂无新的初筛达标岗位需要制包，可先去「岗位大盘」采岗或调整初筛阈值', 'info')
      }
      await loadList()
      onCountsChange?.()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '批量生成待审简历失败', 'error')
    } finally {
      setBatchBuilding(false)
    }
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col gap-3.5 overflow-hidden">
      {undoBanner && (
        <div className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-[var(--accent-border)] bg-[var(--bg-surface)] px-4 py-2 text-[12.5px] shadow-2xl backdrop-blur-xl">
          <span className="text-[var(--text-primary)]">
            {undoBanner.company} · {undoBanner.label}
          </span>
          <button
            type="button"
            onClick={() => void handleUndoDecision()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1 text-[11.5px] font-semibold text-white hover:opacity-90"
          >
            <Undo2 className="h-3 w-3" />
            3 秒撤销
          </button>
        </div>
      )}
      {/* Main Curated Lightbox Stage: Floating A4 Canvas + Transparent AI Lens */}
      <div className="reveal-block grid flex-1 min-h-0 grid-cols-1 gap-4 lg:grid-cols-[1fr_420px]">
        {/* Left: Curated A4 PDF Lightbox */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {!activePkg ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-[13px] text-[var(--text-muted)]">
              <span>{loading ? '正在加载定制简历灯箱...' : '当前筛选下暂无待审投递包'}</span>
              {!loading && (
                <Button
                  variant="signal"
                  size="sm"
                  disabled={batchBuilding}
                  onClick={() => void handleBatchBuildPackages()}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {batchBuilding ? '正在为达标岗位批量生成定制简历...' : '一键拉取初筛达标岗生成待审简历（+15 份）'}
                </Button>
              )}
            </div>
          ) : (
            <div className="flex h-full min-h-0 flex-col">
              <div className="min-h-0 flex-1">
                <ResumeWysiwygEditor
                  packageId={activePkg.package_id}
                  initialTemplateId={activeTemplate}
                  templates={templates}
                  onToast={onToast}
                  onTemplateChange={(tid) => setActiveTemplate(tid)}
                  onSavedPdf={(tid) => {
                    setActiveTemplate(tid)
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Right: Transparent AI Match Lens */}
        <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {/* Compact Filter Ribbon */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2.5">
            <SegmentedControl
              value={jobType}
              onChange={setJobType}
              size="xs"
              options={[
                { value: 'all', label: '全部', count: campusCount + internCount },
                { value: '校招', label: '校招', count: campusCount },
                { value: '实习', label: '实习', count: internCount },
              ]}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-1.5 py-0.5">
                <MapPin className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                <select
                  aria-label="按工作地区筛选"
                  value={cityFilter}
                  onChange={(e) => setCityFilter(e.target.value)}
                  className="max-w-[116px] bg-transparent text-[11px] font-medium text-[var(--text-primary)] outline-none cursor-pointer"
                >
                  <option value="">全部地区</option>
                  {availableCities.map((c) => (
                    <option key={c.city} value={c.city}>
                      {c.city} ({c.count})
                    </option>
                  ))}
                </select>
                {cityFilter && (
                  <button
                    type="button"
                    onClick={() => setCityFilter('')}
                    title="清除地区筛选"
                    className="text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    ×
                  </button>
                )}
              </div>
              {(
                [
                  ['pending', '待审'],
                  ['approve', '通过'],
                  ['later', '暂缓'],
                  ['reject', '跳过'],
                  ['all', '全部'],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDecision(val)}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer',
                    decision === val
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                  )}
                >
                  {lbl}
                </button>
              ))}
                <button
                  type="button"
                  disabled={batchBuilding}
                  onClick={() => void handleBatchBuildPackages()}
                  title="从岗位大盘初筛达标岗位中批量生成下一批定制简历进入待审"
                  className="ml-1 inline-flex items-center gap-1 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] hover:opacity-90 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="h-3 w-3" />
                  {batchBuilding ? '制包中...' : '+拉取待审'}
                </button>
              {filterActive && (
                <button
                  type="button"
                  onClick={() => setIgnoreFilter((v) => !v)}
                  title={ignoreFilter ? '恢复全局筛选' : '暂时绕过全局筛选'}
                  className={cn(
                    'ml-1 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] cursor-pointer',
                    ignoreFilter
                      ? 'border-[var(--amber)]/35 bg-[var(--amber-soft)] text-[var(--amber)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-muted)]',
                  )}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="relative mt-1 w-full">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  decision === 'approve'
                    ? '搜索已通过的公司、岗位或城市...'
                    : '搜索公司、岗位名称或城市...'
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] py-1.5 pl-8 pr-7 text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  title="清空搜索"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  ×
                </button>
              )}
            </div>
          </div>

          {!activePkg ? (
            <div className="flex flex-1 items-center justify-center p-6 text-[13px] text-[var(--text-muted)]">
              请选择下方胶片卡片查看岗位详情与定制简历
            </div>
          ) : (
            <div className="flex flex-1 min-h-0 flex-col overflow-y-auto p-4 space-y-3.5">
              {/* Company Lockup & Score Ring */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <CompanyAvatar name={activePkg.company} logoUrl={activePkg.company_logo_url} size="lg" />
                  <div className="min-w-0">
                    <h2 className="truncate text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
                      {activePkg.company}
                    </h2>
                    <div className="truncate text-[12.5px] text-[var(--text-secondary)]">{activePkg.title}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Badge tone="signal">{activePkg.job_type}</Badge>
                      <Badge tone="neutral">{formatChannelLabel(activePkg.apply_channel)}</Badge>
                      {activePkg.cities?.[0] && <Badge tone="neutral">{activePkg.cities.slice(0, 2).join('/')}</Badge>}
                      {activePkg.url && (
                        <a
                          href={activePkg.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-[11px] text-[var(--accent)] hover:underline"
                        >
                          原页 <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                <ScoreRing score={activePkg.score} size={48} strokeWidth={3.6} />
              </div>

              {/* Company Verification Strip */}
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 py-2 text-[11.5px]">
                <div className="flex items-center gap-2 min-w-0">
                  {activePkg.company_check?.risk_level === 'severe' ? (
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[var(--rose)]" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--emerald)]" />
                  )}
                  <span className="truncate text-[var(--text-secondary)]">
                    {activePkg.company_check?.risk_summary || '尚未运行企业背调，点击右侧即时核验'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={verifyingCompany}
                  onClick={() => void handleVerifyCompany()}
                  className="shrink-0 font-medium text-[var(--accent)] hover:underline cursor-pointer disabled:opacity-50"
                >
                  {verifyingCompany ? '核验中' : '立即核验'}
                </button>
              </div>

              {/* Lens Sub-Tabs */}
              <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                {(
                  [
                    ['jd', '完整 JD'],
                    ['qa', '网申 QA'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setLensTab(k)}
                    className={cn(
                      'rounded-full px-3 py-1 text-[11.5px] font-medium cursor-pointer border',
                      lensTab === k
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]',
                    )}
                  >
                    {lbl}
                  </button>
                ))}
                <span className="ml-auto font-mono-num text-[11px] text-[var(--text-muted)]">
                  {activePkg.factcheck_status === 'pass' ? '事实核验通过' : activePkg.factcheck_status}
                </span>
              </div>

              {(activePkg.custom_rule_hits ?? []).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[var(--text-muted)]">初筛命中：</span>
                  {(activePkg.custom_rule_hits ?? []).map((hit, idx) => (
                    <Badge key={idx} tone="signal">
                      {hit}
                    </Badge>
                  ))}
                </div>
              )}

              {/* Lens Body */}
              {lensTab === 'jd' && (
                <div className="whitespace-pre-wrap rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                  {activePkg.jd_text || '暂无职位详情原文'}
                </div>
              )}

              {lensTab === 'qa' && (
                <div className="space-y-2.5">
                  {activePkg.greeting && (
                    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[11.5px] font-semibold text-[var(--text-primary)]">
                        <span>破冰打招呼话术</span>
                        <button
                          type="button"
                          onClick={() => copyText(activePkg.greeting, '打招呼话术')}
                          className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          <Copy className="h-3 w-3" /> 复制
                        </button>
                      </div>
                      <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">{activePkg.greeting}</p>
                    </div>
                  )}
                  {Object.entries(activePkg.qa ?? {}).map(([q, a]) => (
                    <div
                      key={q}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text-primary)]">
                        <span>{q}</span>
                        <button
                          type="button"
                          onClick={() => copyText(String(a), '网申回答')}
                          className="shrink-0 text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          复制
                        </button>
                      </div>
                      <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">{String(a)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Bottom Floating Filmstrip Deck + Decision Triggers */}
      <div
        className="reveal-block glass-dock flex shrink-0 items-center justify-between gap-4 rounded-2xl border border-[var(--border-strong)] px-3.5 py-2.5"
        style={{ animationDelay: '75ms' }}
      >
        <div className="flex flex-1 min-w-0 items-center gap-2 overflow-x-auto pb-0.5">
          {packages.length === 0 ? (
            <span className="px-2 text-[12px] text-[var(--text-muted)]">暂无可切换的定制投递包</span>
          ) : (
            packages.map((pkg) => {
              const active = pkg.package_id === activePkg?.package_id
              return (
                <button
                  key={pkg.package_id}
                  type="button"
                  onClick={() => setSelectedId(pkg.package_id)}
                  className={cn(
                    'flex w-[225px] shrink-0 items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left cursor-pointer',
                    active
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]',
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CompanyAvatar name={pkg.company} logoUrl={pkg.company_logo_url} size="xs" />
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-semibold text-[var(--text-primary)]">{pkg.company}</div>
                      <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                        {pkg.cities?.[0] || '全国'} · {formatDecisionLabel(pkg.decision)}
                      </div>
                    </div>
                  </div>
                  <ScoreRing score={pkg.score} size={30} strokeWidth={2.6} />
                </button>
              )
            })
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={!activePkg || deciding}
            onClick={() => void handleTrash()}
            title="移入垃圾箱（可在「设置 → 垃圾箱」中随时恢复或永久删除）"
            className="text-[var(--text-muted)] hover:bg-[var(--rose-soft)] hover:text-[var(--rose)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            删除
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!activePkg || deciding}
            onClick={() => void handleDecide('reject')}
          >
            <X className="h-3.5 w-3.5 text-[var(--rose)]" />
            跳过 <Kbd>R</Kbd>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!activePkg || deciding}
            onClick={() => void handleDecide('later')}
          >
            <Clock className="h-3.5 w-3.5 text-[var(--amber)]" />
            暂缓 <Kbd>L</Kbd>
          </Button>
          <Button
            variant="signal"
            size="sm"
            disabled={!activePkg || deciding}
            onClick={() => void handleDecide('approve')}
          >
            <Check className="h-3.5 w-3.5" />
            通过并入队 <Kbd>A</Kbd>
          </Button>
        </div>
      </div>
    </div>
  )
}
