import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Mail } from 'lucide-react'
import type { ApplicationItem } from '../lib/api'
import { cn } from '../lib/utils'

interface QueueCalendarViewProps {
  apps: ApplicationItem[]
  onOpenEmail: (packageId: number) => void
  onAdvanceStatus: (app: ApplicationItem, nextStatus: string) => void
}

function parseDateKey(raw?: string | null): string | null {
  if (!raw) return null
  const m = String(raw).match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (!m) return null
  const y = m[1]
  const mo = m[2].padStart(2, '0')
  const d = m[3].padStart(2, '0')
  return `${y}-${mo}-${d}`
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

export function QueueCalendarView({ apps, onOpenEmail, onAdvanceStatus }: QueueCalendarViewProps) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth()) // 0-indexed

  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

  const eventsByDay = useMemo(() => {
    const map = new Map<string, { app: ApplicationItem; kind: 'deadline' | 'submitted' }[]>()
    const add = (key: string | null, app: ApplicationItem, kind: 'deadline' | 'submitted') => {
      if (!key) return
      const arr = map.get(key) || []
      arr.push({ app, kind })
      map.set(key, arr)
    }
    apps.forEach((a) => {
      add(parseDateKey(a.deadline), a, 'deadline')
      if (a.submitted_at) add(parseDateKey(a.submitted_at), a, 'submitted')
    })
    return map
  }, [apps])

  const cells = useMemo(() => {
    const firstDay = new Date(year, month, 1)
    const startWeekday = (firstDay.getDay() + 6) % 7 // Monday = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const out: { day: number | null; key: string }[] = []
    for (let i = 0; i < startWeekday; i += 1) out.push({ day: null, key: `pad-start-${i}` })
    for (let d = 1; d <= daysInMonth; d += 1) {
      const k = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      out.push({ day: d, key: k })
    }
    while (out.length % 7 !== 0) out.push({ day: null, key: `pad-end-${out.length}` })
    return out
  }, [month, year])

  const shiftMonth = (delta: number) => {
    const d = new Date(year, month + delta, 1)
    setYear(d.getFullYear())
    setMonth(d.getMonth())
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[110px] text-center font-mono text-[13.5px] font-semibold text-[var(--text-primary)]">
            {year} 年 {month + 1} 月
          </span>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setYear(now.getFullYear())
              setMonth(now.getMonth())
            }}
            className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            今天
          </button>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            网申截止
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            已投递/推进
          </span>
        </div>
      </div>

      <div className="grid grid-cols-7 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-1)] text-center text-[11px] font-semibold text-[var(--text-muted)]">
        {WEEKDAYS.map((w) => (
          <div key={w} className="py-1.5">
            周{w}
          </div>
        ))}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-7 auto-rows-fr divide-x divide-y divide-[var(--border-subtle)] overflow-y-auto">
        {cells.map((cell) => {
          const evs = cell.day ? eventsByDay.get(cell.key) || [] : []
          const isToday = cell.key === todayKey
          return (
            <div
              key={cell.key}
              className={cn(
                'min-h-[92px] p-1.5',
                !cell.day && 'bg-[var(--bg-surface-1)]/40',
                isToday && 'bg-[var(--accent-soft)]/50',
              )}
            >
              {cell.day && (
                <div className="mb-1 flex items-center justify-between">
                  <span
                    className={cn(
                      'inline-flex h-5 w-5 items-center justify-center rounded-full font-mono text-[11px]',
                      isToday ? 'bg-[var(--accent)] font-bold text-white' : 'text-[var(--text-secondary)]',
                    )}
                  >
                    {cell.day}
                  </span>
                </div>
              )}
              <div className="space-y-1">
                {evs.slice(0, 3).map((ev, idx) => (
                  <div
                    key={`${ev.app.id}-${ev.kind}-${idx}`}
                    className={cn(
                      'group flex items-center justify-between gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium',
                      ev.kind === 'deadline'
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200'
                        : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200',
                    )}
                    title={`${ev.app.company} · ${ev.app.title}（${ev.app.status}）`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onAdvanceStatus(ev.app, ev.app.status === '待提交' ? '已投递' : '面试中')
                      }
                      className="min-w-0 flex-1 cursor-pointer truncate text-left"
                    >
                      {ev.kind === 'deadline' ? '截止 ' : ''}
                      {ev.app.company}
                    </button>
                    {ev.app.package_id && (
                      <button
                        type="button"
                        title="邮箱直投"
                        onClick={() => onOpenEmail(ev.app.package_id!)}
                        className="hidden shrink-0 cursor-pointer text-[var(--accent)] group-hover:inline-flex"
                      >
                        <Mail className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
                {evs.length > 3 && (
                  <div className="px-1 text-[10px] text-[var(--text-muted)]">+{evs.length - 3} 项</div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
