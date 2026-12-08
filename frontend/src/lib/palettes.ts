export type StudioTheme = 'light' | 'dark'
export type StudioPalette = 'cobalt' | 'emerald' | 'amber' | 'graphite'
export type StudioFontScale = 'normal' | 'large'

export const FONT_SCALE_STORAGE_KEY = 'nexstep_font_scale'

export function loadFontScale(): StudioFontScale {
  try {
    return localStorage.getItem(FONT_SCALE_STORAGE_KEY) === 'large' ? 'large' : 'normal'
  } catch {
    return 'normal'
  }
}

export function saveFontScale(scale: StudioFontScale): void {
  try {
    localStorage.setItem(FONT_SCALE_STORAGE_KEY, scale)
  } catch {
    // ignore storage errors
  }
}

export interface PaletteMeta {
  id: StudioPalette
  name: string
  subtitle: string
  swatchesLight: [string, string, string]
  swatchesDark: [string, string, string]
  petalsLight: {
    skyInner: string
    skyMid: string
    skyOuter: string
    deepStart: string
    deepMid: string
    deepEnd: string
    midStart: string
    midEnd: string
    rimStart: string
    halo: string
  }
  petalsDark: {
    skyInner: string
    skyMid: string
    skyOuter: string
    deepStart: string
    deepMid: string
    deepEnd: string
    midStart: string
    midEnd: string
    rimStart: string
    halo: string
  }
}

export const PALETTE_OPTIONS: PaletteMeta[] = [
  {
    id: 'cobalt',
    name: '钴蓝 · 空间极光',
    subtitle: '冷银光场 + 钴蓝花瓣折射 · 清晰克制',
    swatchesLight: ['#1E5FE8', '#161B24', '#FF8A00'],
    swatchesDark: ['#4F8BFF', '#161D2C', '#FF9F2E'],
    petalsLight: {
      skyInner: '#DFEAFA',
      skyMid: '#CAD9EC',
      skyOuter: '#BDCDE2',
      deepStart: '#2F88FF',
      deepMid: '#1255DC',
      deepEnd: '#082E8A',
      midStart: '#66B3FF',
      midEnd: '#0D3EA8',
      rimStart: '#9BD2FF',
      halo: '#89BFFF',
    },
    petalsDark: {
      skyInner: '#131D30',
      skyMid: '#0B111E',
      skyOuter: '#070A12',
      deepStart: '#2563EB',
      deepMid: '#153E9A',
      deepEnd: '#091E52',
      midStart: '#3B82F6',
      midEnd: '#0F2E75',
      rimStart: '#60A5FA',
      halo: '#1D4ED8',
    },
  },
  {
    id: 'emerald',
    name: '松石 · 矿物翡翠',
    subtitle: '清透薄雾 + 深林松石折射 · 沉静舒缓',
    swatchesLight: ['#0D9488', '#13201E', '#D97706'],
    swatchesDark: ['#2DD4BF', '#111D1B', '#F59E0B'],
    petalsLight: {
      skyInner: '#E1F0EB',
      skyMid: '#CBE0D8',
      skyOuter: '#BCD4CB',
      deepStart: '#2DD4BF',
      deepMid: '#0F766E',
      deepEnd: '#064E3B',
      midStart: '#5EEAD4',
      midEnd: '#0B5E54',
      rimStart: '#99F6E4',
      halo: '#6EE7B7',
    },
    petalsDark: {
      skyInner: '#0E201D',
      skyMid: '#081312',
      skyOuter: '#050B0A',
      deepStart: '#14B8A6',
      deepMid: '#0F5C54',
      deepEnd: '#062E2A',
      midStart: '#2DD4BF',
      midEnd: '#0A4640',
      rimStart: '#5EEAD4',
      halo: '#0D9488',
    },
  },
  {
    id: 'amber',
    name: '暖珀 · 沙金矿石',
    subtitle: '暖石灰石底 + 青铜琥珀光晕 · 温和质感',
    swatchesLight: ['#B45309', '#1F1A16', '#0D9488'],
    swatchesDark: ['#F59E0B', '#1D1813', '#34D399'],
    petalsLight: {
      skyInner: '#F4EDE3',
      skyMid: '#E5DAC9',
      skyOuter: '#D8CAB6',
      deepStart: '#F59E0B',
      deepMid: '#B45309',
      deepEnd: '#78350F',
      midStart: '#FBBF24',
      midEnd: '#92400E',
      rimStart: '#FDE68A',
      halo: '#FCD34D',
    },
    petalsDark: {
      skyInner: '#211912',
      skyMid: '#130E0A',
      skyOuter: '#0B0806',
      deepStart: '#D97706',
      deepMid: '#7C3E0B',
      deepEnd: '#3E1D05',
      midStart: '#F59E0B',
      midEnd: '#5E2D08',
      rimStart: '#FCD34D',
      halo: '#B45309',
    },
  },
  {
    id: 'graphite',
    name: '石墨 · 纯粹单色',
    subtitle: '建筑银灰 + 金属钛黑弧线 · 极简零干扰',
    swatchesLight: ['#334155', '#0F172A', '#FF8A00'],
    swatchesDark: ['#94A3B8', '#0D1016', '#FF9F2E'],
    petalsLight: {
      skyInner: '#E7EBF2',
      skyMid: '#D4DBE6',
      skyOuter: '#C4CDD9',
      deepStart: '#64748B',
      deepMid: '#334155',
      deepEnd: '#1E293B',
      midStart: '#94A3B8',
      midEnd: '#283548',
      rimStart: '#CBD5E1',
      halo: '#94A3B8',
    },
    petalsDark: {
      skyInner: '#181C24',
      skyMid: '#0D1015',
      skyOuter: '#07080B',
      deepStart: '#475569',
      deepMid: '#26303F',
      deepEnd: '#111824',
      midStart: '#64748B',
      midEnd: '#1B222E',
      rimStart: '#94A3B8',
      halo: '#334155',
    },
  },
]

export function getPaletteMeta(id: StudioPalette): PaletteMeta {
  return PALETTE_OPTIONS.find((p) => p.id === id) ?? PALETTE_OPTIONS[0]
}

export interface SplashThemeConfig {
  mode: 'sync' | 'custom'
  bgStart: string
  bgEnd: string
  accent: string
  textMode: 'dark' | 'light'
}

export const SPLASH_THEME_STORAGE_KEY = 'nextstop_splash_theme'

export const SPLASH_CUSTOM_PRESETS: {
  id: string
  name: string
  bgStart: string
  bgEnd: string
  accent: string
  textMode: 'dark' | 'light'
}[] = [
  { id: 'swiss_mist', name: '瑞士雾白', bgStart: '#F8FAFC', bgEnd: '#E8EFF8', accent: '#1E5FE8', textMode: 'dark' },
  { id: 'warm_paper', name: '暖纸沙金', bgStart: '#FAF6F0', bgEnd: '#EDE3D4', accent: '#B45309', textMode: 'dark' },
  { id: 'mint_glass', name: '薄荷松石', bgStart: '#F2FAF7', bgEnd: '#DCEEE7', accent: '#0D9488', textMode: 'dark' },
  { id: 'obsidian_orange', name: '曜石朱砂', bgStart: '#141720', bgEnd: '#090B10', accent: '#FF5E1A', textMode: 'light' },
]

export function deriveSyncSplashTheme(theme: StudioTheme, palette: StudioPalette): SplashThemeConfig {
  const meta = getPaletteMeta(palette)
  const petals = theme === 'dark' ? meta.petalsDark : meta.petalsLight
  const swatches = theme === 'dark' ? meta.swatchesDark : meta.swatchesLight
  return {
    mode: 'sync',
    bgStart: petals.skyInner,
    bgEnd: petals.skyOuter,
    accent: swatches[0],
    textMode: theme === 'dark' ? 'light' : 'dark',
  }
}

export function loadSplashThemeConfig(theme: StudioTheme, palette: StudioPalette): SplashThemeConfig {
  try {
    const raw = localStorage.getItem(SPLASH_THEME_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SplashThemeConfig>
      if (parsed.mode === 'custom' && parsed.bgStart && parsed.bgEnd && parsed.accent) {
        return {
          mode: 'custom',
          bgStart: parsed.bgStart,
          bgEnd: parsed.bgEnd,
          accent: parsed.accent,
          textMode: parsed.textMode === 'light' ? 'light' : 'dark',
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return deriveSyncSplashTheme(theme, palette)
}

export function saveAndSyncSplashTheme(cfg: SplashThemeConfig): void {
  try {
    localStorage.setItem(SPLASH_THEME_STORAGE_KEY, JSON.stringify(cfg))
  } catch {
    // ignore storage errors
  }
  const desktop = (window as unknown as {
    jobAutoDesktop?: { setSplashTheme?: (payload: SplashThemeConfig) => Promise<unknown> }
  }).jobAutoDesktop
  if (desktop?.setSplashTheme) {
    void desktop.setSplashTheme(cfg)
  }
}
