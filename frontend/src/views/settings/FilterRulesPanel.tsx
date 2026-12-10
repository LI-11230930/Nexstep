import type { Dispatch, SetStateAction } from 'react'
import { Plus, Sparkles, Trash2 } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Button } from '../../components/ui/Button'

export interface CustomFilterRule {
  id: string
  name: string
  enabled: boolean
  field: string
  match_mode: string
  values: string[]
  action: string
  score: number
}

interface FilterRulesPanelProps {
  cfEnabled: boolean
  setCfEnabled: (v: boolean) => void
  cfMode: string
  setCfMode: (v: string) => void
  cfBaseScore: number
  setCfBaseScore: (v: number) => void
  cfMinScore: number
  setCfMinScore: (v: number) => void
  cfRules: CustomFilterRule[]
  setCfRules: Dispatch<SetStateAction<CustomFilterRule[]>>
  recommendedRules: CustomFilterRule[]
  fieldOptions: { value: string; label: string }[]
  actionOptions: { value: string; label: string }[]
  setDirty: (v: boolean) => void
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

export function FilterRulesPanel({
  cfEnabled,
  setCfEnabled,
  cfBaseScore,
  setCfBaseScore,
  cfMinScore,
  setCfMinScore,
  cfRules,
  setCfRules,
  recommendedRules,
  fieldOptions,
  actionOptions,
  setDirty,
  onToast,
}: FilterRulesPanelProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">自定义筛选引擎</h2>
          <p className="text-[12px] text-[var(--text-secondary)]">实时作用于审阅台队列、全库信号光谱与云端中继筛选</p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-medium">
          <input
            type="checkbox"
            checked={cfEnabled}
            onChange={(e) => {
              setCfEnabled(e.target.checked)
              setDirty(true)
            }}
            className="accent-[var(--accent)]"
          />
          启用全局筛选
        </label>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <div>
          <label className="text-[11.5px] text-[var(--text-muted)]">规则起评基准分</label>
          <input
            type="number"
            min={0}
            max={100}
            value={cfBaseScore}
            onChange={(e) => {
              setCfBaseScore(Number(e.target.value))
              setDirty(true)
            }}
            className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 font-mono-num text-[12.5px] text-[var(--text-primary)] focus:outline-none"
          />
        </div>
        <div>
          <label className="text-[11.5px] text-[var(--text-muted)]">最低展示阈值分</label>
          <input
            type="number"
            min={0}
            max={200}
            value={cfMinScore}
            onChange={(e) => {
              setCfMinScore(Number(e.target.value))
              setDirty(true)
            }}
            className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 font-mono-num text-[12.5px] text-[var(--text-primary)] focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-primary)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>推荐参考规则（共 {recommendedRules.length} 条 · 由你按需决定是否采用）</span>
          </div>
          <button
            type="button"
            onClick={() => {
              const existingIds = new Set(cfRules.map((r) => r.id))
              const toAdd = recommendedRules.filter((rec) => !existingIds.has(rec.id))
              if (toAdd.length === 0) {
                onToast('推荐规则已全部在你的列表中', 'info')
                return
              }
              setCfRules((prev) => [...prev, ...toAdd.map((r) => ({ ...r, values: [...r.values] }))])
              setDirty(true)
              onToast(`已导入 ${toAdd.length} 条推荐规则，可自由修改分值后保存`, 'ok')
            }}
            className="cursor-pointer rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] hover:opacity-90"
          >
            全部加入
          </button>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {recommendedRules.map((rec) => {
            const adopted = cfRules.some((r) => r.id === rec.id)
            const sign = rec.action === 'subtract' ? `-${rec.score}` : `+${rec.score}`
            return (
              <div
                key={rec.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">{rec.name}</span>
                    <span
                      className={cn(
                        'shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                        rec.action === 'subtract'
                          ? 'bg-[var(--rose-soft)] text-[var(--rose)]'
                          : 'bg-[var(--emerald-soft)] text-[var(--emerald)]',
                      )}
                    >
                      {sign} 分
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[10.5px] text-[var(--text-muted)]">
                    关键词：{rec.values.join(' / ')}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={adopted}
                  onClick={() => {
                    setCfRules((prev) => [...prev, { ...rec, values: [...rec.values] }])
                    setDirty(true)
                  }}
                  className="shrink-0 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:cursor-default disabled:opacity-45"
                >
                  {adopted ? '已采用' : '采用'}
                </button>
              </div>
            )
          })}
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
            我的自定义规则明细（{cfRules.length} 条）
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setCfRules((prev) => [
                ...prev,
                {
                  id: `custom_${Date.now()}`,
                  name: `自定义规则 ${prev.length + 1}`,
                  enabled: true,
                  field: 'any_text',
                  match_mode: 'multi_any',
                  values: [],
                  action: 'add',
                  score: 15,
                },
              ])
              setDirty(true)
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            新增一条规则
          </Button>
        </div>

        {cfRules.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-1)] p-4 text-center text-[12px] text-[var(--text-secondary)]">
            当前尚未配置任何规则，可点击上方推荐规则「采用」或点「新增一条规则」完全自定义。
          </div>
        ) : (
          <div className="space-y-2.5">
            {cfRules.map((rule, idx) => (
              <div
                key={rule.id || idx}
                className={cn(
                  'space-y-2.5 rounded-2xl border p-3.5 transition-opacity',
                  rule.enabled
                    ? 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface-1)] opacity-60',
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={`启用规则 ${rule.name}`}
                    checked={rule.enabled}
                    onChange={(e) => {
                      const next = [...cfRules]
                      next[idx] = { ...rule, enabled: e.target.checked }
                      setCfRules(next)
                      setDirty(true)
                    }}
                    className="cursor-pointer accent-[var(--accent)]"
                  />
                  <input
                    value={rule.name}
                    onChange={(e) => {
                      const next = [...cfRules]
                      next[idx] = { ...rule, name: e.target.value }
                      setCfRules(next)
                      setDirty(true)
                    }}
                    placeholder="规则名称"
                    className="h-8 min-w-[140px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                  />
                  <select
                    value={rule.field}
                    onChange={(e) => {
                      const next = [...cfRules]
                      next[idx] = { ...rule, field: e.target.value }
                      setCfRules(next)
                      setDirty(true)
                    }}
                    className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--text-primary)] focus:outline-none"
                  >
                    {fieldOptions.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={rule.action}
                    onChange={(e) => {
                      const next = [...cfRules]
                      next[idx] = { ...rule, action: e.target.value }
                      setCfRules(next)
                      setDirty(true)
                    }}
                    className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--text-primary)] focus:outline-none"
                  >
                    {actionOptions.map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                  {(rule.action === 'add' || rule.action === 'subtract') && (
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={rule.score}
                        onChange={(e) => {
                          const next = [...cfRules]
                          next[idx] = { ...rule, score: Number(e.target.value) }
                          setCfRules(next)
                          setDirty(true)
                        }}
                        className="h-8 w-16 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono-num text-[12px] text-[var(--text-primary)] focus:outline-none"
                      />
                      <span className="text-[11px] text-[var(--text-muted)]">分</span>
                    </div>
                  )}
                  <button
                    type="button"
                    title="删除此规则"
                    onClick={() => {
                      setCfRules((prev) => prev.filter((_, i) => i !== idx))
                      setDirty(true)
                    }}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--rose-soft)] hover:text-[var(--rose)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <input
                  value={rule.values.join(', ')}
                  onChange={(e) => {
                    const tokens = e.target.value
                      .split(/[,，、;；\n]+/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                    const next = [...cfRules]
                    next[idx] = { ...rule, values: tokens }
                    setCfRules(next)
                    setDirty(true)
                  }}
                  placeholder="命中关键词（中英文逗号分隔，如：审计, 财务, CPA）"
                  className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--text-secondary)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-3 text-[11.5px] text-[var(--text-secondary)]">
        当前规则状态：
        {cfEnabled
          ? `已启用（本地规则初筛，基准 ${cfBaseScore} 分，展示门槛 ${cfMinScore} 分，生效 ${cfRules.filter((r) => r.enabled).length} 条规则）`
          : '已关闭（展示全部有效在招岗位）'}
      </div>
    </div>
  )
}
