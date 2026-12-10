import { useMemo, useRef, useState } from 'react'
import type { NavTab } from './ui/CommandPalette'
import { cn } from '../lib/utils'
import { Badge } from './ui/Badge'

export interface HubMetrics {
  reviewCount: number
  topScore: number
  topCompany: string
  activeJobs: number
  recent24h: number
  uniqueCompanies: number
  trendPoints: number[]
  queueCount: number
  queueBreakdown: { todo: number; submitted: number; exam: number; interview: number }
  convRate: number
  alertCount: number
  unreadCount: number
  modelLabel: string
}

interface AstrolabeHubProps {
  metrics: HubMetrics
  sinking: boolean
  rising: boolean
  onEnterModule: (tab: NavTab) => void
}

export function AstrolabeHub({ metrics, sinking, rising, onEnterModule }: AstrolabeHubProps) {
  const [hovered, setHovered] = useState<NavTab | null>(null)
  const [pressed, setPressed] = useState<NavTab | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)

  const telemetry = useMemo(() => {
    switch (hovered) {
      case 'review':
        return {
          kicker: '01 · 审阅台',
          title: '待审投递包',
          metric: `${metrics.reviewCount} 份`,
          sub: metrics.topCompany ? `最高 ${metrics.topScore} 分 · ${metrics.topCompany}` : '完整 JD 与 A4 灯箱审阅',
        }
      case 'data':
        return {
          kicker: '02 · 数据全景',
          title: '全库信号监测',
          metric: `${metrics.activeJobs} 在招`,
          sub: `覆盖 ${metrics.uniqueCompanies} 家企业 · 近 24h +${metrics.recent24h}`,
        }
      case 'queue':
        return {
          kicker: '03 · 投递管线',
          title: '网申旅程轨',
          metric: `${metrics.queueCount} 项`,
          sub: `待投 ${metrics.queueBreakdown.todo} · 已投 ${metrics.queueBreakdown.submitted} · 笔试 ${metrics.queueBreakdown.exam} · 面试 ${metrics.queueBreakdown.interview}`,
        }
      case 'insights':
        return {
          kicker: '04 · 复盘洞察',
          title: '近 7 日转化',
          metric: `${metrics.convRate.toFixed(1)}%`,
          sub: `${metrics.alertCount} 条临期预警 · 排除词调优`,
        }
      case 'inbox':
        return {
          kicker: '05 · 消息中心',
          title: '实时信号流',
          metric: `${metrics.unreadCount} 未读`,
          sub: '桌面弹窗与每日简报回执',
        }
      case 'settings':
        return {
          kicker: '06 · 系统设置',
          title: '本地仪器舱',
          metric: '已就绪',
          sub: metrics.modelLabel || '本地 YAML 与 .env 隔离生效',
        }
      default:
        return {
          kicker: 'ASTROLABE · HUB',
          title: '求职空间中枢',
          metric: metrics.topScore > 0 ? `${metrics.topScore} 分` : `${metrics.activeJobs} 岗`,
          sub: `${metrics.reviewCount} 待审 · ${metrics.activeJobs} 在招 · ${metrics.queueCount} 推进`,
        }
    }
  }, [hovered, metrics])

  const trendPolyline = useMemo(() => {
    const pts = metrics.trendPoints.length >= 2 ? metrics.trendPoints : [2, 4, 3, 6, 5, 8]
    const min = Math.min(...pts)
    const max = Math.max(...pts) || 1
    const span = max - min || 1
    return pts
      .map((v, i) => {
        const x = 2 + (i / (pts.length - 1)) * 74
        const y = 21 - ((v - min) / span) * 18
        return `${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ')
  }, [metrics.trendPoints])

  const tickMarks = useMemo(() => {
    const items: { x1: number; y1: number; x2: number; y2: number; major: boolean }[] = []
    for (let deg = 0; deg < 360; deg += 15) {
      const rad = (deg * Math.PI) / 180
      const major = deg % 90 === 0
      const rIn = major ? 0.96 : 0.982
      const rOut = 1.015
      items.push({
        x1: 600 + Math.cos(rad) * 510 * rIn,
        y1: 360 + Math.sin(rad) * 290 * rIn,
        x2: 600 + Math.cos(rad) * 510 * rOut,
        y2: 360 + Math.sin(rad) * 290 * rOut,
        major,
      })
    }
    return items
  }, [])

  const handleNodeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    el.style.setProperty('--mx', `${x}px`)
    el.style.setProperty('--my', `${y}px`)
    const dx = (x / rect.width - 0.5) * 10
    const dy = (y / rect.height - 0.5) * 8
    el.style.setProperty('--mag-x', `${dx.toFixed(1)}px`)
    el.style.setProperty('--mag-y', `${dy.toFixed(1)}px`)
  }

  const handleNodeLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    el.style.removeProperty('--mag-x')
    el.style.removeProperty('--mag-y')
    setHovered((prev) => (prev === el.dataset.module ? null : prev))
  }

  const handleStageMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!svgRef.current) return
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width - 0.5) * 8
    const py = ((e.clientY - r.top) / r.height - 0.5) * 6
    svgRef.current.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`
  }

  const triggerEnter = (tab: NavTab) => {
    setPressed(tab)
    onEnterModule(tab)
  }

  const arcs: { id: NavTab; d: string }[] = [
    { id: 'review', d: 'M 600,360 C 440,260 320,210 230,130' },
    { id: 'data', d: 'M 600,360 C 760,260 880,210 970,130' },
    { id: 'queue', d: 'M 600,360 C 430,360 310,355 180,355' },
    { id: 'insights', d: 'M 600,360 C 770,360 890,355 1020,355' },
    { id: 'inbox', d: 'M 600,360 C 480,470 390,530 290,595' },
    { id: 'settings', d: 'M 600,360 C 720,470 810,530 910,595' },
  ]

  const motionClass = () =>
    cn(sinking && 'is-sinking', rising && 'hub-rising')
  const riseStyle = (idx: number) =>
    rising ? { animationDelay: `${idx * 28}ms` } : undefined

  return (
    <section
      onPointerMove={handleStageMove}
      className={cn(
        'astrolabe-stage relative mx-auto flex h-full w-full max-w-[1220px] max-h-[760px] items-center justify-center',
        hovered && 'has-hover',
      )}
    >
      {/* Full-Canvas Dual-Adaptive Astrolabe Drafting SVG */}
      <svg
        ref={svgRef}
        className={cn(
          'pointer-events-none absolute inset-0 h-full w-full transition-transform duration-300 ease-out',
          sinking && 'is-sinking',
        )}
        viewBox="0 0 1200 720"
        preserveAspectRatio="xMidYMid meet"
      >
        <ellipse cx="600" cy="360" rx="510" ry="290" fill="none" stroke="var(--orbit-stroke)" strokeWidth="1.3" />
        <ellipse
          cx="600"
          cy="360"
          rx="370"
          ry="215"
          fill="none"
          stroke="var(--orbit-stroke)"
          strokeWidth="1.2"
          strokeDasharray="4 6"
        />
        <ellipse cx="600" cy="360" rx="220" ry="138" fill="none" stroke="var(--orbit-stroke-inner)" strokeWidth="1.35" />

        {/* Engraved 15-deg orbital tick marks */}
        {tickMarks.map((t, i) => (
          <line
            key={i}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke="var(--orbit-tick)"
            strokeWidth={t.major ? '1.6' : '1'}
          />
        ))}

        {/* Crosshair Axes */}
        <line x1="600" y1="36" x2="600" y2="684" stroke="var(--orbit-stroke)" strokeWidth="1" />
        <line x1="56" y1="360" x2="1144" y2="360" stroke="var(--orbit-stroke)" strokeWidth="1" />

        {/* 6 Curved Bezier Orbital Arcs */}
        {arcs.map((a) => {
          const active = hovered === a.id
          return (
            <path
              key={a.id}
              d={a.d}
              fill="none"
              stroke={active ? 'var(--orbit-arc-active)' : 'var(--orbit-arc-idle)'}
              strokeWidth={active ? '2.2' : '1.25'}
              opacity={hovered && !active ? 0.32 : 1}
              className="transition-all duration-200"
            />
          )
        })}
      </svg>

      {/* Central Telemetry Core */}
      <div
        className={cn(
          'glass-dock relative z-10 flex h-[214px] w-[214px] flex-col items-center justify-center rounded-full border p-5 text-center transition-all duration-200',
          hovered
            ? 'scale-[1.03] border-[var(--accent-border)]'
            : 'border-[var(--border-strong)]',
          sinking && 'is-sinking',
          rising && 'hub-rising',
        )}
        style={{
          boxShadow: '0 0 0 12px rgba(104, 123, 184, 0.04), var(--node-shadow)',
        }}
      >
        <svg className="core-spin-ring pointer-events-none absolute -inset-[10px] h-[calc(100%+20px)] w-[calc(100%+20px)]" viewBox="0 0 240 240">
          <circle cx="120" cy="120" r="114" fill="none" stroke="var(--orbit-tick)" strokeWidth="1.2" strokeDasharray="2 8" />
          <circle cx="120" cy="120" r="106" fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeDasharray="145 520" strokeLinecap="round" opacity="0.72" />
          <circle cx="120" cy="120" r="106" fill="none" stroke="var(--emerald)" strokeWidth="2.2" strokeDasharray="95 570" strokeDashoffset="-165" strokeLinecap="round" opacity="0.72" />
        </svg>
        <div className="font-mono-num text-[10.5px] uppercase tracking-[0.08em] text-[var(--text-muted)]">
          {telemetry.kicker}
        </div>
        <div className="mt-1.5 text-[15px] font-semibold text-[var(--text-primary)]">{telemetry.title}</div>
        <div className="font-mono-num mt-1 text-[26px] font-semibold tracking-[-0.025em] text-[var(--accent)]">
          {telemetry.metric}
        </div>
        <div className="mt-1 line-clamp-2 text-[11px] leading-snug text-[var(--text-secondary)]">
          {telemetry.sub}
        </div>
      </div>

      {/* Satellite 01: Review Lightbox */}
      <div
        role="button"
        tabIndex={0}
        data-module="review"
        onPointerEnter={() => setHovered('review')}
        onPointerMove={handleNodeMove}
        onPointerLeave={handleNodeLeave}
        onClick={() => triggerEnter('review')}
        onKeyDown={(e) => e.key === 'Enter' && triggerEnter('review')}
        style={riseStyle(0)}
        className={cn(
          'astrolabe-node left-[5%] top-[6%] z-10 w-[308px] px-[19px] py-[17px]',
          hovered === 'review' && 'is-hovered',
          pressed === 'review' && 'is-pressed',
          motionClass(),
        )}
      >
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="font-mono-num">01 · 核心审阅</span>
          <Badge tone="signal">{metrics.topScore > 0 ? `最高 ${metrics.topScore} 分` : '灯箱审阅'}</Badge>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[15.5px] font-semibold tracking-tight text-[var(--text-primary)]">审阅台</span>
          <span className="font-mono-num text-[18px] font-semibold text-[var(--text-primary)]">
            {metrics.reviewCount} 份待审
          </span>
        </div>
        <div className="mt-1.5 text-[11.5px] leading-snug text-[var(--text-secondary)]">
          策展式 A4 简历灯箱、完整 JD 对照与胶片切岗
        </div>
      </div>

      {/* Satellite 02: Data Spectrum */}
      <div
        role="button"
        tabIndex={0}
        data-module="data"
        onPointerEnter={() => setHovered('data')}
        onPointerMove={handleNodeMove}
        onPointerLeave={handleNodeLeave}
        onClick={() => triggerEnter('data')}
        onKeyDown={(e) => e.key === 'Enter' && triggerEnter('data')}
        style={riseStyle(1)}
        className={cn(
          'astrolabe-node right-[5%] top-[6%] z-10 w-[308px] px-[19px] py-[17px]',
          hovered === 'data' && 'is-hovered',
          pressed === 'data' && 'is-pressed',
          motionClass(),
        )}
      >
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="font-mono-num">02 · 信号全景</span>
          <Badge tone="pass">近 24h +{metrics.recent24h}</Badge>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[15.5px] font-semibold tracking-tight text-[var(--text-primary)]">数据全景</span>
          <span className="font-mono-num text-[18px] font-semibold text-[var(--text-primary)]">
            {metrics.activeJobs} 在招
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="text-[11.5px] text-[var(--text-secondary)]">多源信号光谱与工商背调</span>
          <svg width="78" height="24" viewBox="0 0 78 24" className="shrink-0">
            <polyline
              fill="none"
              stroke="var(--emerald)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={trendPolyline}
            />
          </svg>
        </div>
      </div>

      {/* Satellite 03: Queue Journey Tracks */}
      <div
        role="button"
        tabIndex={0}
        data-module="queue"
        onPointerEnter={() => setHovered('queue')}
        onPointerMove={handleNodeMove}
        onPointerLeave={handleNodeLeave}
        onClick={() => triggerEnter('queue')}
        onKeyDown={(e) => e.key === 'Enter' && triggerEnter('queue')}
        style={riseStyle(2)}
        className={cn(
          'astrolabe-node left-[2%] top-[41%] z-10 w-[284px] px-[17px] py-[15px]',
          hovered === 'queue' && 'is-hovered',
          pressed === 'queue' && 'is-pressed',
          motionClass(),
        )}
      >
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="font-mono-num">03 · 进度旅程</span>
          <Badge tone="pass">面试 {metrics.queueBreakdown.interview} 项</Badge>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[15.5px] font-semibold tracking-tight text-[var(--text-primary)]">投递管线</span>
          <span className="font-mono-num text-[18px] font-semibold text-[var(--text-primary)]">
            {metrics.queueCount} 推进中
          </span>
        </div>
        <div className="mt-2.5 flex h-1.5 w-full gap-1 overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
          <span className="flex-1 rounded-full bg-[var(--text-muted)] opacity-75" />
          <span className="flex-1 rounded-full bg-[var(--info)]" />
          <span className="flex-1 rounded-full bg-[var(--amber)]" />
          <span className="flex-1 rounded-full bg-[var(--emerald)]" />
        </div>
      </div>

      {/* Satellite 04: Insights Conversion River */}
      <div
        role="button"
        tabIndex={0}
        data-module="insights"
        onPointerEnter={() => setHovered('insights')}
        onPointerMove={handleNodeMove}
        onPointerLeave={handleNodeLeave}
        onClick={() => triggerEnter('insights')}
        onKeyDown={(e) => e.key === 'Enter' && triggerEnter('insights')}
        style={riseStyle(3)}
        className={cn(
          'astrolabe-node right-[2%] top-[41%] z-10 w-[284px] px-[17px] py-[15px]',
          hovered === 'insights' && 'is-hovered',
          pressed === 'insights' && 'is-pressed',
          motionClass(),
        )}
      >
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="font-mono-num">04 · 策略调优</span>
          <Badge tone={metrics.alertCount > 0 ? 'warn' : 'pass'}>{metrics.alertCount} 条预警</Badge>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[15.5px] font-semibold tracking-tight text-[var(--text-primary)]">复盘洞察</span>
          <span className="font-mono-num text-[18px] font-semibold text-[var(--text-primary)]">
            {metrics.convRate.toFixed(1)}%
          </span>
        </div>
        <div className="mt-1.5 text-[11.5px] leading-snug text-[var(--text-secondary)]">
          横向转化长河与排除词磁吸调优
        </div>
      </div>

      {/* Satellite 05: Inbox Signal Stream */}
      <div
        role="button"
        tabIndex={0}
        data-module="inbox"
        onPointerEnter={() => setHovered('inbox')}
        onPointerMove={handleNodeMove}
        onPointerLeave={handleNodeLeave}
        onClick={() => triggerEnter('inbox')}
        onKeyDown={(e) => e.key === 'Enter' && triggerEnter('inbox')}
        style={riseStyle(4)}
        className={cn(
          'astrolabe-node bottom-[6%] left-[12%] z-10 w-[256px] !rounded-2xl px-4 py-3.5',
          hovered === 'inbox' && 'is-hovered',
          pressed === 'inbox' && 'is-pressed',
          motionClass(),
        )}
      >
        <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="font-mono-num">05 · 通知</span>
          <Badge tone="signal">每日简报</Badge>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">消息中心</span>
          <span className="font-mono-num text-[17px] font-semibold text-[var(--text-primary)]">
            {metrics.unreadCount} 未读
          </span>
        </div>
      </div>

      {/* Satellite 06: Settings Instrument Console */}
      <div
        role="button"
        tabIndex={0}
        data-module="settings"
        onPointerEnter={() => setHovered('settings')}
        onPointerMove={handleNodeMove}
        onPointerLeave={handleNodeLeave}
        onClick={() => triggerEnter('settings')}
        onKeyDown={(e) => e.key === 'Enter' && triggerEnter('settings')}
        style={riseStyle(5)}
        className={cn(
          'astrolabe-node bottom-[6%] right-[12%] z-10 w-[256px] !rounded-2xl px-4 py-3.5',
          hovered === 'settings' && 'is-hovered',
          pressed === 'settings' && 'is-pressed',
          motionClass(),
        )}
      >
        <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="font-mono-num">06 · 仪器舱</span>
          <Badge tone="neutral">本地隔离</Badge>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">系统设置</span>
          <span className="font-mono-num text-[13.5px] font-semibold text-[var(--emerald)]">已就绪</span>
        </div>
      </div>
    </section>
  )
}
