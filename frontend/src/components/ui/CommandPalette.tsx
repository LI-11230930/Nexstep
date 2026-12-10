import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  CloudDownload,
  CloudUpload,
  Compass,
  Database,
  Download,
  FileCheck2,
  Kanban,
  Moon,
  Palette,
  Radar,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import { api, type PackageSummary } from '../../lib/api'
import { PALETTE_OPTIONS, type StudioPalette, type StudioTheme } from '../../lib/palettes'
import { useShortcuts } from '../../lib/shortcuts'
import { cn } from '../../lib/utils'
import { Kbd } from './Kbd'

export type NavTab = 'today' | 'review' | 'data' | 'queue' | 'insights' | 'inbox' | 'settings'

export type QuickActionKind =
  | 'seed'
  | 'expand'
  | 'sync_all'
  | 'batch_check'
  | 'archive_expired'
  | 'prepare_delivery'
  | 'relay_push'
  | 'relay_pull'
  | 'check_updates'

interface CommandItem {
  id: string
  label: string
  hint: string
  group: '页面切换' | '快捷操作' | '外观主题' | '岗位直达'
  shortcut?: string
  icon: typeof Search
  run: () => void
}

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  onNavigate: (tab: NavTab) => void
  onOpenSettingsSection?: (sec: 'master' | 'rules' | 'relay' | 'appearance' | 'shortcuts') => void
  onGoHub?: () => void
  onSelectPackage?: (packageId: number) => void
  onQuickAction: (action: QuickActionKind) => void
  theme?: StudioTheme
  onToggleTheme?: () => void
  onSelectPalette?: (palette: StudioPalette) => void
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onOpenSettingsSection,
  onGoHub,
  onSelectPackage,
  onQuickAction,
  theme = 'light',
  onToggleTheme,
  onSelectPalette,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const [cachedPackages, setCachedPackages] = useState<PackageSummary[]>([])
  const { shortcuts } = useShortcuts()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIdx(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10)
    let cancelled = false
    void api
      .fetchPackages({ decision: 'all', job_type: 'all' })
      .then((res) => {
        if (!cancelled) setCachedPackages((res.packages || []).slice(0, 60))
      })
      .catch(() => {})
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open])

  const commands = useMemo<CommandItem[]>(() => {
    const base: CommandItem[] = [
      ...(onGoHub
        ? [
            {
              id: 'nav-hub',
              label: '空间总览（星环中枢）',
              hint: '返回下一站空间中枢视角',
              group: '页面切换' as const,
              shortcut: shortcuts.nav_hub,
              icon: Compass,
              run: onGoHub,
            },
          ]
        : []),
      { id: 'nav-today', label: '今日脉络', hint: '每日求职时间线、高分待审焦点与快捷行动', group: '页面切换', shortcut: shortcuts.nav_today, icon: Sparkles, run: () => onNavigate('today') },
      { id: 'nav-review', label: '人工审阅 · 简历工作室', hint: 'A4 所见即所得简历编辑、母版对比与完整 JD 审阅', group: '页面切换', shortcut: shortcuts.nav_review, icon: FileCheck2, run: () => onNavigate('review') },
      { id: 'nav-data', label: '岗位大盘', hint: '动态筛选趋势图表、按公司折叠浏览与详情抽屉', group: '页面切换', shortcut: shortcuts.nav_data, icon: Database, run: () => onNavigate('data') },
      { id: 'nav-queue', label: '投递队列', hint: '四列 Kanban 与 Edge 一键直达', group: '页面切换', shortcut: shortcuts.nav_queue, icon: Kanban, run: () => onNavigate('queue') },
      { id: 'nav-insights', label: '复盘洞察', hint: '转化漏斗、临期预警与策略调优', group: '页面切换', shortcut: shortcuts.nav_insights, icon: TrendingUp, run: () => onNavigate('insights') },
      { id: 'nav-inbox', label: '消息中心 · HR 邀请', hint: '系统提醒、每日摘要与各平台账号/HR 投递邀请', group: '页面切换', shortcut: shortcuts.nav_inbox, icon: Bell, run: () => onNavigate('inbox') },
      { id: 'nav-settings', label: '引擎配置 · 系统设置', hint: 'AI 模型、简历母版、初筛规则、云端同步与快捷键', group: '页面切换', shortcut: shortcuts.nav_settings, icon: Settings, run: () => onNavigate('settings') },
      ...(onOpenSettingsSection
        ? [
            { id: 'sec-master', label: '上传 / 管理个人简历母版（PDF 批量导入）', hint: '直达 设置 → 个人简历母版', group: '快捷操作' as const, icon: FileCheck2, run: () => onOpenSettingsSection('master') },
            { id: 'sec-rules', label: '配置本地初筛打分规则', hint: '直达 设置 → 初筛打分规则', group: '快捷操作' as const, icon: Settings, run: () => onOpenSettingsSection('rules') },
            { id: 'sec-relay', label: '云端同步与手机扫码直达二维码', hint: '直达 设置 → 云端同步', group: '快捷操作' as const, icon: CloudUpload, run: () => onOpenSettingsSection('relay') },
            { id: 'sec-appearance', label: '切换外观主题 / 舒心大字模式', hint: '直达 设置 → 外观', group: '快捷操作' as const, icon: Palette, run: () => onOpenSettingsSection('appearance') },
          ]
        : []),

      { id: 'act-sync-all', label: '全源深度采岗', hint: '同步腾讯/网易/GiveMeOC/公开源全部岗位', group: '快捷操作', icon: Radar, run: () => onQuickAction('sync_all') },
      { id: 'act-relay-push', label: '立即加密推送到云端中继', hint: 'AES-256-GCM 加密推送待审岗位至手机审阅端', group: '快捷操作', icon: CloudUpload, run: () => onQuickAction('relay_push') },
      { id: 'act-relay-pull', label: '拉取手机端审批结果', hint: '解密回写手机端勾选的通过/暂缓/跳过决策', group: '快捷操作', icon: CloudDownload, run: () => onQuickAction('relay_pull') },
      { id: 'act-expand', label: '同步公开岗位与 Edge 标签页', hint: '运行公开源增量采集', group: '快捷操作', icon: RefreshCw, run: () => onQuickAction('expand') },
      { id: 'act-cc', label: '批量运行免费企业背调', hint: '巨潮上市核验 + 中小企风控', group: '快捷操作', icon: ShieldCheck, run: () => onQuickAction('batch_check') },
      { id: 'act-exp', label: '清理已过截止日期岗位', hint: '归档过期校招与实习', group: '快捷操作', icon: Trash2, run: () => onQuickAction('archive_expired') },
      { id: 'act-updates', label: '检查 GitHub Release 新版本', hint: '获取最新 Windows 安装包与更新日志', group: '快捷操作', icon: Download, run: () => onQuickAction('check_updates') },
      { id: 'act-seed', label: '一键载入示例体验数据', hint: '填充中性示例岗与单页 PDF', group: '快捷操作', icon: Sparkles, run: () => onQuickAction('seed') },
    ]

    if (onToggleTheme) {
      base.push({
        id: 'theme-toggle',
        label: theme === 'dark' ? '切换为浅色日光模式' : '切换为深色曜石模式',
        hint: '同步更新全局玻璃质感与开屏底色',
        group: '外观主题',
        shortcut: shortcuts.toggle_theme,
        icon: theme === 'dark' ? Sun : Moon,
        run: onToggleTheme,
      })
    }
    if (onSelectPalette) {
      PALETTE_OPTIONS.forEach((p) => {
        base.push({
          id: `palette-${p.id}`,
          label: `切换空间色板：${p.name}`,
          hint: p.subtitle,
          group: '外观主题',
          icon: Palette,
          run: () => onSelectPalette(p.id),
        })
      })
    }
    return base
  }, [onGoHub, onNavigate, onOpenSettingsSection, onQuickAction, onSelectPalette, onToggleTheme, shortcuts, theme])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matchedCmds = !q
      ? commands
      : commands.filter(
          (c) =>
            c.label.toLowerCase().includes(q) ||
            c.hint.toLowerCase().includes(q) ||
            c.group.toLowerCase().includes(q) ||
            (c.shortcut || '').toLowerCase().includes(q),
        )
    if (!q || !onSelectPackage) return matchedCmds
    const matchedPkgs: CommandItem[] = cachedPackages
      .filter((p) => `${p.company} ${p.title} ${(p.cities || []).join(' ')}`.toLowerCase().includes(q))
      .slice(0, 6)
      .map((p) => ({
        id: `pkg-${p.package_id}`,
        label: `${p.company} · ${p.title}`,
        hint: `${p.score} 分 · ${p.job_type || '校招'} · ${(p.cities || []).join('/') || '城市未标注'}`,
        group: '岗位直达',
        icon: FileCheck2,
        run: () => onSelectPackage(p.package_id),
      }))
    return [...matchedPkgs, ...matchedCmds]
  }, [cachedPackages, commands, onSelectPackage, query])

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(`[data-cmd-idx="${activeIdx}"]`) as HTMLElement | null
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx])

  if (!open) return null

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-13 z-50 flex items-start justify-center bg-black/50 backdrop-blur-md pt-[10vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[580px] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="命令面板"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--accent)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIdx(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onClose()
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
              } else if (e.key === 'Enter' && filtered[activeIdx]) {
                e.preventDefault()
                filtered[activeIdx].run()
                onClose()
              }
            }}
            placeholder="搜索公司/岗位、切换页面、执行采岗或云端同步..."
            className="flex-1 bg-transparent text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <Kbd>ESC</Kbd>
        </div>
        <div ref={listRef} className="max-h-[380px] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-[var(--text-muted)]">没有匹配的命令或岗位</div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon
              const active = idx === activeIdx
              return (
                <button
                  key={item.id}
                  data-cmd-idx={idx}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    item.run()
                    onClose()
                  }}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left cursor-pointer transition-colors',
                    active ? 'bg-[var(--bg-surface-2)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]',
                  )}
                >
                  <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]')} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">{item.label}</div>
                    <div className="truncate text-[11.5px] text-[var(--text-muted)]">{item.hint}</div>
                  </div>
                  {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
                  <span className="shrink-0 text-[10.5px] text-[var(--text-muted)]">{item.group}</span>
                </button>
              )
            })
          )}
        </div>
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-surface-1)]/60 px-4 py-2 text-[11px] text-[var(--text-muted)]">
          <span>
            ↑↓ 选择 · Enter 执行 · 审阅页支持 {shortcuts.review_next}/{shortcuts.review_prev} 切岗与 {shortcuts.review_approve}/{shortcuts.review_later}/{shortcuts.review_reject} 审批
          </span>
          <span>{shortcuts.cmd_palette}</span>
        </div>
      </div>
    </div>
  )
}
