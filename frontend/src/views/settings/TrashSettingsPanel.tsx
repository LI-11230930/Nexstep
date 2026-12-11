import { useCallback, useEffect, useState } from 'react'
import { RotateCcw, Trash2, RefreshCw } from 'lucide-react'
import { api } from '../../lib/api'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { formatDecisionLabel } from '../../lib/utils'

interface TrashItem {
  package_id: number
  job_id: number
  company: string
  title: string
  score: number
  cities: string[]
  job_type: string
  decision: string
  deleted_at: string
  source: string
  is_manual?: number
}

interface TrashSettingsPanelProps {
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

export function TrashSettingsPanel({ onToast }: TrashSettingsPanelProps) {
  const [items, setItems] = useState<TrashItem[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [emptying, setEmptying] = useState(false)

  const loadTrash = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.fetchTrashPackages()
      setItems(res.items || [])
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载垃圾箱失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [onToast])

  useEffect(() => {
    void loadTrash()
  }, [loadTrash])

  const handleRestore = async (item: TrashItem) => {
    setBusyId(item.package_id)
    try {
      await api.restoreTrashPackage(item.package_id)
      onToast(`已恢复「${item.company} · ${item.title}」至审阅列表`, 'ok')
      await loadTrash()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '恢复失败', 'error')
    } finally {
      setBusyId(null)
    }
  }

  const handlePermanentDelete = async (item: TrashItem) => {
    setBusyId(item.package_id)
    try {
      await api.permanentlyDeleteTrashPackage(item.package_id)
      onToast(`已彻底删除「${item.company}」`, 'info')
      await loadTrash()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '永久删除失败', 'error')
    } finally {
      setBusyId(null)
    }
  }

  const handleEmpty = async () => {
    if (items.length === 0) return
    setEmptying(true)
    try {
      const res = await api.emptyTrash()
      onToast(`已清空垃圾箱（彻底删除 ${res.deleted_count} 条记录）`, 'info')
      await loadTrash()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '清空失败', 'error')
    } finally {
      setEmptying(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">审阅垃圾箱（回收站）</h3>
          <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
            在审阅界面删除的岗位投递包会暂存于此（若此前已通过会同步移出投递队列）。可随时一键恢复，或手动永久删除。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="xs" disabled={loading} onClick={() => void loadTrash()}>
            <RefreshCw className="h-3 w-3" />
            刷新
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={emptying || items.length === 0}
            onClick={() => void handleEmpty()}
            className="text-[var(--rose)] hover:bg-[var(--rose-soft)]"
          >
            <Trash2 className="h-3 w-3" />
            {emptying ? '清空中...' : `清空垃圾箱 (${items.length})`}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] py-10 text-center text-[12px] text-[var(--text-muted)]">
          正在加载垃圾箱...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface-1)] py-12 text-center text-[12.5px] text-[var(--text-muted)]">
          垃圾箱为空，暂无已删除的审阅投递包。
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <div
              key={item.package_id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3.5 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                    {item.company}
                  </span>
                  <span className="truncate text-[12px] text-[var(--text-secondary)]">{item.title}</span>
                  <Badge tone="neutral">{item.score} 分</Badge>
                  <Badge tone="neutral">{formatDecisionLabel(item.decision)}</Badge>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[11px] text-[var(--text-muted)]">
                  <span>{item.cities?.slice(0, 2).join(' / ') || '全国'}</span>
                  <span>·</span>
                  <span>{item.job_type || '校招'}</span>
                  <span>·</span>
                  <span>删除于 {(item.deleted_at || '').replace('T', ' ').slice(0, 16)}</span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={busyId === item.package_id}
                  onClick={() => void handleRestore(item)}
                >
                  <RotateCcw className="h-3 w-3" />
                  恢复至审阅
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busyId === item.package_id}
                  onClick={() => void handlePermanentDelete(item)}
                  className="text-[var(--rose)] hover:bg-[var(--rose-soft)]"
                >
                  <Trash2 className="h-3 w-3" />
                  永久删除
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
