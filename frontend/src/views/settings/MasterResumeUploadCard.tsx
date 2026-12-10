import { useRef, useState } from 'react'
import { ChevronDown, ChevronUp, FileText, FileUp, Sparkles, Trash2, Upload } from 'lucide-react'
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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function MasterResumeUploadCard({ master, onUploaded, onToast }: MasterResumeUploadCardProps) {
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [autoSyncProfile, setAutoSyncProfile] = useState(true)
  const [pasteMode, setPasteMode] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [uploading, setUploading] = useState(false)
  const [deletingName, setDeletingName] = useState<string | null>(null)
  const [showPreview, setShowPreview] = useState(false)

  const handleFilesChange = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    try {
      const encoded: { filename: string; content_text?: string; content_base64?: string }[] = []
      for (const file of Array.from(fileList)) {
        const lower = file.name.toLowerCase()
        const isBinary = lower.endsWith('.pdf') || lower.endsWith('.docx')
        if (isBinary) {
          const buf = await file.arrayBuffer()
          const bytes = new Uint8Array(buf)
          let binary = ''
          for (let i = 0; i < bytes.length; i += 1) {
            binary += String.fromCharCode(bytes[i])
          }
          encoded.push({
            filename: file.name,
            content_base64: btoa(binary),
          })
        } else {
          const text = await file.text()
          encoded.push({
            filename: file.name,
            content_text: text,
          })
        }
      }
      const res = await api.importResumeBatch({
        files: encoded,
        auto_sync_profile: autoSyncProfile,
      })
      const modeLabel = res.parsed_with_llm ? 'AI 深度解析' : '结构化提取'
      const expText = res.experiences_count ? `${res.experiences_count} 段经历、` : ''
      onToast(
        `已批量导入 ${res.imported_count} 份文件（${modeLabel}：${expText}${res.bullets_count ?? 0} 条要点）`,
        'ok',
      )
      await onUploaded()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '简历母版批量上传解析失败', 'error')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const handleDeleteDoc = async (filename: string) => {
    setDeletingName(filename)
    try {
      const res = await api.deleteMasterDoc(filename)
      onToast(
        res.rebuilt
          ? `已删除「${filename}」并重新整合剩余简历母版`
          : `已删除「${filename}」`,
        'ok',
      )
      await onUploaded()
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除文件失败', 'error')
    } finally {
      setDeletingName(null)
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
      const res = await api.importResumeBatch({
        files: [{ filename: 'pasted_master_resume.txt', content_text: clean }],
        auto_sync_profile: autoSyncProfile,
      })
      const modeLabel = res.parsed_with_llm ? 'AI 深度解析' : '结构化提取'
      onToast(
        `简历母版已更新（${modeLabel}：${res.experiences_count ?? 0} 段经历、${res.bullets_count ?? 0} 条要点）`,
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
  const uploadedDocs = master?.uploaded_docs || []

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
            大模型打分与定制简历的全部事实依据均来源于此母版。支持一次批量上传多份 PDF / Word (.docx) / Markdown / TXT / HTML / JSON（如主简历 + 项目作品集 + 证书材料），系统会自动融合解析，并支持随时删除已导入文件。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            multiple
            accept=".pdf,.docx,.md,.txt,.html,.htm,.json"
            className="hidden"
            onChange={(e) => void handleFilesChange(e.target.files)}
          />
          <Button
            variant="signal"
            size="xs"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            {uploading ? '批量解析入库中...' : '批量上传简历 / PDF'}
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

      {/* Uploaded Files List with Delete Action */}
      {uploadedDocs.length > 0 && (
        <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)]">
            <span>已导入的母版源文件（{uploadedDocs.length} 份）</span>
            <span>删除文件后会自动从剩余文件重新整合母版</span>
          </div>
          {uploadedDocs.map((doc) => (
            <div
              key={doc.filename}
              className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-surface-1)] px-3 py-1.5 text-[11.5px]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate font-medium text-[var(--text-primary)]">{doc.filename}</span>
                <span className="shrink-0 font-mono-num text-[10.5px] text-[var(--text-muted)]">
                  {formatFileSize(doc.size_bytes)}
                </span>
              </div>
              <Button
                variant="ghost"
                size="xs"
                disabled={deletingName !== null || uploading}
                onClick={() => void handleDeleteDoc(doc.filename)}
                className="text-[var(--rose)] hover:bg-[var(--rose-soft)]"
              >
                <Trash2 className="h-3 w-3" />
                {deletingName === doc.filename ? '删除中...' : '删除'}
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Current Master Status & Preview Toggle */}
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
            <span className="text-[var(--amber)]">尚未上传个人简历母版，建议立即批量上传 PDF 或 Word 简历。</span>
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
          {master?.demo_url && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--bg-surface-1)] px-3 py-1.5 text-[11.5px]">
              <Badge tone="signal">项目展示</Badge>
              <a
                href={master.demo_url}
                target="_blank"
                rel="noreferrer"
                className="truncate text-[var(--accent)] hover:underline"
              >
                {master.demo_url}
              </a>
            </div>
          )}
          {master?.certifications && master.certifications.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-[var(--bg-surface-1)] px-3 py-1.5 text-[11px]">
              <Badge tone="neutral">证书</Badge>
              <span className="text-[var(--text-secondary)]">{master.certifications.join(' · ')}</span>
            </div>
          )}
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
