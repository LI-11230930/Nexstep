import { CheckCircle2 } from 'lucide-react'
import {
  PALETTE_OPTIONS,
  SPLASH_CUSTOM_PRESETS,
  deriveSyncSplashTheme,
  type SplashThemeConfig,
  type StudioFontScale,
  type StudioPalette,
  type StudioTheme,
} from '../../lib/palettes'
import { cn } from '../../lib/utils'

interface AppearanceSettingsPanelProps {
  theme: StudioTheme
  onThemeChange: (next: StudioTheme) => void
  palette: StudioPalette
  onPaletteChange?: (next: StudioPalette) => void
  fontScale?: StudioFontScale
  onFontScaleChange?: (next: StudioFontScale) => void
  splashCfg: SplashThemeConfig
  updateSplashCfg: (next: SplashThemeConfig, toastText?: string) => void
}

export function AppearanceSettingsPanel({
  theme,
  onThemeChange,
  palette,
  onPaletteChange,
  fontScale = 'normal',
  onFontScaleChange,
  splashCfg,
  updateSplashCfg,
}: AppearanceSettingsPanelProps) {

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">空间毛玻璃明暗极性与配色矩阵</h2>
        <p className="text-[12px] text-[var(--text-secondary)]">
          支持深浅双极性 × 4 套高对比克制色板实时折射切换，立即持久化至本地偏好
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onThemeChange('light')}
          className={cn(
            'cursor-pointer rounded-2xl border bg-[#EEF4FB] p-4 text-left text-[#0F172A]',
            theme === 'light' ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/30' : 'border-slate-300',
          )}
        >
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold">浅色制图空间</span>
            {theme === 'light' && <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" />}
          </div>
          <p className="mt-1 text-[11.5px] text-[#475569]">透亮 3 阶磨砂玻璃 + 顶部 1px 镜面内高光</p>
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-slate-900/10 bg-white/85 p-2.5">
            <span className="h-2.5 w-10 rounded-full bg-[#1E5FE8]" />
            <span className="h-2.5 w-6 rounded-full bg-[#161B24]" />
            <span className="h-2.5 w-4 rounded-full bg-[#FF8A00]" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onThemeChange('dark')}
          className={cn(
            'cursor-pointer rounded-2xl border bg-[#0B101B] p-4 text-left text-[#F1F5F9]',
            theme === 'dark' ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/30' : 'border-white/15',
          )}
        >
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold">深色矿石空间</span>
            {theme === 'dark' && <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" />}
          </div>
          <p className="mt-1 text-[11.5px] text-[#94A3B8]">沉稳深邃石墨玻璃 + 柔和光场折射景深</p>
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-white/10 bg-[#141B2B] p-2.5">
            <span className="h-2.5 w-10 rounded-full bg-[#4F8BFF]" />
            <span className="h-2.5 w-6 rounded-full bg-[#10B981]" />
            <span className="h-2.5 w-4 rounded-full bg-[#FF9F2E]" />
          </div>
        </button>
      </div>

      {onPaletteChange && (
        <div className="space-y-2.5">
          <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">空间色系搭配方案</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {PALETTE_OPTIONS.map((opt) => {
              const active = palette === opt.id
              const dots = theme === 'dark' ? opt.swatchesDark : opt.swatchesLight
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onPaletteChange(opt.id)}
                  className={cn(
                    'flex cursor-pointer items-center justify-between rounded-2xl border px-4 py-3 text-left transition-colors',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/30'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-1)] hover:border-[var(--border-strong)]',
                  )}
                >
                  <div className="min-w-0 pr-3">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">{opt.name}</span>
                      {active && <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent)]" />}
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--text-secondary)]">{opt.subtitle}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                    {dots.map((hex, idx) => (
                      <span key={idx} className="h-3 w-3 rounded-full ring-1 ring-black/10" style={{ backgroundColor: hex }} />
                    ))}
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {onFontScaleChange && (
        <div className="space-y-2.5">
          <div>
            <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">界面字号与阅读关怀（可选）</h3>
            <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
              默认采用标准紧凑字号；开启「舒心大字」可放大全局界面文字，不影响 A4 简历 PDF 导出排版尺寸
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(
              [
                ['normal', '标准视图（默认 100%）', '信息密度均衡，适合常规桌面浏览'],
                ['large', '舒心大字模式（116%）', '全局字号适度放大，长时间审阅更护眼'],
              ] as const
            ).map(([id, label, desc]) => {
              const active = fontScale === id
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onFontScaleChange(id)}
                  className={cn(
                    'flex cursor-pointer items-center justify-between rounded-2xl border px-4 py-3 text-left transition-colors',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/30'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-1)] hover:border-[var(--border-strong)]',
                  )}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">{label}</span>
                      {active && <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent)]" />}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{desc}</p>
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              开屏动画背景配色（方案 C · 瑞士极简光感）
            </h3>
            <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
              下次启动桌面端时生效，支持与当前外观主题联动或自主搭配颜色
            </p>
          </div>
          <label className="inline-flex cursor-pointer select-none items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={splashCfg.mode === 'sync'}
              onChange={(e) => {
                if (e.target.checked) {
                  updateSplashCfg(deriveSyncSplashTheme(theme, palette), '开屏背景已设为与软件内部外观配色一致')
                } else {
                  updateSplashCfg({ ...splashCfg, mode: 'custom' }, '已切换为自主搭配开屏背景颜色')
                }
              }}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span>与软件内部配色保持一致</span>
          </label>
        </div>

        <div
          className="relative flex items-center justify-between overflow-hidden rounded-xl border border-[var(--border-subtle)] px-5 py-4"
          style={{
            background: `radial-gradient(circle at 40% 35%, ${splashCfg.bgStart} 0%, ${splashCfg.bgEnd} 100%)`,
            color: splashCfg.textMode === 'light' ? '#F8FAFC' : '#0F172A',
          }}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#121317] text-[13px] font-black text-white shadow-sm">
              N<span className="ml-0.5 inline-block h-1.5 w-1.5 rounded-full bg-[#FF5E1A]" />
            </div>
            <div>
              <div className="text-[14px] font-bold tracking-wider">下一站 · Nexstep</div>
              <div className="text-[10.5px]" style={{ color: splashCfg.textMode === 'light' ? '#94A3B8' : '#64748B' }}>
                100% 本地 SQLite 隐私优先 · 方案 C 开屏预览
              </div>
            </div>
          </div>
          <span
            className="rounded-full px-2.5 py-1 text-[10.5px] font-medium"
            style={{ backgroundColor: splashCfg.textMode === 'light' ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.06)' }}
          >
            {splashCfg.mode === 'sync' ? '已自动同步当前主题' : '自定义配色'}
          </span>
          <div
            className="absolute inset-x-0 bottom-0 h-[3px]"
            style={{ background: `linear-gradient(90deg, ${splashCfg.accent}, #FF5E1A)` }}
          />
        </div>

        {splashCfg.mode === 'custom' && (
          <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">推荐搭配：</span>
              {SPLASH_CUSTOM_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    updateSplashCfg(
                      { mode: 'custom', bgStart: preset.bgStart, bgEnd: preset.bgEnd, accent: preset.accent, textMode: preset.textMode },
                      `已应用开屏配色「${preset.name}」`,
                    )
                  }
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-2.5 py-1 text-[11.5px] text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                >
                  <span
                    className="h-3 w-3 rounded-full ring-1 ring-black/15"
                    style={{ background: `linear-gradient(135deg, ${preset.bgStart}, ${preset.bgEnd})` }}
                  />
                  {preset.name}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  ['中心背景色', 'bgStart'],
                  ['边缘渐变色', 'bgEnd'],
                  ['光条点缀色', 'accent'],
                ] as const
              ).map(([label, key]) => (
                <label key={key} className="flex flex-col gap-1 text-[11.5px] text-[var(--text-secondary)]">
                  <span>{label}</span>
                  <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-2 py-1">
                    <input
                      type="color"
                      value={splashCfg[key]}
                      onChange={(e) => updateSplashCfg({ ...splashCfg, mode: 'custom', [key]: e.target.value })}
                      className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                    />
                    <span className="font-mono text-[11px] text-[var(--text-primary)]">{splashCfg[key]}</span>
                  </div>
                </label>
              ))}
              <label className="flex flex-col gap-1 text-[11.5px] text-[var(--text-secondary)]">
                <span>文字对比极性</span>
                <select
                  value={splashCfg.textMode}
                  onChange={(e) =>
                    updateSplashCfg({ ...splashCfg, mode: 'custom', textMode: e.target.value === 'light' ? 'light' : 'dark' })
                  }
                  className="h-[30px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-2 text-[11.5px] text-[var(--text-primary)] outline-none"
                >
                  <option value="dark">深色文字（浅背景）</option>
                  <option value="light">浅色文字（深背景）</option>
                </select>
              </label>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
