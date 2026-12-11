import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  GitCompare,
  History,
  LayoutTemplate,
  Palette,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import { api, type ResumeDocumentData } from '../lib/api'
import { matchesShortcut, useShortcuts } from '../lib/shortcuts'
import { cn } from '../lib/utils'
import { Badge } from './ui/Badge'
import { Button } from './ui/Button'

interface ResumeTemplateItem {
  id: string
  name: string
  tagline: string
  best_for: string
  style_note: string
  accent_hex: string
}

interface ResumeWysiwygEditorProps {
  packageId: number
  initialTemplateId?: string
  templates: ResumeTemplateItem[]
  onSavedPdf: (templateId: string) => void
  onTemplateChange?: (templateId: string) => void
  onClose?: () => void
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

const SKIN_SWATCHES = [
  { name: '曜石黑', hex: '#1B2430' },
  { name: '海军蓝', hex: '#1A365D' },
  { name: '钴蓝', hex: '#1D4ED8' },
  { name: '松石青', hex: '#0F766E' },
  { name: '暖琥珀', hex: '#92400E' },
  { name: '酒红', hex: '#7F1D1D' },
]

const FONT_OPTIONS = [
  { id: 'sans', label: '无衬线现代（Inter / 思源黑）', css: '"Inter", "PingFang SC", "Microsoft YaHei", sans-serif' },
  { id: 'yahei', label: '清爽商务（微软雅黑）', css: '"Microsoft YaHei", "PingFang SC", sans-serif' },
  { id: 'serif', label: '学术衬线（宋体 / Georgia）', css: '"Songti SC", "STSong", "SimSun", Georgia, serif' },
]

function resolveFontCss(id: string): string {
  return FONT_OPTIONS.find((f) => f.id === id)?.css ?? FONT_OPTIONS[0].css
}

function EditableText({
  value,
  onChange,
  className,
  style,
  placeholder = '点击编辑...',
  multiline = false,
}: {
  value: string
  onChange: (next: string) => void
  className?: string
  style?: React.CSSProperties
  placeholder?: string
  multiline?: boolean
}) {
  return (
    <span
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      data-placeholder={placeholder}
      onBlur={(e) => {
        const next = (e.currentTarget.innerText || '').replace(/\r/g, '')
        const cleaned = multiline ? next.trim() : next.replace(/\n+/g, ' ').trim()
        if (cleaned !== value) onChange(cleaned)
      }}
      onKeyDown={(e) => {
        if (!multiline && e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      style={style}
      className={cn(
        multiline
          ? 'inline rounded outline-none transition-colors hover:bg-blue-500/10 focus:bg-blue-500/12 focus:ring-1 focus:ring-blue-500/40'
          : 'inline-block min-w-[24px] rounded px-0.5 outline-none transition-colors hover:bg-blue-500/10 focus:bg-blue-500/12 focus:ring-1 focus:ring-blue-500/40',
        !value && 'opacity-50',
        className,
      )}
    >
      {value}
    </span>
  )
}

function buildPrintableHtml(canvasEl: HTMLElement, fontCss: string): string {
  const clone = canvasEl.cloneNode(true) as HTMLElement
  // Strip preview scale transform so printed A4 PDF is 100% full-bleed edge-to-edge
  clone.style.transform = 'none'
  clone.style.width = '210mm'
  clone.style.minHeight = '294mm'
  // Strip interactive-only editor chrome and diff highlights before printing to A4 PDF
  clone.querySelectorAll('[data-editor-only="true"]').forEach((el) => el.remove())
  clone.querySelectorAll('[data-diff-styled="true"]').forEach((el) => {
    const h = el as HTMLElement
    h.style.backgroundColor = ''
    h.style.borderLeft = ''
    h.style.paddingLeft = ''
    h.style.paddingTop = ''
    h.style.paddingBottom = ''
    h.style.borderRadius = ''
  })
  clone.querySelectorAll('[contenteditable]').forEach((el) => {
    el.removeAttribute('contenteditable')
    el.removeAttribute('role')
  })
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  html, body { margin: 0; padding: 0; width: 210mm; background: #FFFFFF; font-family: ${fontCss}; color: #1E293B; }
  .resume-page { width: 210mm; min-height: 297mm; margin: 0; background: #FFFFFF; overflow: hidden; }
  ul { margin: 0; padding-left: 15px; }
  li { margin-bottom: 3px; }
  p { margin: 0; }
</style>
</head>
<body>${clone.outerHTML}</body>
</html>`
}

export function ResumeWysiwygEditor({
  packageId,
  initialTemplateId,
  templates,
  onSavedPdf,
  onTemplateChange,
  onClose,
  onToast,
}: ResumeWysiwygEditorProps) {
  const [doc, setDoc] = useState<ResumeDocumentData | null>(null)
  const [ats, setAts] = useState<{
    coverage_pct: number
    hit_keywords: string[]
    missing_keywords: string[]
    gap_guidance: string
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [polishingId, setPolishingId] = useState<string | null>(null)
  const [openTool, setOpenTool] = useState<'template' | 'spacing' | 'font' | 'skin' | 'ats' | 'history' | null>(null)
  const [diffHighlight, setDiffHighlight] = useState(false)
  const [historyMeta, setHistoryMeta] = useState({ canUndo: false, canRedo: false, steps: 0 })
  const { shortcuts } = useShortcuts()
  const [canvasScale, setCanvasScale] = useState(0.76)
  const [measuredHeight, setMeasuredHeight] = useState(0)

  const stageRef = useRef<HTMLDivElement | null>(null)
  const pageRef = useRef<HTMLDivElement | null>(null)
  const initialDocRef = useRef<ResumeDocumentData | null>(null)
  const pastRef = useRef<ResumeDocumentData[]>([])
  const futureRef = useRef<ResumeDocumentData[]>([])

  const syncHistoryMeta = useCallback(() => {
    setHistoryMeta({
      canUndo: pastRef.current.length > 0,
      canRedo: futureRef.current.length > 0,
      steps: pastRef.current.length,
    })
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    setOpenTool(null)
    pastRef.current = []
    futureRef.current = []
    syncHistoryMeta()
    void api
      .fetchPackageResumeDoc(packageId, initialTemplateId)
      .then((res) => {
        if (!active) return
        setDoc(res.doc)
        initialDocRef.current = structuredClone(res.doc)
        setAts(res.ats_report ?? null)
      })
      .catch((err) => {
        if (active) onToast(err instanceof Error ? err.message : '加载简历文档失败', 'error')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [packageId, initialTemplateId, onToast, syncHistoryMeta])

  // Auto-scale 794px A4 sheet cleanly inside available container width
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const updateScale = () => {
      const availW = Math.max(360, stage.clientWidth - 40)
      const scale = Math.min(1, availW / 794)
      setCanvasScale(Number(scale.toFixed(3)))
    }
    updateScale()
    const ro = new ResizeObserver(updateScale)
    ro.observe(stage)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!pageRef.current) return
    setMeasuredHeight(Math.round(pageRef.current.scrollHeight))
  }, [doc])

  const patchDoc = useCallback(
    (updater: (prev: ResumeDocumentData) => ResumeDocumentData) => {
      setDoc((prev) => {
        if (!prev) return prev
        const next = updater(prev)
        if (next === prev) return prev
        pastRef.current = [...pastRef.current.slice(-39), structuredClone(prev)]
        futureRef.current = []
        syncHistoryMeta()
        return next
      })
    },
    [syncHistoryMeta],
  )

  const handleUndo = useCallback(() => {
    setDoc((prev) => {
      if (!prev || pastRef.current.length === 0) return prev
      const previous = pastRef.current[pastRef.current.length - 1]
      pastRef.current = pastRef.current.slice(0, -1)
      futureRef.current = [structuredClone(prev), ...futureRef.current.slice(0, 39)]
      syncHistoryMeta()
      return previous
    })
  }, [syncHistoryMeta])

  const handleRedo = useCallback(() => {
    setDoc((prev) => {
      if (!prev || futureRef.current.length === 0) return prev
      const next = futureRef.current[0]
      futureRef.current = futureRef.current.slice(1)
      pastRef.current = [...pastRef.current.slice(-39), structuredClone(prev)]
      syncHistoryMeta()
      return next
    })
  }, [syncHistoryMeta])

  const handleRollbackInitial = useCallback(() => {
    if (!initialDocRef.current) return
    patchDoc(() => structuredClone(initialDocRef.current!))
    onToast('已回滚至本岗位初始定制版本（可 Ctrl+Z 撤销）', 'ok')
  }, [onToast, patchDoc])

  const handleResetToMasterBullets = useCallback(() => {
    patchDoc((prev) => ({
      ...prev,
      internships: prev.internships.map((exp) => ({
        ...exp,
        bullets: exp.bullets.map((b) => (b.original?.trim() ? { ...b, text: b.original } : b)),
      })),
      projects: prev.projects.map((exp) => ({
        ...exp,
        bullets: exp.bullets.map((b) => (b.original?.trim() ? { ...b, text: b.original } : b)),
      })),
    }))
    onToast('已将全部经历条目还原为基础母版原文（可 Ctrl+Z 撤销）', 'info')
  }, [onToast, patchDoc])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (matchesShortcut(e, shortcuts.resume_undo)) {
        if (pastRef.current.length > 0) {
          e.preventDefault()
          handleUndo()
        }
      } else if (matchesShortcut(e, shortcuts.resume_redo) || ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')) {
        if (futureRef.current.length > 0) {
          e.preventDefault()
          handleRedo()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleRedo, handleUndo, shortcuts])

  const masterDiffItems = useMemo(() => {
    if (!doc) return []
    const rows: {
      section: 'internships' | 'projects'
      expId: string
      org: string
      bulletId: string
      original: string
      current: string
    }[] = []
    ;(['internships', 'projects'] as const).forEach((sec) => {
      doc[sec].forEach((exp) => {
        exp.bullets.forEach((b) => {
          if (b.original && b.original.trim() && b.original.trim() !== b.text.trim()) {
            rows.push({
              section: sec,
              expId: exp.id,
              org: exp.org,
              bulletId: b.id,
              original: b.original,
              current: b.text,
            })
          }
        })
      })
    })
    return rows
  }, [doc])

  const handleSaveAndExport = async () => {
    if (!doc || !pageRef.current) return
    setSaving(true)
    try {
      const fontCss = resolveFontCss(doc.style.fontFamily)
      const renderedHtml = buildPrintableHtml(pageRef.current, fontCss)
      const res = await api.savePackageResumeDoc(packageId, { doc, rendered_html: renderedHtml })
      onSavedPdf(doc.style.templateId)
      const pages = res.pdf_meta?.page_count ?? 1
      onToast(
        pages === 1
          ? '已保存所见即所得修改并生成单页 A4 PDF'
          : `已保存并生成 PDF（当前 ${pages} 页，可在「间距设置」微调回单页）`,
        pages === 1 ? 'ok' : 'info',
      )
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存并生成 PDF 失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handlePolishBullet = async (
    section: 'internships' | 'projects',
    expId: string,
    bullet: { id: string; original: string; text: string },
  ) => {
    setPolishingId(bullet.id)
    try {
      const res = await api.polishPackageBullet(packageId, {
        original: bullet.original || bullet.text,
        rewritten: bullet.text,
      })
      patchDoc((prev) => ({
        ...prev,
        [section]: prev[section].map((exp) =>
          exp.id === expId
            ? {
                ...exp,
                bullets: exp.bullets.map((b) => (b.id === bullet.id ? { ...b, text: res.rewritten } : b)),
              }
            : exp,
        ),
      }))
      onToast(res.factcheck_passed ? `AI 润色完成：${res.reason}` : `事实核验拦截：${res.reason}`, res.factcheck_passed ? 'ok' : 'info')
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'AI 润色失败', 'error')
    } finally {
      setPolishingId(null)
    }
  }

  const moveModule = (idx: number, dir: -1 | 1) => {
    patchDoc((prev) => {
      const arr = [...prev.modules]
      const target = idx + dir
      if (target < 0 || target >= arr.length) return prev
      const [item] = arr.splice(idx, 1)
      arr.splice(target, 0, item)
      return { ...prev, modules: arr }
    })
  }

  const addCustomModule = () => {
    const id = `custom_${Date.now()}`
    patchDoc((prev) => ({
      ...prev,
      customSections: [
        ...prev.customSections,
        { id, title: '校园与荣誉经历', content: '点击此处直接编辑您的校园任职、竞赛获奖或附加说明。' },
      ],
      modules: [...prev.modules, { id, label: '校园与荣誉经历', visible: true }],
    }))
  }

  if (loading || !doc) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-muted)]">
        正在加载所见即所得 A4 简历工作台...
      </div>
    )
  }

  const tpl = doc.style.templateId || 'obsidian_column'
  const accent = doc.style.accentColor || '#1B2430'
  const fontCss = resolveFontCss(doc.style.fontFamily)
  const fs = doc.style.fontSize || 11
  const lh = doc.style.lineHeight || 1.48
  const gap = doc.style.sectionGap || 14
  const pad = doc.style.pagePadding || 28
  const visibleModules = doc.modules.filter((m) => m.visible)

  const SECTION_SUBTITLES: Record<string, string> = {
    education: 'EDUCATION BACKGROUND',
    internships: 'INTERNSHIP EXPERIENCE',
    projects: 'PROJECT & PRACTICAL TRAINING',
    skills: 'SKILLS & COMPETENCIES',
    certifications: 'CERTIFICATIONS',
    summary: 'PROFILE SUMMARY',
  }

  // Shared section renderer adapted cleanly to each structural template
  const renderSection = (mod: { id: string; label: string }, seqIndex: number) => {
    const numTag = String(seqIndex + 1).padStart(2, '0')
    const subEn = SECTION_SUBTITLES[mod.id] || ''
    const sectionHeader =
      tpl === 'obsidian_column' ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            marginBottom: '8px',
            borderBottom: '1px solid #E2E8F0',
            paddingBottom: '4px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span
              style={{
                backgroundColor: '#F1F5F9',
                color: accent,
                fontSize: `${Math.max(9.5, fs - 1)}px`,
                fontWeight: 700,
                padding: '2px 6px',
                borderRadius: '4px',
                fontFamily: 'monospace',
              }}
            >
              {numTag}
            </span>
            <span style={{ fontSize: `${fs + 2.5}px`, fontWeight: 700, color: '#0F172A', letterSpacing: '0.02em' }}>
              {mod.label}
            </span>
          </div>
          {subEn && <span style={{ fontSize: '9px', color: '#94A3B8', letterSpacing: '0.06em' }}>{subEn}</span>}
        </div>
      ) : tpl === 'editorial_academic' ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            borderBottom: `1.5px solid ${accent}`,
            paddingBottom: '3px',
            marginBottom: '7px',
            fontSize: `${fs + 2}px`,
            fontWeight: 700,
            color: '#111827',
            letterSpacing: '0.08em',
          }}
        >
          <span>{mod.label}</span>
          {subEn && <span style={{ fontSize: '9px', fontWeight: 500, color: '#6B7280' }}>{subEn}</span>}
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '7px',
            borderBottom: `1.5px solid ${accent}28`,
            paddingBottom: '4px',
            marginBottom: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
            <span
              style={{
                width: '4px',
                height: `${fs + 3}px`,
                borderRadius: '2px',
                backgroundColor: accent,
                display: 'inline-block',
              }}
            />
            <span style={{ fontSize: `${fs + 2.5}px`, fontWeight: 700, color: accent }}>{mod.label}</span>
          </div>
          {subEn && <span style={{ fontSize: '9px', color: '#94A3B8', letterSpacing: '0.06em' }}>{subEn}</span>}
        </div>
      )

    if (mod.id === 'education') {
      return (
        <section key={mod.id} style={{ marginBottom: `${gap}px` }}>
          {sectionHeader}
          {doc.education.map((edu) => (
            <div key={edu.id} style={{ marginBottom: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' }}>
                <div style={{ fontWeight: 700, color: '#0F172A', fontSize: `${fs + 1}px` }}>
                  <EditableText
                    value={edu.school}
                    onChange={(v) =>
                      patchDoc((p) => ({
                        ...p,
                        education: p.education.map((x) => (x.id === edu.id ? { ...x, school: v } : x)),
                      }))
                    }
                  />
                  {edu.college && (
                    <span style={{ fontWeight: 500, color: '#475569', marginLeft: '4px', fontSize: `${fs}px` }}>
                      (
                      <EditableText
                        value={edu.college}
                        onChange={(v) =>
                          patchDoc((p) => ({
                            ...p,
                            education: p.education.map((x) => (x.id === edu.id ? { ...x, college: v } : x)),
                          }))
                        }
                      />
                      )
                    </span>
                  )}
                </div>
                <span style={{ color: '#64748B', fontSize: `${fs - 0.5}px`, flexShrink: 0 }}>
                  <EditableText
                    value={edu.period}
                    onChange={(v) =>
                      patchDoc((p) => ({
                        ...p,
                        education: p.education.map((x) => (x.id === edu.id ? { ...x, period: v } : x)),
                      }))
                    }
                  />
                </span>
              </div>
              <div style={{ color: '#334155', marginTop: '2px', fontSize: `${fs}px` }}>
                <EditableText
                  value={edu.major}
                  onChange={(v) =>
                    patchDoc((p) => ({
                      ...p,
                      education: p.education.map((x) => (x.id === edu.id ? { ...x, major: v } : x)),
                    }))
                  }
                />{' '}
                ·{' '}
                <EditableText
                  value={edu.degree}
                  onChange={(v) =>
                    patchDoc((p) => ({
                      ...p,
                      education: p.education.map((x) => (x.id === edu.id ? { ...x, degree: v } : x)),
                    }))
                  }
                />
              </div>
              {edu.courses && (
                <div style={{ color: '#475569', marginTop: '3px', fontSize: `${fs - 0.4}px` }}>
                  <strong>主修课程：</strong>
                  <EditableText
                    multiline
                    value={edu.courses}
                    onChange={(v) =>
                      patchDoc((p) => ({
                        ...p,
                        education: p.education.map((x) => (x.id === edu.id ? { ...x, courses: v } : x)),
                      }))
                    }
                  />
                </div>
              )}
            </div>
          ))}
        </section>
      )
    }

    if (mod.id === 'internships' || mod.id === 'projects') {
      const secKey = mod.id as 'internships' | 'projects'
      const list = doc[secKey]
      return (
        <section key={mod.id} style={{ marginBottom: `${gap}px` }}>
          <div style={{ position: 'relative' }}>
            {sectionHeader}
            <button
              type="button"
              data-editor-only="true"
              onClick={() =>
                patchDoc((p) => ({
                  ...p,
                  [secKey]: [
                    ...p[secKey],
                    {
                      id: `${secKey}_${Date.now()}`,
                      org: '点击输入机构/项目名称',
                      role: '岗位/角色',
                      period: '2025.07 - 2025.10',
                      bullets: [{ id: `b_${Date.now()}`, original: '', text: '点击编辑量化成果与核心工作内容。' }],
                    },
                  ],
                }))
              }
              className="absolute right-0 top-0 inline-flex cursor-pointer items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-blue-50 hover:text-blue-600"
            >
              <Plus className="h-2.5 w-2.5" />
              新增经历
            </button>
          </div>
          {list.map((exp) => (
            <div
              key={exp.id}
              className="group/exp relative"
              style={{
                marginBottom: `${Math.max(8, gap - 4)}px`,
                borderLeft: tpl === 'banner_modern' ? `2px solid ${accent}40` : undefined,
                paddingLeft: tpl === 'banner_modern' ? '10px' : undefined,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' }}>
                <div>
                  <span style={{ fontWeight: 700, color: '#0F172A', fontSize: `${fs + 0.8}px` }}>
                    <EditableText
                      value={exp.org}
                      onChange={(v) =>
                        patchDoc((p) => ({
                          ...p,
                          [secKey]: p[secKey].map((x) => (x.id === exp.id ? { ...x, org: v } : x)),
                        }))
                      }
                    />
                  </span>
                  <span style={{ color: accent, fontWeight: 600, marginLeft: '8px', fontSize: `${fs}px` }}>
                    <EditableText
                      value={exp.role}
                      onChange={(v) =>
                        patchDoc((p) => ({
                          ...p,
                          [secKey]: p[secKey].map((x) => (x.id === exp.id ? { ...x, role: v } : x)),
                        }))
                      }
                    />
                  </span>
                </div>
                <span style={{ color: '#64748B', fontSize: `${fs - 0.5}px`, flexShrink: 0, position: 'relative' }}>
                  <EditableText
                    value={exp.period}
                    onChange={(v) =>
                      patchDoc((p) => ({
                        ...p,
                        [secKey]: p[secKey].map((x) => (x.id === exp.id ? { ...x, period: v } : x)),
                      }))
                    }
                  />
                  <button
                    type="button"
                    data-editor-only="true"
                    title="为此段经历新增一条要点"
                    onClick={() =>
                      patchDoc((p) => ({
                        ...p,
                        [secKey]: p[secKey].map((x) =>
                          x.id === exp.id
                            ? {
                                ...x,
                                bullets: [
                                  ...x.bullets,
                                  { id: `b_${Date.now()}`, original: '', text: '点击编辑新增经历要点。' },
                                ],
                              }
                            : x,
                        ),
                      }))
                    }
                    className="absolute right-0 -top-0.5 hidden cursor-pointer items-center gap-0.5 rounded bg-white/95 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 shadow-sm ring-1 ring-slate-200 hover:bg-blue-50 group-hover/exp:inline-flex"
                  >
                    <Plus className="h-2.5 w-2.5" />
                    添加要点
                  </button>
                </span>
              </div>

              <ul style={{ marginTop: '4px', paddingLeft: '16px', listStyleType: 'disc' }}>
                {exp.bullets.map((b) => {
                  const isModifiedFromMaster = Boolean(b.original?.trim() && b.original.trim() !== b.text.trim())
                  const showDiff = diffHighlight && isModifiedFromMaster
                  return (
                  <li
                    key={b.id}
                    data-diff-styled={showDiff ? 'true' : undefined}
                    className="group/b relative"
                    style={{
                      marginBottom: '3px',
                      color: '#334155',
                      ...(showDiff
                        ? {
                            backgroundColor: 'rgba(16, 185, 129, 0.09)',
                            borderLeft: '2.5px solid #059669',
                            paddingLeft: '6px',
                            paddingTop: '1px',
                            paddingBottom: '1px',
                            borderRadius: '4px',
                          }
                        : {}),
                    }}
                  >
                    {showDiff && (
                      <span
                        data-editor-only="true"
                        className="mr-1 inline-block rounded bg-emerald-600/15 px-1 py-0.2 text-[9px] font-semibold text-emerald-700"
                      >
                        已改写
                      </span>
                    )}
                    <EditableText
                      multiline
                      value={b.text}
                      onChange={(v) =>
                        patchDoc((p) => ({
                          ...p,
                          [secKey]: p[secKey].map((x) =>
                            x.id === exp.id
                              ? { ...x, bullets: x.bullets.map((item) => (item.id === b.id ? { ...item, text: v } : item)) }
                              : x,
                          ),
                        }))
                      }
                    />
                    <span
                      data-editor-only="true"
                      className="absolute right-0 top-0 hidden items-center gap-0.5 rounded bg-white/95 px-1 shadow-sm ring-1 ring-slate-200 group-hover/b:inline-flex"
                    >
                      <button
                        type="button"
                        title="AI 按当前 JD 润色此条"
                        disabled={polishingId !== null}
                        onClick={() => void handlePolishBullet(secKey, exp.id, b)}
                        className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1 py-0.5 text-[9.5px] font-medium text-blue-600 hover:bg-blue-50"
                      >
                        <Sparkles className={cn('h-2.5 w-2.5', polishingId === b.id && 'animate-spin')} />
                        润色
                      </button>
                      <button
                        type="button"
                        title="删除此条"
                        onClick={() =>
                          patchDoc((p) => ({
                            ...p,
                            [secKey]: p[secKey].map((x) =>
                              x.id === exp.id ? { ...x, bullets: x.bullets.filter((item) => item.id !== b.id) } : x,
                            ),
                          }))
                        }
                        className="cursor-pointer rounded p-0.5 text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </section>
      )
    }

    if (mod.id === 'skills') {
      return (
        <section key={mod.id} style={{ marginBottom: `${gap}px` }}>
          <div style={{ position: 'relative' }}>
            {sectionHeader}
            <button
              type="button"
              data-editor-only="true"
              onClick={() =>
                patchDoc((p) => ({
                  ...p,
                  skills: [...p.skills, { id: `sk_${Date.now()}`, category: '专业工具', name: '新增技能项', level: '熟练' }],
                }))
              }
              className="absolute right-0 top-0 inline-flex cursor-pointer items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-blue-50 hover:text-blue-600"
            >
              <Plus className="h-2.5 w-2.5" />
              新增技能
            </button>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: tpl === 'banner_modern' ? '1fr 1fr' : '1fr',
              gap: '4px 12px',
            }}
          >
            {doc.skills.map((sk) => (
              <div key={sk.id} className="group/sk relative" style={{ color: '#334155', lineHeight: lh }}>
                <strong style={{ color: '#0F172A' }}>
                  <EditableText
                    value={sk.category}
                    onChange={(v) =>
                      patchDoc((p) => ({
                        ...p,
                        skills: p.skills.map((x) => (x.id === sk.id ? { ...x, category: v } : x)),
                      }))
                    }
                  />
                  ：
                </strong>
                <EditableText
                  multiline
                  value={sk.name}
                  onChange={(v) =>
                    patchDoc((p) => ({
                      ...p,
                      skills: p.skills.map((x) => (x.id === sk.id ? { ...x, name: v } : x)),
                    }))
                  }
                />
                {sk.level && (
                  <span style={{ color: '#64748B', fontSize: `${fs - 0.8}px` }}>
                    (
                    <EditableText
                      value={sk.level}
                      onChange={(v) =>
                        patchDoc((p) => ({
                          ...p,
                          skills: p.skills.map((x) => (x.id === sk.id ? { ...x, level: v } : x)),
                        }))
                      }
                    />
                    )
                  </span>
                )}
                <button
                  type="button"
                  data-editor-only="true"
                  onClick={() => patchDoc((p) => ({ ...p, skills: p.skills.filter((x) => x.id !== sk.id) }))}
                  className="absolute right-0 top-0.5 hidden cursor-pointer text-slate-400 hover:text-rose-500 group-hover/sk:inline-flex"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )
    }

    if (mod.id === 'certifications') {
      return (
        <section key={mod.id} style={{ marginBottom: `${gap}px` }}>
          {sectionHeader}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {doc.certifications.map((cert, idx) => (
              <span
                key={`${cert}_${idx}`}
                style={{
                  backgroundColor: '#F1F5F9',
                  color: '#1E293B',
                  padding: '2px 8px',
                  borderRadius: '4px',
                  fontSize: `${fs - 0.5}px`,
                }}
              >
                <EditableText
                  value={cert}
                  onChange={(v) =>
                    patchDoc((p) => ({
                      ...p,
                      certifications: p.certifications.map((c, i) => (i === idx ? v : c)),
                    }))
                  }
                />
              </span>
            ))}
          </div>
        </section>
      )
    }

    if (mod.id === 'summary') {
      return (
        <section key={mod.id} style={{ marginBottom: `${gap}px` }}>
          {sectionHeader}
          <p style={{ color: '#334155' }}>
            <EditableText
              multiline
              value={doc.summary}
              onChange={(v) => patchDoc((p) => ({ ...p, summary: v }))}
            />
          </p>
        </section>
      )
    }

    const custom = doc.customSections.find((c) => c.id === mod.id)
    if (custom) {
      return (
        <section key={mod.id} style={{ marginBottom: `${gap}px` }}>
          {sectionHeader}
          <p style={{ color: '#334155', whiteSpace: 'pre-wrap' }}>
            <EditableText
              multiline
              value={custom.content}
              onChange={(v) =>
                patchDoc((p) => ({
                  ...p,
                  customSections: p.customSections.map((x) => (x.id === custom.id ? { ...x, content: v } : x)),
                }))
              }
            />
          </p>
        </section>
      )
    }
    return null
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--bg-surface-1)]">
      {/* Top 简历汪-Style Studio Toolbar */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['template', '更换模板', LayoutTemplate],
              ['spacing', '间距设置', SlidersHorizontal],
              ['font', '字体设置', Type],
              ['skin', '皮肤设置', Palette],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setOpenTool((prev) => (prev === key ? null : key))}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors',
                openTool === key
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--accent-border)]',
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}

          {ats && (
            <button
              type="button"
              onClick={() => setOpenTool((prev) => (prev === 'ats' ? null : 'ats'))}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-medium text-[var(--accent)]"
            >
              <Sparkles className="h-3 w-3" />
              ATS {ats.coverage_pct}%
            </button>
          )}

          <button
            type="button"
            onClick={() => setDiffHighlight((v) => !v)}
            title="高亮显示相对基础母版简历改写过的条目（导出 PDF 时自动隐藏）"
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors',
              diffHighlight
                ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--accent-border)]',
            )}
          >
            <GitCompare className="h-3.5 w-3.5" />
            母版差异{masterDiffItems.length > 0 ? ` (${masterDiffItems.length})` : ''}
          </button>

          <button
            type="button"
            onClick={() => setOpenTool((prev) => (prev === 'history' ? null : 'history'))}
            title="对比母版差异并一键回滚"
            className={cn(
              'inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors',
              openTool === 'history'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--accent-border)]',
            )}
          >
            <History className="h-3.5 w-3.5" />
            版本回滚
          </button>

          <div className="inline-flex items-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)]">
            <button
              type="button"
              title={`撤销 (${shortcuts.resume_undo})`}
              disabled={!historyMeta.canUndo}
              onClick={handleUndo}
              className="inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-surface-1)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <span className="h-3.5 w-px bg-[var(--border-subtle)]" />
            <button
              type="button"
              title={`重做 (${shortcuts.resume_redo})`}
              disabled={!historyMeta.canRedo}
              onClick={handleRedo}
              className="inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-surface-1)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              'hidden rounded-md px-2 py-0.5 font-mono text-[10.5px] sm:inline-block',
              measuredHeight <= 1126 ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
            )}
          >
            {measuredHeight <= 1126 ? `单页 ${measuredHeight}/1122px` : `超单页 ${measuredHeight}px`}
          </span>
          <Button variant="signal" size="xs" disabled={saving} onClick={() => void handleSaveAndExport()}>
            <Save className="h-3 w-3" />
            {saving ? '生成中...' : '保存并生成 PDF'}
          </Button>
          <a
            href={`/api/packages/${packageId}/pdf?download=1&t=${Date.now()}`}
            title="下载当前已保存的 A4 PDF"
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)]"
          >
            <Download className="h-3 w-3" />
          </a>
          {onClose && (
            <button
              type="button"
              title="退出编辑返回 PDF 灯箱"
              onClick={onClose}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Popover Panels */}
        {openTool && (
          <div className="absolute left-3 right-3 top-full z-30 mt-1.5 rounded-2xl border border-[var(--border-strong)] bg-white p-3.5 shadow-2xl dark:bg-slate-900">
            {openTool === 'history' && (
              <div className="space-y-3 text-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      历史版本对比与回滚（已记录 {historyMeta.steps} 步可撤销编辑）
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      共 {masterDiffItems.length} 条经历相对基础母版有定制改写；所有回滚均支持 Ctrl+Z 撤销。
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button variant="secondary" size="xs" onClick={handleRollbackInitial}>
                      <RotateCcw className="h-3 w-3" />
                      回滚至初始定制版
                    </Button>
                    <Button variant="ghost" size="xs" onClick={handleResetToMasterBullets}>
                      还原全部母版原文
                    </Button>
                  </div>
                </div>
                {masterDiffItems.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-4 text-center text-[11.5px] text-[var(--text-muted)]">
                    当前经历条目与基础母版完全一致，暂无差异改写。
                  </div>
                ) : (
                  <div className="max-h-[260px] space-y-2 overflow-y-auto pr-1">
                    {masterDiffItems.map((item) => (
                      <div
                        key={item.bulletId}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-2.5"
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[var(--text-primary)]">{item.org}</span>
                          <button
                            type="button"
                            onClick={() => {
                              patchDoc((prev) => ({
                                ...prev,
                                [item.section]: prev[item.section].map((exp) =>
                                  exp.id === item.expId
                                    ? {
                                        ...exp,
                                        bullets: exp.bullets.map((b) =>
                                          b.id === item.bulletId ? { ...b, text: item.original } : b,
                                        ),
                                      }
                                    : exp,
                                ),
                              }))
                              onToast('已恢复该条目为基础母版原文', 'info')
                            }}
                            className="cursor-pointer rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          >
                            恢复此条原文
                          </button>
                        </div>
                        <div className="rounded-lg bg-rose-500/8 px-2 py-1 text-[11px] text-rose-700 line-through dark:text-rose-300">
                          母版：{item.original}
                        </div>
                        <div className="mt-1 rounded-lg bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-800 dark:text-emerald-200">
                          当前：{item.current}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {openTool === 'template' && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {templates.map((item) => {
                  const active = tpl === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        patchDoc((p) => ({
                          ...p,
                          style: { ...p.style, templateId: item.id, accentColor: item.accent_hex },
                        }))
                        onTemplateChange?.(item.id)
                        setOpenTool(null)
                      }}
                      className={cn(
                        'flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-left transition-colors',
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface-1)] hover:border-[var(--border-strong)]',
                      )}
                    >
                      {/* Mini Structural Layout Wireframe */}
                      <div className="flex h-12 w-9 shrink-0 overflow-hidden rounded border border-slate-300 bg-white">
                        {item.id === 'obsidian_column' ? (
                          <>
                            <div className="h-full w-3" style={{ backgroundColor: item.accent_hex }} />
                            <div className="flex flex-1 flex-col gap-1 p-1">
                              <div className="h-1.5 w-4 rounded-sm bg-slate-300" />
                              <div className="h-1 w-full rounded-sm bg-slate-200" />
                              <div className="h-1 w-4/5 rounded-sm bg-slate-200" />
                            </div>
                          </>
                        ) : item.id === 'banner_modern' ? (
                          <div className="flex w-full flex-col">
                            <div className="h-3.5 w-full" style={{ backgroundColor: item.accent_hex }} />
                            <div className="flex flex-1 flex-col gap-1 p-1">
                              <div className="h-1 w-full rounded-sm bg-slate-200" />
                              <div className="h-1 w-3/4 rounded-sm bg-slate-200" />
                            </div>
                          </div>
                        ) : item.id === 'editorial_academic' ? (
                          <div className="flex w-full flex-col items-center gap-1 p-1.5">
                            <div className="h-1.5 w-5 rounded-sm bg-slate-700" />
                            <div className="h-[1px] w-full bg-slate-400" />
                            <div className="h-1 w-full rounded-sm bg-slate-200" />
                            <div className="h-1 w-full rounded-sm bg-slate-200" />
                          </div>
                        ) : (
                          <div className="flex w-full flex-col">
                            <div className="h-1 w-full" style={{ backgroundColor: item.accent_hex }} />
                            <div className="flex flex-1 flex-col gap-1 p-1">
                              <div className="h-1.5 w-5 rounded-sm bg-slate-700" />
                              <div className="h-1 w-full rounded-sm bg-slate-200" />
                              <div className="h-1 w-4/5 rounded-sm bg-slate-200" />
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[12px] font-bold text-[var(--text-primary)]">{item.name}</span>
                          {active && <Badge tone="signal">当前</Badge>}
                        </div>
                        <p className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                          <strong>适用：</strong>
                          {item.best_for}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}

            {openTool === 'spacing' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-[11.5px]">
                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>行距</span>
                    <span className="font-mono">{lh.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={1.25}
                    max={1.7}
                    step={0.03}
                    value={lh}
                    onChange={(e) => patchDoc((p) => ({ ...p, style: { ...p.style, lineHeight: Number(e.target.value) } }))}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>
                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>模块间距</span>
                    <span className="font-mono">{gap}px</span>
                  </div>
                  <input
                    type="range"
                    min={6}
                    max={24}
                    step={1}
                    value={gap}
                    onChange={(e) => patchDoc((p) => ({ ...p, style: { ...p.style, sectionGap: Number(e.target.value) } }))}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>
                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>页边距</span>
                    <span className="font-mono">{pad}px</span>
                  </div>
                  <input
                    type="range"
                    min={16}
                    max={42}
                    step={2}
                    value={pad}
                    onChange={(e) => patchDoc((p) => ({ ...p, style: { ...p.style, pagePadding: Number(e.target.value) } }))}
                    className="w-full accent-[var(--accent)]"
                  />
                </label>
              </div>
            )}

            {openTool === 'font' && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-[11.5px]">
                <div className="flex flex-wrap gap-1.5">
                  {FONT_OPTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => patchDoc((p) => ({ ...p, style: { ...p.style, fontFamily: f.id } }))}
                      className={cn(
                        'cursor-pointer rounded-lg border px-2.5 py-1',
                        doc.style.fontFamily === f.id
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface-1)]',
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2">
                  <span>字号 {fs}px</span>
                  <input
                    type="range"
                    min={9.5}
                    max={13}
                    step={0.5}
                    value={fs}
                    onChange={(e) => patchDoc((p) => ({ ...p, style: { ...p.style, fontSize: Number(e.target.value) } }))}
                    className="w-28 accent-[var(--accent)]"
                  />
                </label>
              </div>
            )}

            {openTool === 'skin' && (
              <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                {SKIN_SWATCHES.map((sw) => (
                  <button
                    key={sw.hex}
                    type="button"
                    onClick={() => patchDoc((p) => ({ ...p, style: { ...p.style, accentColor: sw.hex } }))}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1',
                      accent.toLowerCase() === sw.hex.toLowerCase()
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-1)]',
                    )}
                  >
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: sw.hex }} />
                    {sw.name}
                  </button>
                ))}
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-2.5 py-1">
                  <input
                    type="color"
                    value={accent}
                    onChange={(e) => patchDoc((p) => ({ ...p, style: { ...p.style, accentColor: e.target.value } }))}
                    className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span>自定义色</span>
                </label>
              </div>
            )}

            {openTool === 'ats' && ats && (
              <div className="space-y-1.5 text-[11.5px]">
                <div className="font-semibold text-[var(--text-primary)]">
                  内置通用简历强化技能引擎 · ATS 关键词命中率 {ats.coverage_pct}%
                </div>
                <p className="text-[var(--text-secondary)]">{ats.gap_guidance}</p>
                {ats.hit_keywords.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {ats.hit_keywords.map((kw) => (
                      <span key={kw} className="rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-300">
                        ✓ {kw}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live Full-A4 WYSIWYG Canvas Stage */}
      <div
        ref={stageRef}
        onClick={() => openTool && setOpenTool(null)}
        className="flex-1 overflow-y-auto overflow-x-hidden bg-slate-200/70 p-4 dark:bg-slate-950/60"
      >
        <div
          className="mx-auto origin-top shadow-2xl"
          style={{
            width: `${Math.round(794 * canvasScale)}px`,
            height: `${Math.round(Math.max(1122, measuredHeight || 1122) * canvasScale)}px`,
          }}
        >
          <div
            ref={pageRef}
            className="resume-page origin-top-left bg-white text-slate-800"
            style={{
              width: '794px',
              minHeight: '1122px',
              transform: `scale(${canvasScale})`,
              fontFamily: fontCss,
              fontSize: `${fs}px`,
              lineHeight: lh,
            }}
          >
            {/* LAYOUT 1: OBSIDIAN COLUMN (Two-Column Left Dark Sidebar, 简历汪同款!) */}
            {tpl === 'obsidian_column' ? (
              <div style={{ display: 'grid', gridTemplateColumns: '232px 1fr', minHeight: '1122px' }}>
                <aside
                  style={{
                    backgroundColor: accent,
                    color: '#F8FAFC',
                    padding: `${pad + 6}px 22px`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '16px',
                  }}
                >
                  <div style={{ fontSize: '9.5px', letterSpacing: '0.24em', color: '#94A3B8', textTransform: 'uppercase' }}>
                    CURRICULUM VITAE
                  </div>
                  {doc.basic.photoDataUrl && (
                    <div style={{ display: 'flex', justifyContent: 'center' }}>
                      <img
                        src={doc.basic.photoDataUrl}
                        alt="avatar"
                        style={{
                          width: '126px',
                          height: '166px',
                          objectFit: 'cover',
                          borderRadius: '4px',
                          border: '2px solid rgba(255,255,255,0.2)',
                        }}
                      />
                    </div>
                  )}
                  <div>
                    <div style={{ fontSize: '25px', fontWeight: 800, color: '#FFFFFF', letterSpacing: '0.04em' }}>
                      <EditableText
                        value={doc.basic.name}
                        onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, name: v } }))}
                      />
                    </div>
                    <div style={{ marginTop: '4px', fontSize: `${fs + 1}px`, color: '#CBD5E1', fontWeight: 500 }}>
                      <EditableText
                        value={doc.basic.targetRole}
                        onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, targetRole: v } }))}
                      />
                    </div>
                  </div>

                  <div style={{ height: '1px', backgroundColor: 'rgba(255,255,255,0.14)' }} />

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: `${fs - 0.5}px` }}>
                    <div>
                      <div style={{ fontSize: '9px', letterSpacing: '0.16em', color: '#94A3B8' }}>LOCATION</div>
                      <div style={{ marginTop: '2px', color: '#F1F5F9' }}>
                        <EditableText
                          value={doc.basic.location}
                          onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, location: v } }))}
                        />
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: '9px', letterSpacing: '0.16em', color: '#94A3B8' }}>PHONE</div>
                      <div style={{ marginTop: '2px', color: '#F1F5F9' }}>
                        <EditableText
                          value={doc.basic.phone}
                          placeholder="点击填写电话"
                          onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, phone: v } }))}
                        />
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: '9px', letterSpacing: '0.16em', color: '#94A3B8' }}>EMAIL</div>
                      <div style={{ marginTop: '2px', color: '#F1F5F9', wordBreak: 'break-all' }}>
                        <EditableText
                          value={doc.basic.email}
                          placeholder="点击填写邮箱"
                          onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, email: v } }))}
                        />
                      </div>
                    </div>
                    {doc.basic.demoUrl ? (
                      <div>
                        <div style={{ fontSize: '9px', letterSpacing: '0.16em', color: '#94A3B8' }}>DEMO · 项目演示</div>
                        <div style={{ marginTop: '2px', color: '#93C5FD', wordBreak: 'break-all', fontSize: `${Math.max(9, fs - 1.2)}px` }}>
                          <EditableText
                            value={doc.basic.demoUrl}
                            placeholder="点击填写项目演示链接"
                            onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, demoUrl: v } }))}
                          />
                        </div>
                      </div>
                    ) : null}
                    <div>
                      <div style={{ fontSize: '9px', letterSpacing: '0.16em', color: '#94A3B8' }}>STATUS</div>
                      <div style={{ marginTop: '2px', color: '#F1F5F9' }}>
                        <EditableText
                          value={doc.basic.status}
                          onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, status: v } }))}
                        />
                      </div>
                    </div>
                  </div>
                  {doc.certifications.length > 0 && (
                    <>
                      <div style={{ height: '1px', backgroundColor: 'rgba(255,255,255,0.14)' }} />
                      <div>
                        <div style={{ fontSize: '9px', letterSpacing: '0.16em', color: '#94A3B8', marginBottom: '6px' }}>
                          CERTIFICATES · 资质证书
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: `${Math.max(9, fs - 1)}px`, color: '#E2E8F0' }}>
                          {doc.certifications.map((cert, idx) => (
                            <div key={`obs_cert_${idx}`} style={{ lineHeight: 1.38 }}>
                              ▪{' '}
                              <EditableText
                                value={cert}
                                onChange={(v) =>
                                  patchDoc((p) => ({
                                    ...p,
                                    certifications: p.certifications.map((c, i) => (i === idx ? v : c)),
                                  }))
                                }
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </aside>

                <main style={{ padding: `${pad}px ${pad + 4}px`, backgroundColor: '#FFFFFF' }}>
                  {visibleModules
                    .filter((m) => m.id !== 'certifications')
                    .map((mod, idx) => renderSection(mod, idx))}
                </main>
              </div>
            ) : tpl === 'banner_modern' ? (
              /* LAYOUT 3: FULL-BLEED TOP BANNER + TIMELINE */
              <div>
                <header
                  style={{
                    background: `linear-gradient(135deg, #0F172A 0%, ${accent} 100%)`,
                    color: '#FFFFFF',
                    padding: `${Math.max(20, pad - 4)}px ${pad + 8}px`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '16px',
                  }}
                >
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px' }}>
                      <span style={{ fontSize: '26px', fontWeight: 800 }}>
                        <EditableText
                          value={doc.basic.name}
                          onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, name: v } }))}
                        />
                      </span>
                      <span
                        style={{
                          backgroundColor: 'rgba(255,255,255,0.16)',
                          padding: '2px 10px',
                          borderRadius: '99px',
                          fontSize: `${fs}px`,
                        }}
                      >
                        <EditableText
                          value={doc.basic.targetRole}
                          onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, targetRole: v } }))}
                        />
                      </span>
                    </div>
                    <div style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '14px', fontSize: `${fs - 0.5}px`, color: '#E2E8F0' }}>
                      <span>📍 <EditableText value={doc.basic.location} onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, location: v } }))} /></span>
                      <span>📞 <EditableText value={doc.basic.phone} placeholder="电话" onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, phone: v } }))} /></span>
                      <span>✉ <EditableText value={doc.basic.email} placeholder="邮箱" onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, email: v } }))} /></span>
                      <span>🎓 <EditableText value={doc.basic.status} onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, status: v } }))} /></span>
                    </div>
                    {doc.basic.demoUrl && (
                      <div style={{ marginTop: '4px', fontSize: `${fs - 0.8}px`, color: '#93C5FD', wordBreak: 'break-all' }}>
                        🔗 项目演示：
                        <EditableText
                          value={doc.basic.demoUrl}
                          onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, demoUrl: v } }))}
                        />
                      </div>
                    )}
                  </div>
                  {doc.basic.photoDataUrl && (
                    <img
                      src={doc.basic.photoDataUrl}
                      alt="avatar"
                      style={{ width: '74px', height: '98px', objectFit: 'cover', borderRadius: '8px', border: '2px solid rgba(255,255,255,0.35)' }}
                    />
                  )}
                </header>
                <main style={{ padding: `${pad}px ${pad + 8}px` }}>
                  {visibleModules.map((mod, idx) => renderSection(mod, idx))}
                </main>
              </div>
            ) : tpl === 'editorial_academic' ? (
              /* LAYOUT 4: SERIF EDITORIAL WITH FORMAL HEADER + ID PHOTO */
              <div style={{ padding: `${pad + 4}px ${pad + 12}px` }}>
                <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', borderBottom: `2px solid ${accent}`, paddingBottom: '10px', marginBottom: `${gap}px` }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '25px', fontWeight: 700, color: '#111827', letterSpacing: '0.08em' }}>
                      <EditableText
                        value={doc.basic.name}
                        onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, name: v } }))}
                      />
                    </div>
                    <div style={{ marginTop: '3px', fontSize: `${fs + 0.5}px`, color: '#374151', fontWeight: 600 }}>
                      <EditableText
                        value={doc.basic.targetRole}
                        onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, targetRole: v } }))}
                      />
                    </div>
                    <div style={{ marginTop: '5px', display: 'flex', flexWrap: 'wrap', gap: '8px', color: '#4B5563', fontSize: `${fs - 0.5}px` }}>
                      <EditableText value={doc.basic.location} onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, location: v } }))} />
                      <span>|</span>
                      <EditableText value={doc.basic.phone} placeholder="电话" onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, phone: v } }))} />
                      <span>|</span>
                      <EditableText value={doc.basic.email} placeholder="邮箱" onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, email: v } }))} />
                      <span>|</span>
                      <EditableText value={doc.basic.status} onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, status: v } }))} />
                    </div>
                    {doc.basic.demoUrl && (
                      <div style={{ marginTop: '4px', color: '#1D4ED8', fontSize: `${fs - 0.8}px`, wordBreak: 'break-all' }}>
                        项目演示：
                        <EditableText
                          value={doc.basic.demoUrl}
                          onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, demoUrl: v } }))}
                        />
                      </div>
                    )}
                  </div>
                  {doc.basic.photoDataUrl && (
                    <img
                      src={doc.basic.photoDataUrl}
                      alt="avatar"
                      style={{ width: '72px', height: '96px', objectFit: 'cover', borderRadius: '2px', border: '1px solid #CBD5E1' }}
                    />
                  )}
                </header>
                {visibleModules.map((mod, idx) => renderSection(mod, idx))}
              </div>
            ) : (
              /* LAYOUT 2: EXECUTIVE CLASSIC (Single-Column + Top Accent Stripe) */
              <div>
                <div style={{ height: '12px', backgroundColor: accent }} />
                <div style={{ padding: `${pad}px ${pad + 10}px` }}>
                  <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px', marginBottom: `${gap}px`, borderBottom: '1px solid #E2E8F0', paddingBottom: '12px' }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
                        <span style={{ fontSize: '26px', fontWeight: 800, color: accent }}>
                          <EditableText
                            value={doc.basic.name}
                            onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, name: v } }))}
                          />
                        </span>
                        <span style={{ backgroundColor: `${accent}14`, color: accent, border: `1px solid ${accent}28`, padding: '2px 10px', borderRadius: '6px', fontSize: `${fs}px`, fontWeight: 600 }}>
                          求职意向：
                          <EditableText
                            value={doc.basic.targetRole}
                            onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, targetRole: v } }))}
                          />
                          {doc.basic.companyTarget ? `（${doc.basic.companyTarget}）` : ''}
                        </span>
                      </div>
                      {doc.basic.tagPills && doc.basic.tagPills.length > 0 && (
                        <div style={{ marginTop: '7px', display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                          {doc.basic.tagPills.map((pill, i) => (
                            <span
                              key={`${pill}_${i}`}
                              style={{
                                backgroundColor: `${accent}0E`,
                                color: accent,
                                border: `1px solid ${accent}24`,
                                borderRadius: '4px',
                                padding: '1px 7px',
                                fontSize: `${fs - 1.2}px`,
                                fontWeight: 500,
                              }}
                            >
                              {pill}
                            </span>
                          ))}
                        </div>
                      )}
                      <div style={{ marginTop: '7px', display: 'flex', flexWrap: 'wrap', gap: '6px 14px', color: '#475569', fontSize: `${fs - 0.5}px` }}>
                        <span>📞 <EditableText value={doc.basic.phone} placeholder="电话" onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, phone: v } }))} /></span>
                        <span>✉ <EditableText value={doc.basic.email} placeholder="邮箱" onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, email: v } }))} /></span>
                        {doc.basic.politicalStatus && <span>🛡 政治面貌：{doc.basic.politicalStatus}</span>}
                        <span>🎓 <EditableText value={doc.basic.status} onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, status: v } }))} /></span>
                        {doc.basic.demoUrl && (
                          <span style={{ color: accent, wordBreak: 'break-all' }}>
                            🔗 项目演示：
                            <EditableText
                              value={doc.basic.demoUrl}
                              onChange={(v) => patchDoc((p) => ({ ...p, basic: { ...p.basic, demoUrl: v } }))}
                            />
                          </span>
                        )}
                      </div>
                    </div>
                    {doc.basic.photoDataUrl && (
                      <img
                        src={doc.basic.photoDataUrl}
                        alt="avatar"
                        style={{ width: '78px', height: '104px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #CBD5E1' }}
                      />
                    )}
                  </header>
                  {visibleModules.map((mod, idx) => renderSection(mod, idx))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom 简历汪-Style Module Visibility & Reorder Dock */}
      <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2">
        {doc.modules.map((mod, idx) => (
          <div
            key={mod.id}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] transition-colors',
              mod.visible
                ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] opacity-75',
            )}
          >
            <button
              type="button"
              onClick={() =>
                patchDoc((p) => ({
                  ...p,
                  modules: p.modules.map((m) => (m.id === mod.id ? { ...m, visible: !m.visible } : m)),
                }))
              }
              className={cn(
                'h-3.5 w-6 cursor-pointer rounded-full p-0.5 transition-colors',
                mod.visible ? 'bg-emerald-500' : 'bg-slate-400',
              )}
              title={mod.visible ? '点击隐藏此模块' : '点击显示此模块'}
            >
              <span
                className={cn(
                  'block h-2.5 w-2.5 rounded-full bg-white transition-transform',
                  mod.visible ? 'translate-x-2.5' : 'translate-x-0',
                )}
              />
            </button>
            <span className="font-medium">{mod.label}</span>
            <button
              type="button"
              disabled={idx === 0}
              onClick={() => moveModule(idx, -1)}
              className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
              title="前移"
            >
              <ChevronLeft className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={idx === doc.modules.length - 1}
              onClick={() => moveModule(idx, 1)}
              className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
              title="后移"
            >
              <ChevronRight className="h-3 w-3" />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={addCustomModule}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-dashed border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          <Plus className="h-3 w-3" />
          添加模块
        </button>
      </div>
    </div>
  )
}
