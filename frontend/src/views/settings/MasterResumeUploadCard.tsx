import { useRef, useState } from 'react'
import { ChevronDown, ChevronUp, FileUp, Sparkles, Upload } from 'lucide-react'
import { api, type AppSettingsPayload } from '../../lib/api'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'

interface MasterResumeUploadCardProps {
  master?: AppSettingsPayload['master']
  onUploaded: () => Promise<void>
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

const CAT_LABELS: Record<string, string> = {
  internship: '实习',
  project: '项目',
  training: '实训/校园',
}

export function MasterResumeUploadCard({ master, onUploaded, onToast }: MasterResumeUploadCardProps) {
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [autoSyncProfile, setAutoSyncProfile] = useState(true)
  const [pasteMode, setPasteMode] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [uploading, setUploading] = useState(false)
  const [showPreview, setShowPreview] = useState(false)

  const handleFileChange = async (file: File | null) => {
    if (!file) return
    setUploading(true)
    try {
      const lower = file.name.toLowerCase()
      const isBinary = lower.endsWith('.pdf') || lower.endsWith('.docx')
      let payload: {
        filename: string
        content_text?: string
        content_base64?: string
        auto_sync_profile: boolean
      }
      if (isBinary) {
        const buf = await file.arrayBuffer()
        const bytes = new Uint8Array(buf)
        let binary = ''
        for (let i = 0; i < bytes.length; i += 1) {
          binary += String.fromCharCode(bytes[i])
        }
        payload = {
          filename: file.name,
          content_base64: btoa(binary),
          auto_sync_profile: autoSyncProfile,
        }
      } else {
        const text = await file.text()
        payload = {
          filename: file.name,
          content_text: text,
          auto_sync_profile: autoSyncProfile,
        }
      }
      const res = await api.importResume(payload)
      const modeLabel = res.parsed_with_llm ? 'AI 深度解析' : '结构化提取'
      const expText = res.experiences_count ? `${res.experiences_count} 段经历、` : ''
      onToast(
        `简历母版已更新（${modeLabel}：${expText}${res.bullets_count} 条要点）`,
        'ok',
      )
      await onUploaded()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '简历母版上传解析失败', 'error')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const handlePasteSubmit = async () => {
    const clean = pasteText.trim()
    if (clean.length < 20) {
      onToast('请粘贴完整的个人简历内容（至少 20 字）', 'error')
      return
    }
    setUploading(true)
    try {
      const res = await api.importResume({
        filename: 'pasted_master_resume.txt',
        content_text: clean,
        auto_sync_profile: autoSyncProfile,
      })
      const modeLabel = res.parsed_with_llm ? 'AI 深度解析' : '结构化提取'
      onToast(
        `简历母版已更新（${modeLabel}：${res.experiences_count ?? 0} 段经历、${res.bullets_count} 条要点）`,
        'ok',
      )
      setPasteText('')
      setPasteMode(false)
      await onUploaded()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '粘贴解析失败', 'error')
    } finally {
      setUploading(false)
    }
  }

  const experiences = master?.experiences_preview || []

  return (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--accent)]" />
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              个人简历母版（Master）上传与智能解析
            </h3>
            <Badge tone={master?.loaded ? 'pass' : 'warn'}>
              {master?.loaded ? `${master.version_tag}` : '未导入'}
            </Badge>
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
            大模型打分与定制简历的全部事实依据（教育背景、实习、个人项目与技能）均来源于此母版。项目或经历更新后，重新上传最新版简历（支持 PDF / Word .docx / Markdown / TXT / HTML / JSON）即可同步刷新。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.docx,.md,.txt,.html,.htm,.json"
            className="hidden"
            onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
          />
          <Button
            variant="signal"
            size="xs"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            {uploading ? '解析入库中...' : '上传新版简历文件'}
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={uploading}
            onClick={() => setPasteMode((v) => !v)}
          >
            <FileUp className="h-3.5 w-3.5" />
            {pasteMode ? '收起文本粘贴' : '直接粘贴简历正文'}
          </Button>
        </div>
      </div>

      {/* Current Master Status & Auto-Sync Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--text-secondary)]">
          {master?.loaded ? (
            <>
              <span>
                院校专业：<strong className="text-[var(--text-primary)]">{master.school || '—'} · {master.major || '—'}</strong>
              </span>
              <span>经历数：<strong className="font-mono-num text-[var(--text-primary)]">{master.experiences_count ?? experiences.length}</strong></span>
              <span>事实要点：<strong className="font-mono-num text-[var(--text-primary)]">{master.bullets ?? master.bullets_count ?? 0}</strong> 条</span>
              {typeof master.skills_count === 'number' && (
                <span>技能项：<strong className="font-mono-num text-[var(--text-primary)]">{master.skills_count}</strong></span>
              )}
            </>
          ) : (
            <span className="text-[var(--amber)]">尚未上传个人简历母版，建议立即上传 PDF 或 Word 简历。</span>
          )}
        </div>
        {experiences.length > 0 && (
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
          >
            <span>查看当前已加载经历 ({experiences.length})</span>
            {showPreview ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        )}
      </div>

      {/* Collapsible Loaded Experiences Preview */}
      {showPreview && experiences.length > 0 && (
        <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          {experiences.map((exp, idx) => (
            <div
              key={`${exp.organization}-${idx}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface-1)] px-3 py-1.5 text-[11.5px]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Badge tone="neutral">{CAT_LABELS[exp.category] || exp.category}</Badge>
                <span className="font-semibold text-[var(--text-primary)] truncate">{exp.organization}</span>
                <span className="text-[var(--text-secondary)] truncate">· {exp.role}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--text-muted)]">
                <span>{exp.period || '—'}</span>
                <span className="font-mono-num">{exp.bullet_count} 条要点</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Optional Direct Paste Box */}
      {pasteMode && (
        <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <textarea
            rows={7}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="将你的完整个人简历全文（含教育背景、实习、Nexstep 等个人项目、技能证书）粘贴在此处，系统将调用当前配置的模型自动结构化提取并更新简历母版..."
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-3 text-[12px] leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="xs" onClick={() => setPasteMode(false)}>
              取消
            </Button>
            <Button variant="signal" size="xs" disabled={uploading} onClick={() => void handlePasteSubmit()}>
              {uploading ? '解析入库中...' : '解析并更新母版'}
            </Button>
          </div>
        </div>
      )}

      <label className="inline-flex cursor-pointer select-none items-center gap-2 text-[11.5px] text-[var(--text-secondary)]">
        <input
          type="checkbox"
          checked={autoSyncProfile}
          onChange={(e) => setAutoSyncProfile(e.target.checked)}
          className="accent-[var(--accent)]"
        />
        <span>上传解析后，自动提取并同步更新上方「专业、预计毕业年份、证书」等求职画像字段</span>
      </label>
    </div>
  )
}
