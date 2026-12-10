import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  ChevronRight,
  FileCheck2,
  LayoutDashboard,
  LineChart,
  Radar,
  Send,
  Settings,
  Sparkles,
} from 'lucide-react'
import { MORPH_SPRING } from '../lib/motion'
import { cn } from '../lib/utils'
import { RibbonLogo } from '../components/RibbonLogo'
import { StatusBadge } from '../components/primitives/StatusBadge'
import type { NavTab } from '../components/ui/CommandPalette'

interface SpatialHubViewProps {
  onSelectModule: (tab: NavTab) => void
  pendingCount: number
  activeJobs: number
  recent24h: number
  queueCount: number
  unreadCount: number
  llmProviderLabel: string
  llmModel: string
}

interface TelemetryMetric {
  label: string
  value: string
  highlight?: boolean
}

interface OrbitalPlanet {
  id: NavTab
  title: string
  subtitle: string
  metric: string
  badgeTone: 'amber' | 'accent' | 'emerald' | 'slate'
  icon: typeof LayoutDashboard
  /** Anchor coordinate inside 1200x600 SVG orbital canvas for dynamic beam */
  beamTo: [number, number]
  /** Control point for graceful curved SVG trajectory */
  beamCtrl: [number, number]
  /** Layout variant for asymmetric visual hierarchy */
  variant: 'hero' | 'satellite' | 'capsule'
  /** Absolute orbital position on lg+ screens */
  orbitPosClass: string
  /** Direction for capsule telemetry popover */
  popoverDir?: 'below' | 'above'
  tag?: string
  /** Rich key telemetry shown smoothly on hover spotlight */
  telemetry: TelemetryMetric[]
  actionHint: string
}

const FOCUS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1]
const FOCUS_SPRING = { type: 'spring' as const, stiffness: 260, damping: 28, mass: 0.85 }

export function SpatialHubView({
  onSelectModule,
  pendingCount,
  activeJobs,
  recent24h,
  queueCount,
  unreadCount,
  llmProviderLabel,
  llmModel,
}: SpatialHubViewProps) {
  const [hoveredId, setHoveredId] = useState<NavTab | null>(null)

  const planets: OrbitalPlanet[] = [
    {
      id: 'today',
      title: '今日推进脉络',
      subtitle: '每日流水线驾驶舱 · 重点事项直达',
      metric: '每日总览',
      badgeTone: 'accent',
      icon: LayoutDashboard,
      beamTo: [600, 68],
      beamCtrl: [560, 175],
      variant: 'capsule',
      orbitPosClass: 'lg:left-1/2 lg:top-[3%] lg:-translate-x-1/2 lg:w-[310px]',
      popoverDir: 'below',
      telemetry: [
        { label: '待拍板申请', value: `${pendingCount} 份`, highlight: pendingCount > 0 },
        { label: '近 24h 新增', value: `+${recent24h}` },
        { label: '投递待发', value: `${queueCount} 项` },
      ],
      actionHint: '点击进入每日推进时间轴',
    },
    {
      id: 'review',
      title: '人工审阅台',
      subtitle: '4 套 A4 定制简历模板灯箱 · 完整 JD 与 Fact-Check 校对',
      metric: pendingCount > 0 ? `${pendingCount} 份待拍板` : '已清零',
      badgeTone: pendingCount > 0 ? 'amber' : 'emerald',
      icon: FileCheck2,
      beamTo: [248, 168],
      beamCtrl: [420, 210],
      variant: 'hero',
      orbitPosClass: 'lg:left-[3.5%] lg:top-[15%] lg:w-[326px]',
      tag: '核心工作区',
      telemetry: [
        { label: '待审申请包', value: `${pendingCount} 份`, highlight: pendingCount > 0 },
        { label: '定制简历', value: '4 套模板' },
        { label: '事实核验', value: '实时开启' },
      ],
      actionHint: '进入灯箱审阅与一键切换简历模板',
    },
    {
      id: 'data',
      title: '岗位大盘雷达',
      subtitle: '多源采岗光谱 · 自定义规则实时精准打分',
      metric: `在招 ${activeJobs.toLocaleString()} · +${recent24h}`,
      badgeTone: 'emerald',
      icon: Radar,
      beamTo: [952, 168],
      beamCtrl: [780, 210],
      variant: 'hero',
      orbitPosClass: 'lg:right-[3.5%] lg:top-[15%] lg:w-[326px]',
      tag: '多源情报',
      telemetry: [
        { label: '在招岗位库', value: activeJobs.toLocaleString(), highlight: true },
        { label: '近 24h 新入库', value: `+${recent24h}` },
        { label: '评分模式', value: '自定义规则打分' },
      ],
      actionHint: '查看多源采岗光谱与企业背调详情',
    },
    {
      id: 'queue',
      title: '投递队列与直聊',
      subtitle: '网申进度轨迹 · Boss直聘 / 智联安全批量沟通',
      metric: `队列 ${queueCount} 项`,
      badgeTone: queueCount > 0 ? 'accent' : 'slate',
      icon: Send,
      beamTo: [262, 438],
      beamCtrl: [425, 395],
      variant: 'satellite',
      orbitPosClass: 'lg:left-[4.5%] lg:bottom-[13%] lg:w-[316px]',
      telemetry: [
        { label: '排队待提交', value: `${queueCount} 项`, highlight: queueCount > 0 },
        { label: '直聊支持', value: 'Boss / 智联' },
        { label: '风控护栏', value: '去重 + 熔断保护' },
      ],
      actionHint: '推进网申状态或发起批量 HR 沟通',
    },
    {
      id: 'inbox',
      title: '消息与引擎中心',
      subtitle: `${llmProviderLabel}${llmModel ? ` · ${llmModel}` : ''}`,
      metric: unreadCount > 0 ? `${unreadCount} 条未读` : '引擎就绪',
      badgeTone: unreadCount > 0 ? 'amber' : 'emerald',
      icon: Bell,
      beamTo: [938, 438],
      beamCtrl: [775, 395],
      variant: 'satellite',
      orbitPosClass: 'lg:right-[4.5%] lg:bottom-[13%] lg:w-[316px]',
      telemetry: [
        { label: '未读简报', value: `${unreadCount} 条`, highlight: unreadCount > 0 },
        { label: '当前模型', value: llmModel || '待配置' },
        { label: '隐私存储', value: '本地 SQLite' },
      ],
      actionHint: '查看每日求职简报与系统提醒流',
    },
    {
      id: 'insights',
      title: '复盘转化长河',
      subtitle: '漏斗瓶颈诊断 · 拒绝词反哺筛选规则',
      metric: '周报洞察',
      badgeTone: 'slate',
      icon: LineChart,
      beamTo: [600, 532],
      beamCtrl: [640, 430],
      variant: 'capsule',
      orbitPosClass: 'lg:left-1/2 lg:bottom-[3%] lg:-translate-x-1/2 lg:w-[310px]',
      popoverDir: 'above',
      telemetry: [
        { label: '活跃岗位池', value: activeJobs.toLocaleString() },
        { label: '推进中队列', value: `${queueCount} 项`, highlight: queueCount > 0 },
        { label: '调优闭环', value: '拒词自动反哺' },
      ],
      actionHint: '查看漏斗转化周报与规则优化建议',
    },
  ]

  const isSpotlightActive = hoveredId !== null

  return (
    <div className="relative flex h-full w-full flex-col justify-between">
      {/* Full-App Spatial Dimming Scrim on Planet Hover (Softly dims entire app except hovered planet) */}
      <AnimatePresence>
        {isSpotlightActive && (
          <motion.div
            key="spatial-spotlight-scrim"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.34, ease: FOCUS_EASE }}
            className="pointer-events-none fixed inset-0 z-30 bg-slate-950/32 backdrop-blur-[2px] dark:bg-black/56"
          />
        )}
      </AnimatePresence>

      {/* Main Full-Viewport Elliptical Galaxy Orbital Stage */}
      <div className="relative mx-auto flex-1 min-h-[540px] w-full max-w-[1320px] px-5 pt-3 pb-2 sm:px-7">
        {/* Precision Tilted Elliptical Galaxy SVG + Dynamic Trajectory Beams (lg+) */}
        <svg
          viewBox="0 0 1200 600"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden h-full w-full lg:block"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <radialGradient id="hubCoreGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
              <stop offset="55%" stopColor="var(--accent)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="orbitStrokeAccent" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.55" />
              <stop offset="50%" stopColor="#FF5E1A" stopOpacity="0.32" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.48" />
            </linearGradient>
          </defs>

          {/* Soft Solar Core Aura */}
          <circle cx="600" cy="300" r="220" fill="url(#hubCoreGlow)" />

          {/* Tilted Multi-Ring Elliptical Galaxy Orbits */}
          <g transform="rotate(-6 600 300)">
            <ellipse
              cx="600"
              cy="300"
              rx="520"
              ry="248"
              fill="none"
              stroke="var(--border-strong)"
              strokeWidth="1.15"
              strokeDasharray="5 7"
              opacity={isSpotlightActive ? 0.35 : 0.72}
              style={{ transition: 'opacity 320ms ease' }}
            />
            <ellipse
              cx="600"
              cy="300"
              rx="388"
              ry="184"
              fill="none"
              stroke="url(#orbitStrokeAccent)"
              strokeWidth="1.25"
              opacity={isSpotlightActive ? 0.4 : 0.75}
              style={{ transition: 'opacity 320ms ease' }}
            />
            <ellipse
              cx="600"
              cy="300"
              rx="238"
              ry="114"
              fill="none"
              stroke="var(--border-subtle)"
              strokeWidth="1"
              opacity={isSpotlightActive ? 0.35 : 0.8}
              style={{ transition: 'opacity 320ms ease' }}
            />
            {/* Orbital Apogee & Perigee Star Nodes */}
            <circle cx="80" cy="300" r="3.5" fill="var(--accent)" opacity="0.55" />
            <circle cx="1120" cy="300" r="3.5" fill="#FF5E1A" opacity="0.55" />
            <circle cx="600" cy="52" r="3" fill="var(--accent)" opacity="0.45" />
            <circle cx="600" cy="548" r="3" fill="var(--accent)" opacity="0.45" />
          </g>

          {/* Subtle Secondary Counter-Tilted Hairline */}
          <g transform="rotate(8 600 300)">
            <ellipse
              cx="600"
              cy="300"
              rx="456"
              ry="205"
              fill="none"
              stroke="var(--border-subtle)"
              strokeWidth="0.9"
              strokeDasharray="2 9"
              opacity={isSpotlightActive ? 0.25 : 0.55}
              style={{ transition: 'opacity 320ms ease' }}
            />
          </g>

          {/* Dynamic Curved Trajectory Beams from Central N1 Core to Each Planet */}
          {planets.map((planet) => {
            const active = hoveredId === planet.id
            const [tx, ty] = planet.beamTo
            const [cx, cy] = planet.beamCtrl
            return (
              <g key={planet.id}>
                <path
                  d={`M 600 300 Q ${cx} ${cy} ${tx} ${ty}`}
                  fill="none"
                  stroke={active ? 'var(--accent)' : 'var(--border-strong)'}
                  strokeWidth={active ? 2.4 : 1}
                  strokeDasharray={active ? undefined : '3 5'}
                  opacity={active ? 0.92 : isSpotlightActive ? 0.14 : 0.42}
                  style={{ transition: 'all 320ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                />
                <circle
                  cx={tx}
                  cy={ty}
                  r={active ? 5 : 2.5}
                  fill={active ? '#FF5E1A' : 'var(--accent)'}
                  opacity={active ? 1 : isSpotlightActive ? 0.15 : 0.45}
                  style={{ transition: 'all 320ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                />
              </g>
            )
          })}
        </svg>

        {/* Central Sculptural N1 Solar Core */}
        <motion.div
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{
            opacity: isSpotlightActive ? 0.55 : 1,
            scale: isSpotlightActive ? 0.97 : 1,
          }}
          transition={FOCUS_SPRING}
          className="relative z-20 mx-auto mb-5 flex w-fit flex-col items-center lg:absolute lg:left-1/2 lg:top-1/2 lg:mb-0 lg:-translate-x-1/2 lg:-translate-y-1/2"
        >
          <div className="group relative flex flex-col items-center rounded-[30px] border border-[var(--border-strong)] bg-[var(--bg-surface)]/92 px-7 py-5 text-center shadow-[0_24px_64px_-22px_rgba(15,23,42,0.22)] backdrop-blur-2xl">
            <div className="pointer-events-none absolute -inset-[1px] rounded-[30px] border border-white/30 dark:border-white/10" />
            <div className="relative flex items-center justify-center">
              <div className="absolute -inset-2.5 rounded-3xl bg-[var(--accent)]/12 blur-lg transition-opacity group-hover:opacity-100" />
              <RibbonLogo size={62} floating />
            </div>
            <h1 className="mt-3 text-[19px] font-extrabold tracking-[0.06em] text-[var(--text-primary)]">
              下一站 · Nexstep
            </h1>
            <p className="mt-0.5 text-[10.5px] font-semibold tracking-[0.2em] text-[var(--text-muted)] uppercase">
              Spatial Career Orbit
            </p>
            <div className="mt-3 flex items-center gap-2">
              <StatusBadge tone={pendingCount > 0 ? 'amber' : 'emerald'} pulse={pendingCount > 0}>
                {pendingCount > 0 ? `待审 ${pendingCount} 项` : '本地引擎就绪'}
              </StatusBadge>
              <button
                type="button"
                title="系统与规则设置"
                onClick={() => onSelectModule('settings')}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent)]"
              >
                <Settings strokeWidth={1.8} className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </motion.div>

        {/* 6 Orbital Planet Stations (True Curved Ellipse on lg+, Clean Grid on Mobile) */}
        <div className="relative grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:absolute lg:inset-0 lg:block">
          {planets.map((planet, index) => {
            const Icon = planet.icon
            const isHovered = hoveredId === planet.id
            const isDimmed = isSpotlightActive && !isHovered
            const isHero = planet.variant === 'hero'
            const isCapsule = planet.variant === 'capsule'

            return (
              <motion.button
                key={planet.id}
                type="button"
                initial={{ opacity: 0, y: 12, scale: 0.96 }}
                animate={{
                  opacity: isDimmed ? 0.36 : 1,
                  y: isHovered ? -4 : 0,
                  scale: isHovered ? 1.04 : isDimmed ? 0.975 : 1,
                }}
                transition={
                  isSpotlightActive
                    ? FOCUS_SPRING
                    : { ...MORPH_SPRING, delay: 0.04 * index }
                }
                onMouseEnter={() => setHoveredId(planet.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === planet.id ? null : prev))}
                onFocus={() => setHoveredId(planet.id)}
                onBlur={() => setHoveredId((prev) => (prev === planet.id ? null : prev))}
                onClick={() => onSelectModule(planet.id)}
                className={cn(
                  'group relative w-full cursor-pointer text-left lg:absolute',
                  planet.orbitPosClass,
                  isHovered ? 'z-40' : 'z-10',
                  isCapsule
                    ? 'rounded-[26px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/88 px-5 py-3 shadow-[0_14px_34px_-16px_rgba(15,23,42,0.16)] backdrop-blur-xl'
                    : isHero
                      ? 'rounded-[24px] border border-[var(--border-strong)] bg-[var(--bg-surface)]/92 p-5 shadow-[0_20px_46px_-20px_rgba(15,23,42,0.18)] backdrop-blur-2xl'
                      : 'rounded-[22px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/86 px-5 py-4 shadow-[0_16px_38px_-18px_rgba(15,23,42,0.15)] backdrop-blur-xl',
                  isHovered &&
                    'border-[var(--accent)] bg-[var(--bg-surface)] ring-2 ring-[var(--accent)]/35 shadow-[0_30px_76px_-18px_rgba(15,23,42,0.34),0_0_0_1px_rgba(255,255,255,0.45)_inset]',
                )}
              >
                {isCapsule ? (
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div
                          className={cn(
                            'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] transition-transform duration-300',
                            isHovered && 'scale-105',
                          )}
                        >
                          <Icon strokeWidth={1.8} className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[14px] font-bold text-[var(--text-primary)]">
                              {planet.title}
                            </span>
                          </div>
                          <p className="truncate text-[11px] text-[var(--text-secondary)]">{planet.subtitle}</p>
                        </div>
                      </div>
                      <ArrowUpRight
                        strokeWidth={1.8}
                        className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)]"
                      />
                    </div>

                    {/* Smoothly Expanding Live Telemetry Drawer on Hover */}
                    <AnimatePresence initial={false}>
                      {isHovered && (
                        <motion.div
                          key={`${planet.id}-capsule-telemetry`}
                          initial={{ opacity: 0, height: 0, marginTop: 0 }}
                          animate={{ opacity: 1, height: 'auto', marginTop: 12 }}
                          exit={{ opacity: 0, height: 0, marginTop: 0 }}
                          transition={{ duration: 0.28, ease: FOCUS_EASE }}
                          className="overflow-hidden"
                        >
                          <div className="grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                            {planet.telemetry.map((item) => (
                              <div
                                key={item.label}
                                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)]/90 px-2.5 py-1.5"
                              >
                                <div className="text-[10px] text-[var(--text-muted)]">{item.label}</div>
                                <div
                                  className={cn(
                                    'mt-0.5 truncate font-mono text-[12px] font-bold',
                                    item.highlight ? 'text-[#FF5E1A]' : 'text-[var(--text-primary)]',
                                  )}
                                >
                                  {item.value}
                                </div>
                              </div>
                            ))}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={cn(
                            'flex items-center justify-center rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] transition-transform duration-300',
                            isHero ? 'h-11 w-11' : 'h-9 w-9',
                            isHovered && 'scale-105',
                          )}
                        >
                          <Icon strokeWidth={1.8} className={isHero ? 'h-5 w-5' : 'h-4 w-4'} />
                        </div>
                        {planet.tag && (
                          <span className="rounded-full bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10px] font-semibold tracking-wide text-[var(--text-secondary)]">
                            {planet.tag}
                          </span>
                        )}
                      </div>
                      <StatusBadge tone={planet.badgeTone}>{planet.metric}</StatusBadge>
                    </div>

                    <div className="mt-3.5 flex items-center justify-between gap-2">
                      <h2
                        className={cn(
                          'font-bold tracking-tight text-[var(--text-primary)]',
                          isHero ? 'text-[16px]' : 'text-[15px]',
                        )}
                      >
                        {planet.title}
                      </h2>
                      <ArrowUpRight
                        strokeWidth={1.8}
                        className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)]"
                      />
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">{planet.subtitle}</p>

                    {/* Smoothly Expanding Live Key-Data Spotlight Drawer on Hover */}
                    <AnimatePresence initial={false}>
                      {isHovered && (
                        <motion.div
                          key={`${planet.id}-telemetry`}
                          initial={{ opacity: 0, height: 0, marginTop: 0 }}
                          animate={{ opacity: 1, height: 'auto', marginTop: 12 }}
                          exit={{ opacity: 0, height: 0, marginTop: 0 }}
                          transition={{ duration: 0.3, ease: FOCUS_EASE }}
                          className="overflow-hidden"
                        >
                          <div className="grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-3">
                            {planet.telemetry.map((item) => (
                              <div
                                key={item.label}
                                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)]/95 px-2.5 py-2"
                              >
                                <div className="truncate text-[10px] text-[var(--text-muted)]">{item.label}</div>
                                <div
                                  className={cn(
                                    'mt-0.5 truncate font-mono text-[12px] font-bold',
                                    item.highlight ? 'text-[#FF5E1A]' : 'text-[var(--text-primary)]',
                                  )}
                                >
                                  {item.value}
                                </div>
                              </div>
                            ))}
                          </div>
                          <div className="mt-2.5 flex items-center justify-between text-[11px] font-medium text-[var(--accent)]">
                            <span>{planet.actionHint}</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </>
                )}
              </motion.button>
            )
          })}
        </div>
      </div>

      {/* Flush Edge-to-Edge Bottom Spatial Telemetry Dock (Anchored to the very bottom of the App) */}
      <motion.footer
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: isSpotlightActive ? 0.5 : 1, y: 0 }}
        transition={{ duration: 0.28, ease: FOCUS_EASE }}
        className="relative z-20 flex w-full shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/84 px-6 py-3 backdrop-blur-2xl"
      >
        {/* Interactive 4-Step Live Pipeline Strip */}
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="mr-1 inline-flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
            实时求职轨
          </span>
          <button
            type="button"
            onClick={() => onSelectModule('data')}
            className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-2.5 py-1 text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
          >
            在招 <strong className="font-mono">{activeJobs.toLocaleString()}</strong>
          </button>
          <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <button
            type="button"
            onClick={() => onSelectModule('review')}
            className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-2.5 py-1 text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
          >
            待审 <strong className="font-mono text-[#FF5E1A]">{pendingCount}</strong>
          </button>
          <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <button
            type="button"
            onClick={() => onSelectModule('queue')}
            className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-2.5 py-1 text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
          >
            队列 <strong className="font-mono">{queueCount}</strong>
          </button>
          <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <button
            type="button"
            onClick={() => onSelectModule('settings')}
            className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-2.5 py-1 text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
          >
            {llmProviderLabel}
            {llmModel ? ` · ${llmModel}` : ''}
          </button>
        </div>

        {/* Direct Quick Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onSelectModule('settings')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)]"
          >
            <Settings className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            偏好与筛选规则
          </button>
          <button
            type="button"
            onClick={() => onSelectModule(pendingCount > 0 ? 'review' : 'today')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-1.5 text-[12px] font-semibold text-white shadow-sm transition-opacity hover:opacity-92"
          >
            {pendingCount > 0 ? '立即进入审阅台' : '进入今日脉络'}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </motion.footer>
    </div>
  )
}
