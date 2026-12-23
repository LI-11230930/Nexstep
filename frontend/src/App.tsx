import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from 'motion/react'
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Compass,
  ExternalLink,
  FileCheck2,
  LayoutDashboard,
  LineChart,
  Minus,
  Moon,
  Palette,
  Radar,
  RefreshCw,
  Search,
  Send,
  Settings,
  Square,
  Sun,
  X,
} from 'lucide-react'
import { api, type AppSettingsPayload } from './lib/api'
import { MICRO_SPRING, MORPH_SPRING } from './lib/motion'
import {
  PALETTE_OPTIONS,
  deriveSyncSplashTheme,
  loadFontScale,
  loadSplashThemeConfig,
  saveAndSyncSplashTheme,
  saveFontScale,
  type StudioFontScale,
  type StudioPalette,
  type StudioTheme,
} from './lib/palettes'
import { cn } from './lib/utils'
import { matchesShortcut, useShortcuts } from './lib/shortcuts'
import { AmbientBackdrop } from './components/AmbientBackdrop'
import { RibbonLogo } from './components/RibbonLogo'
import { GlowButton } from './components/primitives/GlowButton'
import { StatusBadge } from './components/primitives/StatusBadge'
import { CommandPalette, type NavTab, type QuickActionKind } from './components/ui/CommandPalette'
import { ToastStack, type ToastAction, type ToastMessage } from './components/ui/Toast'
import { SpatialHubView } from './views/SpatialHubView'

const TodayView = lazy(() => import('./views/TodayView').then((m) => ({ default: m.TodayView })))
const ReviewView = lazy(() => import('./views/ReviewView').then((m) => ({ default: m.ReviewView })))
const DataDashboardView = lazy(() => import('./views/DataDashboardView').then((m) => ({ default: m.DataDashboardView })))
const QueueView = lazy(() => import('./views/QueueView').then((m) => ({ default: m.QueueView })))
const InsightsView = lazy(() => import('./views/InsightsView').then((m) => ({ default: m.InsightsView })))
const InboxView = lazy(() => import('./views/InboxView').then((m) => ({ default: m.InboxView })))
const SettingsView = lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })))

function ViewLoadingFallback() {
  return (
    <div className="flex h-full min-h-[260px] items-center justify-center">
      <div className="inline-flex items-center gap-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-[12.5px] text-[var(--text-secondary)] shadow-sm">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
        正在加载工作台模块...
      </div>
    </div>
  )
}

export type { StudioTheme, StudioPalette } from './lib/palettes'
export type AppStage = 'onboarding_settings' | 'hub' | 'dashboard'

declare global {
  interface Window {
    jobAutoDesktop?: {
      isDesktopApp: boolean
      platform: string
      windowAction: (action: 'minimize' | 'maximize' | 'close-to-tray' | 'quit' | 'hide' | 'request-close') => Promise<{ status?: string }>
      setClosePreference: (pref: 'ask' | 'tray' | 'quit') => Promise<{ closeAction?: string }>
      getClosePreference: () => Promise<{ closeAction?: string }>
      onCloseConfirmRequested: (cb: () => void) => () => void
      checkUpdates?: () => Promise<{
        ok?: boolean
        current_version?: string
        latest_tag?: string | null
        has_update?: boolean
        installer_url?: string | null
        html_url?: string
        error?: string
      }>
      openExternal?: (url: string) => Promise<unknown>
    }
  }
}

const VALID_TABS: readonly NavTab[] = ['today', 'review', 'data', 'queue', 'insights', 'inbox', 'settings']
const ONBOARDING_STORAGE_KEY = 'job_auto_onboarding_done'
const THEME_STORAGE_KEY = 'job_auto_theme'
const PALETTE_STORAGE_KEY = 'job_auto_palette'

const NAV_ITEMS: { id: NavTab; label: string; shortLabel: string; icon: typeof LayoutDashboard }[] = [
  { id: 'today', label: '今日脉络', shortLabel: '今日', icon: LayoutDashboard },
  { id: 'review', label: '人工审阅', shortLabel: '审阅', icon: FileCheck2 },
  { id: 'data', label: '岗位大盘', shortLabel: '岗位', icon: Radar },
  { id: 'queue', label: '投递队列', shortLabel: '投递', icon: Send },
  { id: 'insights', label: '复盘洞察', shortLabel: '复盘', icon: LineChart },
  { id: 'inbox', label: '消息中心', shortLabel: '消息', icon: Bell },
  { id: 'settings', label: '引擎配置', shortLabel: '设置', icon: Settings },
]

function parseTabFromHash(): NavTab | null {
  const raw = window.location.hash.replace(/^#\/?/, '').trim()
  return (VALID_TABS as readonly string[]).includes(raw) ? (raw as NavTab) : null
}

export function App() {
  const [theme, setTheme] = useState<StudioTheme>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    return saved === 'dark' ? 'dark' : 'light'
  })
  const [palette, setPalette] = useState<StudioPalette>(() => {
    const saved = localStorage.getItem(PALETTE_STORAGE_KEY)
    if (saved === 'emerald' || saved === 'amber' || saved === 'graphite' || saved === 'cobalt') {
      return saved
    }
    return 'cobalt'
  })
  const [fontScale, setFontScale] = useState<StudioFontScale>(() => loadFontScale())

  const [stage, setStage] = useState<AppStage>(() => {
    if (parseTabFromHash()) return 'dashboard'
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1' ? 'hub' : 'onboarding_settings'
  })
  const [activeTab, setActiveTab] = useState<NavTab>(() => parseTabFromHash() ?? 'today')
  const [focusPackageId, setFocusPackageId] = useState<number | null>(null)
  const [settingsSection, setSettingsSection] = useState<'master' | 'rules' | 'relay' | 'appearance' | 'shortcuts' | 'trash' | undefined>(undefined)
  const [cmdOpen, setCmdOpen] = useState(false)
  const { shortcuts } = useShortcuts()
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [refreshSignal, setRefreshSignal] = useState(0)
  const [syncing, setSyncing] = useState(false)

  // Live metrics for Hub, TopBar badges, Sidebar indicators & TodayView
  const [pendingCount, setPendingCount] = useState(0)
  const [queueCount, setQueueCount] = useState(0)
  const [activeJobs, setActiveJobs] = useState(0)
  const [recent24h, setRecent24h] = useState(0)
  const [unreadCount, setUnreadCount] = useState(0)
  const [settingsSnap, setSettingsSnap] = useState<AppSettingsPayload | null>(null)

  // Desktop close / minimize-to-tray prompt state
  const [closeModalOpen, setCloseModalOpen] = useState(false)
  const [rememberCloseChoice, setRememberCloseChoice] = useState(true)

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const addToast = useCallback((text: string, tone: 'ok' | 'error' | 'info' = 'info', action?: ToastAction) => {
    const id = Date.now() + Math.floor(Math.random() * 1000)
    setToasts((prev) => [...prev.slice(-3), { id, text, tone, action }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, action ? 6000 : 3600)
  }, [])

  const handleThemeChange = useCallback((next: StudioTheme) => {
    setTheme(next)
    localStorage.setItem(THEME_STORAGE_KEY, next)
  }, [])

  const handlePaletteChange = useCallback((next: StudioPalette) => {
    setPalette(next)
    localStorage.setItem(PALETTE_STORAGE_KEY, next)
  }, [])

  const handleFontScaleChange = useCallback((next: StudioFontScale) => {
    setFontScale(next)
    saveFontScale(next)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.palette = palette
    document.documentElement.dataset.fontScale = fontScale
    const currentSplash = loadSplashThemeConfig(theme, palette)
    if (currentSplash.mode === 'sync') {
      saveAndSyncSplashTheme(deriveSyncSplashTheme(theme, palette))
    }
  }, [fontScale, theme, palette])

  const syncHubMetrics = useCallback(async () => {
    const [pkgRes, dashRes, appRes, notifRes, setRes] = await Promise.allSettled([
      api.fetchPackages({ decision: 'pending', job_type: 'all' }),
      api.fetchJobsDashboard({ status: 'active', limit: 1 }),
      api.fetchApplications({}),
      api.fetchNotifications(true),
      api.fetchSettings(),
    ])

    if (pkgRes.status === 'fulfilled') {
      setPendingCount(pkgRes.value.packages?.length ?? 0)
    }
    if (dashRes.status === 'fulfilled') {
      setActiveJobs(dashRes.value.summary?.active_jobs ?? 0)
      setRecent24h(dashRes.value.summary?.recent_24h ?? 0)
    }
    if (appRes.status === 'fulfilled') {
      setQueueCount(appRes.value.applications?.length ?? 0)
    }
    if (notifRes.status === 'fulfilled') {
      setUnreadCount(notifRes.value.unread_count ?? 0)
    }
    if (setRes.status === 'fulfilled') {
      const cfg = setRes.value
      setSettingsSnap(cfg)
      // Returning user guard: if Master resume or LLM API Key already configured, land on Spatial Hub
      if (
        !parseTabFromHash() &&
        localStorage.getItem(ONBOARDING_STORAGE_KEY) !== '1' &&
        (cfg.master?.loaded || cfg.llm?.api_key_set)
      ) {
        localStorage.setItem(ONBOARDING_STORAGE_KEY, '1')
        setStage('hub')
      }
    }
  }, [])

  useEffect(() => {
    void syncHubMetrics()
  }, [syncHubMetrics])

  // Hash navigation sync
  useEffect(() => {
    const onHashChange = () => {
      const tab = parseTabFromHash()
      if (tab) {
        setStage('dashboard')
        setActiveTab(tab)
      }
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const navigateTab = useCallback((tab: NavTab) => {
    setStage('dashboard')
    setActiveTab(tab)
    if (window.location.hash !== `#${tab}`) {
      window.location.hash = `#${tab}`
    }
  }, [])

  const openHub = useCallback(() => {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, '1')
    setStage('hub')
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
  }, [])

  // Global keyboard shortcuts (live user-customizable bindings)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcut(e, shortcuts.cmd_palette)) {
        e.preventDefault()
        setCmdOpen((open) => !open)
        return
      }
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return
      }
      if (matchesShortcut(e, shortcuts.nav_hub)) {
        e.preventDefault()
        openHub()
      } else if (matchesShortcut(e, shortcuts.toggle_theme)) {
        e.preventDefault()
        handleThemeChange(theme === 'dark' ? 'light' : 'dark')
      } else {
        const navMap: [keyof typeof shortcuts, NavTab][] = [
          ['nav_today', 'today'],
          ['nav_review', 'review'],
          ['nav_data', 'data'],
          ['nav_queue', 'queue'],
          ['nav_insights', 'insights'],
          ['nav_inbox', 'inbox'],
          ['nav_settings', 'settings'],
        ]
        for (const [id, tab] of navMap) {
          if (matchesShortcut(e, shortcuts[id])) {
            e.preventDefault()
            navigateTab(tab)
            return
          }
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleThemeChange, navigateTab, openHub, shortcuts, theme])

  // Listen to Electron close request -> render frosted modal
  useEffect(() => {
    const bridge = window.jobAutoDesktop
    if (!bridge?.onCloseConfirmRequested) return
    return bridge.onCloseConfirmRequested(() => {
      setCloseModalOpen(true)
    })
  }, [])

  const handleQuickAction = useCallback(
    async (action: QuickActionKind) => {
      if (syncing) return
      setSyncing(true)
      try {
        if (action === 'seed') {
          const res = await api.seedDemoWorkspace()
          addToast(`已载入示例体验数据 (${res.packages_created ?? 0} 份待审包)`, 'ok')
        } else if (action === 'expand') {
          await api.triggerExpandOnly()
          addToast('增量岗位采集任务已完成', 'ok')
        } else if (action === 'sync_all') {
          const res = await api.triggerSyncAllSources()
          addToast(`全源深度采岗完成：新增 ${res.total_inserted ?? 0} 条、更新 ${res.total_updated ?? 0} 条岗位`, 'ok')
        } else if (action === 'relay_push') {
          const res = await api.pushRelay(20)
          if (res.error) addToast(res.error, 'error')
          else addToast(`已加密推送 ${res.pushed_count ?? 0} 份待审岗位至云端中继`, 'ok')
        } else if (action === 'relay_pull') {
          const res = await api.pullRelay()
          if (res.error) addToast(res.error, 'error')
          else addToast(`已同步手机端审批结果：应用 ${res.applied_count ?? 0} 条决策`, 'ok')
        } else if (action === 'check_updates') {
          const bridge = window.jobAutoDesktop
          if (bridge?.checkUpdates) {
            const info = await bridge.checkUpdates()
            if (info.ok && info.latest_tag) {
              addToast(
                info.has_update
                  ? `发现新版本 ${info.latest_tag}（当前 ${info.current_version}），即将打开下载页`
                  : `当前已是最新版本 (${info.current_version})`,
                info.has_update ? 'ok' : 'info',
              )
              const targetUrl = info.installer_url || info.html_url
              if (info.has_update && targetUrl) {
                window.open(targetUrl, '_blank', 'noopener,noreferrer')
              }
            } else {
              addToast('暂未检测到已发布的 GitHub Release，可稍后重试', 'info')
            }
          } else {
            window.open('https://github.com/LI-11230930/Nexstep/releases', '_blank', 'noopener,noreferrer')
          }
          return
        } else if (action === 'batch_check') {
          const res = await api.batchFreeCompanyCheck(50)
          addToast(`已核验 ${res.processed ?? 0} 家企业风控信息`, 'ok')
        } else if (action === 'archive_expired') {
          const res = await api.archiveExpiredJobs()
          addToast(`已归档 ${res.archived ?? 0} 项过期岗位`, 'ok')
        } else if (action === 'prepare_delivery') {
          const res = await api.prepareDelivery()
          addToast(`已整理 ${res.prepared_count ?? 0} 份待投递包路径`, 'ok')
        }
        setRefreshSignal((n) => n + 1)
        await syncHubMetrics()
      } catch (err) {
        addToast(err instanceof Error ? err.message : '操作执行失败', 'error')
      } finally {
        setSyncing(false)
      }
    },
    [addToast, syncing, syncHubMetrics],
  )

  const handleCloseButtonClick = () => {
    const bridge = window.jobAutoDesktop
    if (bridge?.windowAction) {
      void bridge.windowAction('request-close')
      return
    }
    setCloseModalOpen(true)
  }

  const handleCloseDecision = async (choice: 'tray' | 'quit') => {
    const bridge = window.jobAutoDesktop
    setCloseModalOpen(false)
    if (!bridge) {
      addToast(choice === 'tray' ? 'Web 预览模式：已模拟收纳至系统托盘' : 'Web 预览模式：可在桌面客户端中完全退出', 'info')
      return
    }
    if (rememberCloseChoice) {
      await bridge.setClosePreference(choice)
    }
    await bridge.windowAction(choice === 'tray' ? 'close-to-tray' : 'quit')
  }

  const handleResetClosePref = async () => {
    const bridge = window.jobAutoDesktop
    if (bridge) {
      await bridge.setClosePreference('ask')
      addToast('已恢复每次关闭窗口时弹出询问', 'ok')
    } else {
      addToast('仅桌面端安装包会持久记忆关闭行为', 'info')
    }
  }

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0]
  const activePaletteMeta = PALETTE_OPTIONS.find((p) => p.id === palette) ?? PALETTE_OPTIONS[0]
  const llmLabel = settingsSnap?.llm?.primary_provider_label || settingsSnap?.llm?.primary_provider || 'AI 引擎'
  const llmModel = settingsSnap?.llm?.default_model || ''
  const llmKeySet = Boolean(settingsSnap?.llm?.api_key_set)
  const masterLoaded = Boolean(settingsSnap?.master?.loaded)
  const masterVersion = settingsSnap?.master?.version_tag || ''
  const relayEnabled = Boolean(settingsSnap?.cloud_relay?.enabled)
  const isDesktop = Boolean(window.jobAutoDesktop?.isDesktopApp)

  const cyclePalette = () => {
    const idx = PALETTE_OPTIONS.findIndex((p) => p.id === palette)
    const next = PALETTE_OPTIONS[(idx + 1) % PALETTE_OPTIONS.length]
    handlePaletteChange(next.id)
    addToast(`已切换配色：${next.name}`, 'info')
  }

  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup>
        <AmbientBackdrop theme={theme} palette={palette}>
          {/* Edge-to-Edge Frameless Full-Window Spatial Glass Shell (Zero nested double-frame) */}
          <motion.div
            layoutId="app-shell"
            transition={MORPH_SPRING}
            className="spatial-glass-shell relative z-10 flex h-full w-full overflow-hidden rounded-none select-none"
          >
            {/* Left Vertical 64px SidebarRail (slides in inside dashboard workspaces) */}
            <AnimatePresence initial={false}>
              {stage === 'dashboard' && (
                <motion.aside
                  key="sidebar-rail"
                  initial={{ x: -16, opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: -16, opacity: 0, transition: { duration: 0.14 } }}
                  transition={MORPH_SPRING}
                  className="flex w-[64px] shrink-0 flex-col items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-surface-1)]/60 py-3.5"
                >
                  {/* Top N1 Logo -> Return to Spatial Orbital Hub */}
                  <button
                    type="button"
                    title="返回「下一站」总星盘"
                    onClick={openHub}
                    className="group relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-transform hover:scale-105"
                  >
                    <RibbonLogo size={32} />
                  </button>

                  {/* 7 Core Workspace Icons */}
                  <nav className="flex flex-1 flex-col items-center justify-center gap-1.5 py-2" aria-label="主工作区导航">
                    {NAV_ITEMS.map((item) => {
                      const Icon = item.icon
                      const isActive = stage === 'dashboard' && activeTab === item.id
                      const countBadge =
                        item.id === 'review' ? pendingCount : item.id === 'inbox' ? unreadCount : item.id === 'queue' ? queueCount : 0

                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.label}
                          onClick={() => navigateTab(item.id)}
                          className={cn(
                            'group relative flex h-11 w-11 cursor-pointer flex-col items-center justify-center rounded-xl transition-colors',
                            isActive ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                          )}
                        >
                          {isActive && (
                            <motion.span
                              layoutId="sidebar-active-pill"
                              transition={MICRO_SPRING}
                              className="absolute inset-0 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]"
                            />
                          )}
                          <Icon strokeWidth={1.75} className="relative z-10 h-4.5 w-4.5" />
                          <span className="relative z-10 mt-0.5 text-[9px] font-medium leading-none">{item.shortLabel}</span>
                          {countBadge > 0 && (
                            <span className="absolute right-1.5 top-1.5 z-20 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[#FF8A00] px-1 text-[8.5px] font-bold text-white">
                              {countBadge > 99 ? '99+' : countBadge}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </nav>

                  {/* Bottom Spatial Controls */}
                  <div className="flex flex-col items-center gap-1.5">
                    <a
                      href="https://github.com/LI-11230930/Nexstep"
                      target="_blank"
                      rel="noreferrer"
                      title="GitHub 开源主页 · 欢迎点 Star 或提建议"
                      className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--accent)]"
                    >
                      <ExternalLink strokeWidth={1.75} className="h-4 w-4" />
                    </a>
                    <button
                      type="button"
                      title={`切换色板（当前：${activePaletteMeta.name}）`}
                      onClick={cyclePalette}
                      className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
                    >
                      <Palette strokeWidth={1.75} className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      title="返回总览星盘"
                      onClick={openHub}
                      className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
                    >
                      <Compass strokeWidth={1.75} className="h-4 w-4" />
                    </button>
                  </div>
                </motion.aside>
              )}
            </AnimatePresence>

            {/* Right Main Column: Custom Frameless TopBar + MainStage */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {/* Custom Spatial TopBar (serves as sole window drag bar in frameless Electron!) */}
              <header
                className="relative z-[60] flex h-13 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5"
                style={{ WebkitAppRegion: isDesktop ? 'drag' : undefined } as React.CSSProperties}
              >
                <div
                  className="flex min-w-0 items-center gap-3"
                  style={{ WebkitAppRegion: isDesktop ? 'no-drag' : undefined } as React.CSSProperties}
                >
                  {stage !== 'dashboard' && <RibbonLogo size={26} />}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13.5px] font-bold tracking-tight text-[var(--text-primary)]">
                        {stage === 'onboarding_settings'
                          ? '下一站 · 首次使用初始化配置'
                          : stage === 'hub'
                            ? '下一站 · 空间星盘总览'
                            : `下一站 · ${activeNavMeta.label}`}
                      </span>
                      <span className="hidden sm:inline-block rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-2 py-0.5 text-[10px] font-mono text-[var(--text-muted)]">
                        LOCAL SQLITE
                      </span>
                    </div>
                  </div>
                </div>

                <div
                  className="flex items-center gap-2"
                  style={{ WebkitAppRegion: isDesktop ? 'no-drag' : undefined } as React.CSSProperties}
                >
                  {/* Onboarding Finish CTA */}
                  {stage === 'onboarding_settings' && (
                    <GlowButton tone="primary" size="sm" onClick={openHub}>
                      进入总星盘
                      <ArrowRight className="h-3.5 w-3.5" />
                    </GlowButton>
                  )}

                  {/* Quick Command Trigger */}
                  {stage !== 'onboarding_settings' && (
                    <button
                      type="button"
                      onClick={() => setCmdOpen(true)}
                      className="hidden md:inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      <Search className="h-3 w-3" strokeWidth={1.75} />
                      <span>快速跳转</span>
                      <kbd className="rounded bg-[var(--bg-surface-2)] px-1 font-mono text-[9.5px]">Ctrl K</kbd>
                    </button>
                  )}

                  {/* Dynamic Top Status Badge */}
                  <AnimatePresence mode="popLayout">
                    {stage !== 'onboarding_settings' && pendingCount > 0 ? (
                      <StatusBadge key="pending-badge" tone="amber" pulse>
                        待审 {pendingCount} 项
                      </StatusBadge>
                    ) : stage !== 'onboarding_settings' ? (
                      <StatusBadge key="ready-badge" tone="emerald">
                        在招 {activeJobs} · 队列 {queueCount}
                      </StatusBadge>
                    ) : null}
                  </AnimatePresence>

                  {/* Incremental Sync Action */}
                  {stage !== 'onboarding_settings' && (
                    <GlowButton
                      tone="glass"
                      size="sm"
                      disabled={syncing}
                      onClick={() => void handleQuickAction('expand')}
                      className="hidden sm:inline-flex"
                    >
                      <RefreshCw strokeWidth={1.75} className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} />
                      增量采岗
                    </GlowButton>
                  )}

                  {/* Palette Switch (available on Hub too) */}
                  {stage !== 'dashboard' && (
                    <button
                      type="button"
                      title={`切换色板（当前：${activePaletteMeta.name}）`}
                      onClick={cyclePalette}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <Palette strokeWidth={1.75} className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {/* Light/Dark Polarity Switch */}
                  <button
                    type="button"
                    title={theme === 'dark' ? '切换至浅色空间' : '切换至深色空间'}
                    onClick={() => handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {theme === 'dark' ? <Sun strokeWidth={1.75} className="h-3.5 w-3.5" /> : <Moon strokeWidth={1.75} className="h-3.5 w-3.5" />}
                  </button>

                  {/* Custom Frameless Window Controls */}
                  <div className="ml-1 flex items-center gap-1 border-l border-[var(--border-subtle)] pl-2">
                    {isDesktop && (
                      <>
                        <button
                          type="button"
                          title="最小化"
                          onClick={() => void window.jobAutoDesktop?.windowAction('minimize')}
                          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                        >
                          <Minus strokeWidth={1.75} className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="最大化 / 还原"
                          onClick={() => void window.jobAutoDesktop?.windowAction('maximize')}
                          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                        >
                          <Square strokeWidth={1.75} className="h-3 w-3" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      title={isDesktop ? '关闭或隐藏到系统托盘' : '关闭窗口偏好预览'}
                      onClick={handleCloseButtonClick}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-rose-500/15 hover:text-rose-500"
                    >
                      <X strokeWidth={1.75} className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </header>

              {/* Main Content Stage */}
              <main
                className={cn(
                  'relative flex-1 overflow-x-hidden',
                  stage === 'hub' ? 'overflow-y-auto lg:overflow-hidden p-0' : 'overflow-y-auto px-5 py-5 sm:px-7',
                )}
              >
                <AnimatePresence mode="wait">
                  {/* STAGE 1: FIRST-LAUNCH SETTINGS INITIALIZATION */}
                  {stage === 'onboarding_settings' && (
                    <motion.section
                      key="stage-onboarding-settings"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, transition: { duration: 0.14 } }}
                      transition={MORPH_SPRING}
                      className="flex h-full flex-col gap-3"
                    >
                      <div className="mx-auto flex w-full max-w-[1040px] flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-5 py-3">
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-bold text-[var(--text-primary)]">
                            欢迎来到「下一站 · Nexstep」 · 免配 API Key 也能直接使用核心功能
                          </div>
                          <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
                            多源采岗、本地初筛打分、4 套单页 A4 简历排版与投递日历均无需 Key；如需 AI 智能改写简历，下方 30 秒即可免费领取国内 Key。
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          <div className="inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11.5px]">
                            <button
                              type="button"
                              onClick={() => handleFontScaleChange('normal')}
                              className={cn(
                                'cursor-pointer rounded-full px-2.5 py-1 font-medium transition-colors',
                                fontScale === 'normal'
                                  ? 'bg-[var(--accent)] text-white'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                              )}
                            >
                              标准字号
                            </button>
                            <button
                              type="button"
                              onClick={() => handleFontScaleChange('large')}
                              className={cn(
                                'cursor-pointer rounded-full px-2.5 py-1 font-medium transition-colors',
                                fontScale === 'large'
                                  ? 'bg-[var(--accent)] text-white'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                              )}
                            >
                              舒心大字
                            </button>
                          </div>
                          <GlowButton tone="primary" size="sm" onClick={openHub}>
                            直接进入主星盘（可稍后再配 Key）
                            <ArrowRight className="h-3.5 w-3.5" />
                          </GlowButton>
                        </div>
                      </div>
                      <div className="min-h-0 flex-1">
                        <Suspense fallback={<ViewLoadingFallback />}>
                          <SettingsView
                            onToast={addToast}
                            theme={theme}
                            onThemeChange={handleThemeChange}
                            palette={palette}
                            onPaletteChange={handlePaletteChange}
                            fontScale={fontScale}
                            onFontScaleChange={handleFontScaleChange}
                            onOpenOnboarding={() => setStage('onboarding_settings')}
                            onResetClosePref={() => void handleResetClosePref()}
                            onSettingsUpdated={(next) => {
                              setSettingsSnap(next)
                              setRefreshSignal((n) => n + 1)
                            }}
                          />
                        </Suspense>
                      </div>
                    </motion.section>
                  )}

                  {/* STAGE 2: SPATIAL ORBITAL HUB OVERVIEW (Main Landing Hub!) */}
                  {stage === 'hub' && (
                    <motion.section
                      key="stage-hub"
                      initial={{ opacity: 0, scale: 0.98 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, transition: { duration: 0.14 } }}
                      transition={MORPH_SPRING}
                      className="h-full"
                    >
                      <SpatialHubView
                        onSelectModule={navigateTab}
                        pendingCount={pendingCount}
                        activeJobs={activeJobs}
                        recent24h={recent24h}
                        queueCount={queueCount}
                        unreadCount={unreadCount}
                        llmProviderLabel={llmLabel}
                        llmModel={llmModel}
                      />
                    </motion.section>
                  )}

                  {/* STAGE 3: MAIN WORKBENCH WORKSPACES (All 7 Modules) */}
                  {stage === 'dashboard' && (
                    <motion.div
                      key={`tab-${activeTab}`}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, transition: { duration: 0.14 } }}
                      transition={MORPH_SPRING}
                      className="h-full"
                    >
                      <Suspense fallback={<ViewLoadingFallback />}>
                        {activeTab === 'today' && (
                          <TodayView
                            onToast={addToast}
                            onNavigate={navigateTab}
                            onRefreshHub={syncHubMetrics}
                            pendingCount={pendingCount}
                            queueCount={queueCount}
                            activeJobs={activeJobs}
                            recent24h={recent24h}
                            llmProviderLabel={llmLabel}
                            llmModel={llmModel}
                            llmKeySet={llmKeySet}
                            masterLoaded={masterLoaded}
                            masterVersion={masterVersion}
                            relayEnabled={relayEnabled}
                          />
                        )}
                        {activeTab === 'review' && (
                          <ReviewView
                            onToast={addToast}
                            onCountsChange={() => void syncHubMetrics()}
                            refreshSignal={refreshSignal}
                            focusPackageId={focusPackageId}
                            onFocusPackageConsumed={() => setFocusPackageId(null)}
                          />
                        )}
                        {activeTab === 'data' && (
                          <DataDashboardView
                            onToast={addToast}
                            theme={theme}
                            onOpenPackage={(pkgId) => {
                              setFocusPackageId(pkgId)
                              navigateTab('review')
                            }}
                            onNavigateLocation={(loc, pkgId) => {
                              if (loc === 'queue') {
                                navigateTab('queue')
                              } else if (loc === 'trash') {
                                setSettingsSection('trash')
                                navigateTab('settings')
                              } else {
                                if (pkgId) setFocusPackageId(pkgId)
                                navigateTab('review')
                              }
                            }}
                          />
                        )}
                        {activeTab === 'queue' && <QueueView onToast={addToast} />}
                        {activeTab === 'insights' && (
                          <InsightsView
                            onToast={addToast}
                            theme={theme}
                            onQuickAction={(action) => void handleQuickAction(action)}
                          />
                        )}
                        {activeTab === 'inbox' && (
                          <InboxView
                            onToast={addToast}
                            onNavigate={navigateTab}
                            onUnreadChange={setUnreadCount}
                          />
                        )}
                        {activeTab === 'settings' && (
                          <SettingsView
                            onToast={addToast}
                            theme={theme}
                            onThemeChange={handleThemeChange}
                            palette={palette}
                            onPaletteChange={handlePaletteChange}
                            fontScale={fontScale}
                            onFontScaleChange={handleFontScaleChange}
                            initialSection={settingsSection}
                            onOpenOnboarding={() => setStage('onboarding_settings')}
                            onResetClosePref={() => void handleResetClosePref()}
                            onSettingsUpdated={(next) => {
                              setSettingsSnap(next)
                              setRefreshSignal((n) => n + 1)
                            }}
                          />
                        )}
                      </Suspense>
                    </motion.div>
                  )}
                </AnimatePresence>
              </main>
            </div>
          </motion.div>

          {/* Desktop Close / Tray Confirmation Glass Sheet */}
          <AnimatePresence>
            {closeModalOpen && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-4 backdrop-blur-sm"
                onClick={() => setCloseModalOpen(false)}
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.94, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 8 }}
                  transition={MORPH_SPRING}
                  onClick={(e) => e.stopPropagation()}
                  className="spatial-elevated-card specular-rim w-full max-w-[420px] rounded-[22px] p-6"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <StatusBadge tone="accent">关闭主窗口</StatusBadge>
                      <h3 className="mt-2.5 text-[17px] font-bold text-[var(--text-primary)]">
                        选择你偏好的关闭方式
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCloseModalOpen(false)}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                    >
                      <X strokeWidth={1.75} className="h-4 w-4" />
                    </button>
                  </div>

                  <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                    你可以将其最小化到系统托盘保留后台巡检与消息提醒，或者彻底退出桌面端与本地 API 引擎。
                  </p>

                  <label className="mt-4 flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3.5 py-2.5 text-[12px] text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={rememberCloseChoice}
                      onChange={(e) => setRememberCloseChoice(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
                    />
                    <span>记住我的选择，下次点击关闭不再询问</span>
                  </label>

                  <div className="mt-5 flex flex-col gap-2">
                    <GlowButton tone="primary" size="md" onClick={() => void handleCloseDecision('tray')} className="w-full">
                      <CheckCircle2 className="h-4 w-4" strokeWidth={1.9} />
                      最小化到系统托盘护航
                    </GlowButton>
                    <GlowButton tone="glass" size="md" onClick={() => void handleCloseDecision('quit')} className="w-full">
                      彻底退出应用
                    </GlowButton>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Ctrl+K Command Palette */}
          <CommandPalette
            open={cmdOpen}
            onClose={() => setCmdOpen(false)}
            onNavigate={navigateTab}
            onOpenSettingsSection={(sec) => {
              setSettingsSection(sec)
              navigateTab('settings')
            }}
            onGoHub={openHub}
            onSelectPackage={(pkgId) => {
              setFocusPackageId(pkgId)
              navigateTab('review')
            }}
            onQuickAction={(action) => void handleQuickAction(action)}
            theme={theme}
            onToggleTheme={() => handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
            onSelectPalette={handlePaletteChange}
          />

          {/* Floating Toast Stack */}
          <ToastStack items={toasts} onDismiss={dismissToast} />
        </AmbientBackdrop>
      </LayoutGroup>
    </MotionConfig>
  )
}

export default App
