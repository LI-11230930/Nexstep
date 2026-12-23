import { useState } from 'react'
import { CheckSquare, Copy, FileText, Sparkles, Trash2, Upload, X } from 'lucide-react'
import { api } from '../lib/api'
import { Button } from './ui/Button'

interface ParsedJobDraft {
  company: string
  title: string
  cities: string
  job_type: string
  url: string
  email: string
  deadline: string
  jd_text: string
  selected: boolean
}

interface ManualIngestModalProps {
  open: boolean
  onClose: () => void
  onImported: () => void
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

export function ManualIngestModal({ open, onClose, onImported, onToast }: ManualIngestModalProps) {
  const [rawText, setRawText] = useState('')
  const [parsing, setParsing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [notice, setNotice] = useState('')
  const [drafts, setDrafts] = useState<ParsedJobDraft[]>([])

  if (!open) return null

  const handleParse = async () => {
    if (!rawText.trim()) {
      onToast('请先粘贴招聘汇总推文或单条 JD 文本', 'error')
      return
    }
    setParsing(true)
    setNotice('')
    try {
      const res = await api.parseJobsText(rawText, 'split')
      if (res.notice) setNotice(res.notice)
      const mapped: ParsedJobDraft[] = (res.jobs || []).map((j) => ({
        company: j.company || '',
        title: j.title || '',
        cities: (j.cities || []).join(', '),
        job_type: j.job_type || '校招',
        url: j.url || '',
        email: j.email || '',
        deadline: j.deadline || '',
        jd_text: j.jd_text || '',
        selected: true,
      }))
      setDrafts(mapped)
      if (!mapped.length) {
        onToast('未从文本中识别出有效岗位，请检查内容后重试', 'info')
      } else {
        onToast(`已识别 ${mapped.length} 条岗位，核对勾选后即可一键去重入库`, 'ok')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '拆分解析失败', 'error')
    } finally {
      setParsing(false)
    }
  }

  const handleImport = async () => {
    const picked = drafts.filter((d) => d.selected && d.company.trim() && d.title.trim())
    if (!picked.length) {
      onToast('请至少勾选一条包含公司名与岗位名的条目', 'error')
      return
    }
    setImporting(true)
    try {
      const res = await api.importParsedJobs(
        picked.map((d) => ({
          company: d.company.trim(),
          title: d.title.trim(),
          cities: d.cities
            .split(/[,，/、\s]+/)
            .map((s) => s.trim())
            .filter(Boolean),
          job_type: d.job_type || '校招',
          url: d.url.trim(),
          email: d.email.trim(),
          deadline: d.deadline.trim(),
          jd_text: d.jd_text.trim(),
        })),
      )
      onToast(`入库完成：新增 ${res.inserted} 条，更新 ${res.updated} 条岗位`, 'ok')
      setRawText('')
      setDrafts([])
      setNotice('')
      onImported()
      onClose()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '入库失败', 'error')
    } finally {
      setImporting(false)
    }
  }

  const updateDraft = (idx: number, patch: Partial<ParsedJobDraft>) => {
    setDrafts((prev) => prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)))
  }

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-13 z-50 flex items-center justify-center bg-black/45 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="粘贴推文拆分入库"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              粘贴汇总推文 / 手工 JD 智能拆分入库
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <div className="space-y-2">
            <label className="block text-[12px] font-medium text-[var(--text-primary)]">
              粘贴微信招聘汇总帖、校招群消息或单条岗位描述（仅处理你粘贴的文本）
            </label>
            <textarea
              rows={5}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="例如：直接粘贴含多家公司与投递邮箱/网申链接的公众号汇总文本..."
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-3 text-[12.5px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] text-[var(--text-muted)]">
                AI 会自动识别公司、岗位、城市、截止日与投递邮箱/链接，预览确认后再入库。
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (!rawText.trim()) {
                      onToast('请先在上方粘贴招聘推文或 JD 文本', 'error')
                      return
                    }
                    const prompt = `请把下面这段招聘推文拆分成清晰的岗位清单，每条按「公司名称 | 岗位名称 | 城市 | 校招/实习 | 投递链接或邮箱 | 截止日期」格式列出，只提取原文真实信息，不要编造：\n\n${rawText.trim()}`
                    void navigator.clipboard.writeText(prompt)
                    onToast('已复制整理提示词！可直接粘贴给豆包 / Kimi / DeepSeek 网页版免费整理', 'ok')
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  无 Key？复制提示词去豆包
                </Button>
                <Button variant="signal" size="sm" disabled={parsing} onClick={() => void handleParse()}>
                  <Sparkles className="h-3.5 w-3.5" />
                  {parsing ? 'AI 拆分解析中...' : '智能拆分预览'}
                </Button>
              </div>
            </div>
          </div>

          {notice && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-[12px] text-amber-700 dark:text-amber-300">
              {notice}
            </div>
          )}

          {drafts.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-[12.5px] font-semibold text-[var(--text-primary)]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
                  拆分结果预览（已勾选 {drafts.filter((d) => d.selected).length} / {drafts.length} 条）
                </span>
              </div>

              <div className="space-y-2.5">
                {drafts.map((item, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={(e) => updateDraft(idx, { selected: e.target.checked })}
                        className="h-4 w-4 cursor-pointer accent-[var(--accent)]"
                      />
                      <input
                        value={item.company}
                        onChange={(e) => updateDraft(idx, { company: e.target.value })}
                        placeholder="公司名称"
                        className="h-8 min-w-[140px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                      />
                      <input
                        value={item.title}
                        onChange={(e) => updateDraft(idx, { title: e.target.value })}
                        placeholder="岗位名称"
                        className="h-8 min-w-[160px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                      />
                      <select
                        value={item.job_type}
                        onChange={(e) => updateDraft(idx, { job_type: e.target.value })}
                        className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--text-primary)] outline-none"
                      >
                        <option value="校招">校招</option>
                        <option value="实习">实习</option>
                      </select>
                      <button
                        type="button"
                        title="移除此条"
                        onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== idx))}
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <input
                        value={item.cities}
                        onChange={(e) => updateDraft(idx, { cities: e.target.value })}
                        placeholder="城市（逗号分隔）"
                        className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--text-secondary)] outline-none"
                      />
                      <input
                        value={item.email}
                        onChange={(e) => updateDraft(idx, { email: e.target.value })}
                        placeholder="投递 HR 邮箱（选填）"
                        className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--text-secondary)] outline-none"
                      />
                      <input
                        value={item.url}
                        onChange={(e) => updateDraft(idx, { url: e.target.value })}
                        placeholder="网申链接（选填）"
                        className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--text-secondary)] outline-none"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-5 py-3">
          <span className="text-[11.5px] text-[var(--text-muted)]">入库时自动按「公司 + 岗位 + 类别」去重</span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              取消
            </Button>
            <Button
              variant="signal"
              size="sm"
              disabled={importing || drafts.filter((d) => d.selected).length === 0}
              onClick={() => void handleImport()}
            >
              <Upload className="h-3.5 w-3.5" />
              {importing ? '正在入库...' : `确认入库 (${drafts.filter((d) => d.selected).length})`}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
