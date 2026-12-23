import { useCallback, useEffect, useState } from 'react'
import { Save, Cpu, SlidersHorizontal, ShieldCheck, BellRing, Palette, Mail, Cloud, Keyboard, Settings2, FileText, Filter, Trash2 } from 'lucide-react'
import { api, type AppSettingsPayload } from '../lib/api'
import { cn } from '../lib/utils'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import {
  deriveSyncSplashTheme,
  loadSplashThemeConfig,
  saveAndSyncSplashTheme,
  type SplashThemeConfig,
  type StudioFontScale,
  type StudioPalette,
  type StudioTheme,
} from '../lib/palettes'
import { FilterRulesPanel } from './settings/FilterRulesPanel'
import { MasterResumeUploadCard } from './settings/MasterResumeUploadCard'
import { RelaySettingsPanel } from './settings/RelaySettingsPanel'
import { AppearanceSettingsPanel } from './settings/AppearanceSettingsPanel'
import { GeneralSettingsPanel } from './settings/GeneralSettingsPanel'
import { ShortcutsSettingsPanel } from './settings/ShortcutsSettingsPanel'
import { TrashSettingsPanel } from './settings/TrashSettingsPanel'

interface SettingsViewProps {
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
  theme: StudioTheme
  onThemeChange: (next: StudioTheme) => void
  palette?: StudioPalette
  onPaletteChange?: (next: StudioPalette) => void
  fontScale?: StudioFontScale
  onFontScaleChange?: (next: StudioFontScale) => void
  onOpenOnboarding?: () => void
  onResetClosePref?: () => void
  onSettingsUpdated?: (next: AppSettingsPayload) => void
  initialSection?: SettingsSection
}

export type SettingsSection =
  | 'general'
  | 'appearance'
  | 'shortcuts'
  | 'llm'
  | 'preferences'
  | 'master'
  | 'rules'
  | 'company'
  | 'relay'
  | 'notify'
  | 'trash'

interface FilterRuleItem {
  id: string
  name: string
  enabled: boolean
  field: string
  match_mode: string
  values: string[]
  action: string
  score: number
}

const RECOMMENDED_FILTER_RULES: FilterRuleItem[] = [
  {
    id: 'rec_target_role',
    name: '目标核心岗位加分',
    enabled: true,
    field: 'title',
    match_mode: 'multi_any',
    values: ['数据分析', '产品经理', '研发', '管培', '审计'],
    action: 'add',
    score: 25,
  },
  {
    id: 'rec_top_employer',
    name: '优质雇主 / 集团机构加分',
    enabled: true,
    field: 'company',
    match_mode: 'multi_any',
    values: ['集团', '银行', '研究院', '事务所', '控股'],
    action: 'add',
    score: 18,
  },
  {
    id: 'rec_preferred_city',
    name: '意向核心城市命中',
    enabled: true,
    field: 'cities',
    match_mode: 'multi_any',
    values: ['北京', '上海', '深圳', '杭州'],
    action: 'add',
    score: 15,
  },
  {
    id: 'rec_low_quality_penalty',
    name: '外包 / 电销 / 驻场降权',
    enabled: true,
    field: 'any_text',
    match_mode: 'multi_any',
    values: ['外包', '电销', '电话销售', '驻场', '催收'],
    action: 'subtract',
    score: 35,
  },
]

const FIELD_OPTIONS = [
  { value: 'any_text', label: '全文（标题+公司+JD）' },
  { value: 'title', label: '岗位标题' },
  { value: 'company', label: '企业名称' },
  { value: 'cities', label: '工作城市' },
  { value: 'jd_text', label: '岗位职责/要求' },
  { value: 'job_type', label: '校招/实习类型' },
]

const ACTION_OPTIONS = [
  { value: 'add', label: '加分 (+)' },
  { value: 'subtract', label: '扣分 (-)' },
  { value: 'exclude', label: '直接排除' },
  { value: 'require', label: '必须命中' },
]

export function SettingsView({
  onToast,
  theme,
  onThemeChange,
  palette = 'cobalt',
  onPaletteChange,
  fontScale = 'normal',
  onFontScaleChange,
  onOpenOnboarding,
  onResetClosePref,
  onSettingsUpdated,
  initialSection,
}: SettingsViewProps) {
  const [data, setData] = useState<AppSettingsPayload | null>(null)
  const [section, setSection] = useState<SettingsSection>(initialSection || 'llm')

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection)
    }
  }, [initialSection])
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  const [primaryProvider, setPrimaryProvider] = useState('gemini_interactions')
  const [baseUrl, setBaseUrl] = useState('')
  const [defaultModel, setDefaultModel] = useState('')
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [testingLlm, setTestingLlm] = useState(false)

  const [major, setMajor] = useState('')
  const [gradYear, setGradYear] = useState(2027)
  const [primaryCities, setPrimaryCities] = useState('')
  const [secondaryCities, setSecondaryCities] = useState('')
  const [excludedKws, setExcludedKws] = useState('')

  const [cfEnabled, setCfEnabled] = useState(true)
  const [cfMode, setCfMode] = useState('override')
  const [cfBaseScore, setCfBaseScore] = useState(50)
  const [cfMinScore, setCfMinScore] = useState(60)
  const [splashCfg, setSplashCfg] = useState<SplashThemeConfig>(() => loadSplashThemeConfig(theme, palette))

  useEffect(() => {
    setSplashCfg((prev) => {
      if (prev.mode !== 'sync') return prev
      return deriveSyncSplashTheme(theme, palette)
    })
  }, [theme, palette])

  const updateSplashCfg = useCallback(
    (next: SplashThemeConfig, toastText?: string) => {
      setSplashCfg(next)
      saveAndSyncSplashTheme(next)
      if (toastText) onToast(toastText, 'ok')
    },
    [onToast],
  )
  const [cfRules, setCfRules] = useState<FilterRuleItem[]>([])

  const [ccEnabled, setCcEnabled] = useState(true)
  const [ccProvider, setCcProvider] = useState('free_local')
  const [ccApiKey, setCcApiKey] = useState('')

  const [notifyProvider, setNotifyProvider] = useState('app_only')
  const [emailTo, setEmailTo] = useState('')

  const [relayEnabled, setRelayEnabled] = useState(false)
  const [relayProvider, setRelayProvider] = useState('cloudflare_worker')
  const [relayEndpoint, setRelayEndpoint] = useState('')
  const [relayPairingId, setRelayPairingId] = useState('')
  const [relaySecretInput, setRelaySecretInput] = useState('')
  const [relayTtlDays, setRelayTtlDays] = useState(7)
  const [relayFallbackEmail, setRelayFallbackEmail] = useState(true)
  const [relayAutoSync, setRelayAutoSync] = useState(true)
  const [relayPullInterval, setRelayPullInterval] = useState(15)
  const [relayBusy, setRelayBusy] = useState<'push' | 'pull' | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await api.fetchSettings()
      setData(res)
      setPrimaryProvider(res.llm?.primary_provider || 'gemini_interactions')
      setBaseUrl(res.llm?.base_url || '')
      setDefaultModel(res.llm?.default_model || '')
      setMajor(res.profile?.major || '')
      setGradYear(Number(res.profile?.graduation_year || 2027))
      setPrimaryCities((res.preferences?.primary_cities ?? []).join(', '))
      setSecondaryCities((res.preferences?.secondary_cities ?? []).join(', '))
      setExcludedKws((res.preferences?.excluded_keywords ?? []).join(', '))
      setCfEnabled(Boolean(res.preferences?.custom_filter?.enabled))
      setCfMode(res.preferences?.custom_filter?.mode || 'override')
      setCfBaseScore(Number(res.preferences?.custom_filter?.base_score ?? 50))
      setCfMinScore(Number(res.preferences?.custom_filter?.min_display_score ?? 60))
      const rawRules = res.preferences?.custom_filter?.rules ?? []
      setCfRules(
        rawRules.map((r, idx) => ({
          id: (r as { id?: string }).id || `rule_${idx + 1}`,
          name: r.name || `规则 ${idx + 1}`,
          enabled: r.enabled !== false,
          field: r.field || 'any_text',
          match_mode: r.match_mode || 'multi_any',
          values: Array.isArray(r.values) ? r.values : [],
          action: r.action || 'add',
          score: Number(r.score ?? 20),
        })),
      )
      setCcEnabled(Boolean(res.company_check?.enabled))
      setCcProvider(res.company_check?.provider || 'free_local')
      setNotifyProvider(res.notifications?.provider || 'app_only')
      setEmailTo(res.notifications?.email_to || '')
      setRelayEnabled(Boolean(res.cloud_relay?.enabled))
      setRelayProvider(res.cloud_relay?.provider || 'cloudflare_worker')
      setRelayEndpoint(res.cloud_relay?.endpoint_url || '')
      setRelayPairingId(res.cloud_relay?.pairing_id || '')
      setRelayTtlDays(Number(res.cloud_relay?.ttl_days ?? 7))
      setRelayFallbackEmail(res.cloud_relay?.auto_fallback_to_email !== false)
      setRelayAutoSync(res.cloud_relay?.auto_sync_enabled !== false)
      setRelayPullInterval(Number(res.cloud_relay?.auto_pull_interval_minutes ?? 15))
      setDirty(false)
      return res
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取设置失败', 'error')
      return null
    }
  }, [onToast])

  useEffect(() => {
    void load()
  }, [load])

  const handleSave = async (): Promise<boolean> => {
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        llm: {
          primary_provider: primaryProvider,
          base_url: baseUrl.trim(),
          default_model: defaultModel.trim(),
          ...(apiKeyInput.trim() ? { api_key: apiKeyInput.trim() } : {}),
        },
        profile: {
          major,
          graduation_year: gradYear,
        },
        preferences: {
          primary_cities: primaryCities,
          secondary_cities: secondaryCities,
          excluded_keywords: excludedKws,
          custom_filter: {
            enabled: cfEnabled,
            mode: cfMode,
            base_score: cfBaseScore,
            min_display_score: cfMinScore,
            rules: cfRules.map((r, idx) => ({
              id: r.id || `rule_${idx + 1}`,
              name: r.name.trim() || `自定义规则 ${idx + 1}`,
              enabled: r.enabled,
              field: r.field,
              match_mode: r.match_mode || 'multi_any',
              values: r.values,
              action: r.action,
              score: Number(r.score) || 0,
            })),
          },
        },
        company_check: {
          enabled: ccEnabled,
          provider: ccProvider,
          ...(ccApiKey.trim() ? { api_key: ccApiKey.trim() } : {}),
        },
        notifications: {
          provider: notifyProvider,
          email_to: emailTo,
        },
        cloud_relay: {
          enabled: relayEnabled,
          provider: relayProvider,
          endpoint_url: relayEndpoint.trim(),
          pairing_id: relayPairingId.trim(),
          ttl_days: relayTtlDays,
          auto_fallback_to_email: relayFallbackEmail,
          auto_sync_enabled: relayAutoSync,
          auto_pull_interval_minutes: relayPullInterval,
          ...(relaySecretInput.trim() ? { relay_secret: relaySecretInput.trim() } : {}),
        },
      }
      await api.saveSettings(payload)
      setApiKeyInput('')
      setCcApiKey('')
      setRelaySecretInput('')
      setDirty(false)
      onToast(
        defaultModel.trim()
          ? `配置已保存（当前模型：${defaultModel.trim()}）`
          : '配置已安全保存至本地 YAML 与 .env',
        'ok',
      )
      const fresh = await load()
      if (fresh) onSettingsUpdated?.(fresh)
      return true
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败', 'error')
      return false
    } finally {
      setSaving(false)
    }
  }

  const navGroups: {
    group: string
    items: { id: SettingsSection; label: string; icon: typeof Cpu }[]
  }[] = [
    {
      group: '常规与交互',
      items: [
        { id: 'general', label: '通用', icon: Settings2 },
        { id: 'appearance', label: '外观', icon: Palette },
        { id: 'shortcuts', label: '快捷键', icon: Keyboard },
      ],
    },
    {
      group: 'AI 与求职引擎',
      items: [
        { id: 'llm', label: 'AI 模型', icon: Cpu },
        { id: 'master', label: '个人简历母版', icon: FileText },
        { id: 'rules', label: '初筛打分规则', icon: Filter },
        { id: 'preferences', label: '求职偏好', icon: SlidersHorizontal },
        { id: 'company', label: '企业背调', icon: ShieldCheck },
      ],
    },
    {
      group: '同步与数据管理',
      items: [
        { id: 'relay', label: '云端同步', icon: Cloud },
        { id: 'notify', label: '通知提醒', icon: BellRing },
        { id: 'trash', label: '垃圾箱', icon: Trash2 },
      ],
    },
  ]

  const llmPresets = data?.llm_presets ?? []
  const ccPresets = data?.company_check_presets ?? []
  const providerModels = data?.llm?.provider_models ?? {}
  const activeSavedProvider = data?.llm?.primary_provider || ''
  const activeSavedModel = data?.llm?.default_model || ''
  const selectedPreset = llmPresets.find((p) => p.id === primaryProvider)
  const selectedKeySet = selectedPreset?.api_key_set ?? (primaryProvider === activeSavedProvider && data?.llm?.api_key_set)
  const selectedKeyMasked =
    selectedPreset?.api_key_masked ?? (primaryProvider === activeSavedProvider ? data?.llm?.api_key_masked : '')

  const instantSection =
    section === 'general' ||
    section === 'appearance' ||
    section === 'shortcuts' ||
    section === 'master' ||
    section === 'trash'

  return (
    <div className="mx-auto flex h-full w-full max-w-[1040px] flex-col gap-3.5 overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-hidden md:flex-row">
        {/* Left Grouped Sidebar Navigation */}
        <nav
          aria-label="设置分组导航"
          className="reveal-block flex shrink-0 flex-row gap-2 overflow-x-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 md:w-[216px] md:flex-col md:overflow-y-auto md:overflow-x-hidden"
        >
          {navGroups.map((g, gi) => (
            <div
              key={g.group}
              className={cn(
                'flex shrink-0 flex-row items-center gap-1 md:flex-col md:items-stretch',
                gi > 0 && 'md:mt-1 md:border-t md:border-[var(--border-subtle)] md:pt-2.5',
              )}
            >
              <div className="hidden px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] md:block">
                {g.group}
              </div>
              {g.items.map((t) => {
                const Icon = t.icon
                const active = section === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSection(t.id)}
                    className={cn(
                      'inline-flex shrink-0 cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors',
                      active
                        ? 'bg-[var(--bg-surface-2)] text-[var(--text-primary)] ring-1 ring-[var(--accent-border)] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-1)] hover:text-[var(--text-primary)]',
                    )}
                  >
                    <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]')} />
                    <span className="truncate">{t.label}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        {/* Right Scrollable Settings Content Pane */}
        <section
          className="reveal-block min-h-0 flex-1 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-5"
          style={{ animationDelay: '70ms' }}
        >
          {/* 常规与交互：通用 */}
          {section === 'general' && (
            <GeneralSettingsPanel
              onOpenOnboarding={onOpenOnboarding}
              onResetClosePref={onResetClosePref}
              onToast={onToast}
            />
          )}

          {/* 常规与交互：快捷键 */}
          {section === 'shortcuts' && <ShortcutsSettingsPanel onToast={onToast} />}

          {/* AI 与求职引擎：AI 模型 */}
          {section === 'llm' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">AI 大模型路由与本地密钥</h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  各厂商模型由你自定义填写，保存后生效并在对应厂商卡片下显示；密钥仅隔离保存在本机 .env
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={activeSavedModel ? 'signal' : 'neutral'}>
                  {activeSavedModel
                    ? `生效中 · ${data?.llm?.primary_provider_label || activeSavedProvider} · ${activeSavedModel}`
                    : '尚未配置生效模型'}
                </Badge>
                <Badge tone={selectedKeySet ? 'pass' : 'warn'}>
                  {selectedPreset?.requires_key === false
                    ? '本地服务（免 Key）'
                    : selectedKeySet
                      ? `密钥已就绪${selectedKeyMasked ? ` (${selectedKeyMasked})` : ''}`
                      : '未配置密钥'}
                </Badge>
              </div>
            </div>

            {/* Beginner-friendly Zero-Key & 30s Free API Key Quick Guide */}
            <div className="rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  新手 30 秒指南：没用过 API Key 也没关系
                </div>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  采岗 / 本地初筛 / 4 套单页简历编辑导出均<strong>无需 API Key</strong>
                </span>
              </div>
              <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                仅「AI 定制改写简历」与「智能拆分汇总推文」需要 API Key。推荐国内手机号即可免费注册的平台，点击下方一键自动填入地址与免费模型，只需粘贴复制来的 Key 即可：
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setPrimaryProvider('zhipu')
                    setBaseUrl('https://open.bigmodel.cn/api/paas/v4')
                    setDefaultModel('glm-4-flash')
                    setDirty(true)
                    onToast('已自动填入智谱免费模型 glm-4-flash，粘贴你的 API Key 后点击保存即可', 'ok')
                  }}
                >
                  ① 一键选用智谱免费模型（glm-4-flash）
                </Button>
                <a
                  href="https://open.bigmodel.cn/usercenter/apikeys"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-medium text-[var(--accent)] underline underline-offset-2 hover:opacity-80"
                >
                  去智谱领免费 Key ↗
                </a>
                <span className="text-[var(--border-strong)]">|</span>
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setPrimaryProvider('siliconflow')
                    setBaseUrl('https://api.siliconflow.cn/v1')
                    setDefaultModel('Qwen/Qwen2.5-7B-Instruct')
                    setDirty(true)
                    onToast('已自动填入硅基流动模型 Qwen2.5-7B，粘贴你的 API Key 后点击保存即可', 'ok')
                  }}
                >
                  ② 一键选用硅基流动（注册送额度）
                </Button>
                <a
                  href="https://cloud.siliconflow.cn/account/ak"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-medium text-[var(--accent)] underline underline-offset-2 hover:opacity-80"
                >
                  去硅基流动领 Key ↗
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {llmPresets.map((p) => {
                const selected = primaryProvider === p.id
                const isActiveSaved = activeSavedProvider === p.id && Boolean(activeSavedModel)
                const savedForCard = (p.configured_model ?? providerModels[p.id] ?? '').trim()
                const draftTrimmed = defaultModel.trim()
                const hasUnsavedDiff = selected && draftTrimmed !== savedForCard
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setPrimaryProvider(p.id)
                      setBaseUrl(p.configured_base_url || p.base_url || '')
                      setDefaultModel(savedForCard)
                      setDirty(p.id !== activeSavedProvider || savedForCard !== activeSavedModel)
                    }}
                    className={cn(
                      'flex items-center justify-between gap-3 rounded-2xl border p-4 text-left cursor-pointer',
                      selected
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]',
                    )}
                  >
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">{p.label}</div>
                      <div className="mt-1 font-mono-num text-[11.5px] truncate">
                        {hasUnsavedDiff ? (
                          <span className="text-[var(--amber)]">
                            待保存：{draftTrimmed || '未填写'}
                            {savedForCard ? `（已保存：${savedForCard}）` : ''}
                          </span>
                        ) : savedForCard ? (
                          <span className={cn(isActiveSaved ? 'text-[var(--accent)] font-medium' : 'text-[var(--text-secondary)]')}>
                            {savedForCard}
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">未配置模型</span>
                        )}
                      </div>
                    </div>
                    <Badge tone={isActiveSaved ? 'pass' : selected ? 'signal' : 'neutral'}>
                      {isActiveSaved ? '生效中' : selected ? '当前选中' : savedForCard ? '已配 · 切换' : '切换'}
                    </Badge>
                  </button>
                )
              })}
            </div>

            {selectedPreset?.hint && (
              <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3.5 py-2 text-[12px] text-[var(--text-secondary)]">
                {selectedPreset.hint}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="text-[11.5px] text-[var(--text-muted)]">主力模型 ID（由你自定义）</label>
                <input
                  value={defaultModel}
                  onChange={(e) => { setDefaultModel(e.target.value); setDirty(true) }}
                  placeholder="输入要使用的模型名，保存后在上方厂商下显示"
                  className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 font-mono-num text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[var(--text-muted)]">
                  {selectedPreset?.requires_key === false
                    ? `可选 Key（${selectedPreset.api_key_env}，本地通常免填）`
                    : `更新 ${selectedPreset?.api_key_env || 'API Key'}（留空保持不变）`}
                </label>
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => { setApiKeyInput(e.target.value); setDirty(true) }}
                  placeholder={selectedKeySet ? '已配置，留空保持现有密钥' : 'sk-... 或 AIza...'}
                  className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 font-mono-num text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
              {selectedPreset?.mode !== 'gemini' && (
                <div className="sm:col-span-2">
                  <label className="text-[11.5px] text-[var(--text-muted)]">接口 Base URL（兼容 OpenAI /v1 端点）</label>
                  <input
                    value={baseUrl}
                    onChange={(e) => { setBaseUrl(e.target.value); setDirty(true) }}
                    placeholder="https://api.example.com/v1"
                    className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 font-mono-num text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                  />
                </div>
              )}
            </div>

            <Button
              variant="outline"
              size="sm"
              disabled={testingLlm || saving}
              onClick={async () => {
                if (!defaultModel.trim()) {
                  onToast('请先填写主力模型 ID 再测试连通性', 'error')
                  return
                }
                setTestingLlm(true)
                try {
                  if (dirty) {
                    const ok = await handleSave()
                    if (!ok) return
                  }
                  const res = await api.testLlm()
                  const ok = Boolean(res.ok || res.status === 'ok')
                  onToast(
                    ok
                      ? `连通成功 · ${res.provider || primaryProvider} · ${res.model || defaultModel.trim()}`
                      : res.error || res.message || '大模型连通测试失败',
                    ok ? 'ok' : 'error',
                  )
                } catch (err) {
                  onToast(err instanceof Error ? err.message : '连通测试失败', 'error')
                } finally {
                  setTestingLlm(false)
                }
              }}
            >
              {testingLlm ? '测试中...' : dirty ? '保存并测试连通性' : '测试大模型连通性'}
            </Button>
          </div>
        )}

        {/* AI 与求职引擎：求职画像与投递城市偏好 */}
        {section === 'preferences' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">求职画像与投递城市偏好</h2>
                <p className="text-[12px] text-[var(--text-secondary)]">用于本地初筛打分、岗位城市匹配与定制简历关键词重排</p>
              </div>
              <Badge tone={data?.master?.loaded ? 'pass' : 'warn'}>
                {data?.master?.loaded ? `Master ${data.master.version_tag}` : '尚未导入 Master 简历'}
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label className="text-[11.5px] text-[var(--text-muted)]">专业 / 核心方向</label>
                <input
                  value={major}
                  onChange={(e) => { setMajor(e.target.value); setDirty(true) }}
                  placeholder="例如：信息管理与信息系统"
                  className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[var(--text-muted)]">预计毕业年份</label>
                <input
                  type="number"
                  value={gradYear}
                  onChange={(e) => { setGradYear(Number(e.target.value)); setDirty(true) }}
                  className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 font-mono-num text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[var(--text-muted)]">首选目标城市（逗号分隔）</label>
                <input
                  value={primaryCities}
                  onChange={(e) => { setPrimaryCities(e.target.value); setDirty(true) }}
                  placeholder="北京, 上海, 深圳"
                  className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11.5px] text-[var(--text-muted)]">备选城市（逗号分隔）</label>
                <input
                  value={secondaryCities}
                  onChange={(e) => { setSecondaryCities(e.target.value); setDirty(true) }}
                  placeholder="杭州, 成都, 广州"
                  className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11.5px] text-[var(--text-muted)]">全局排除关键词（逗号分隔）</label>
                <input
                  value={excludedKws}
                  onChange={(e) => { setExcludedKws(e.target.value); setDirty(true) }}
                  placeholder="销售, 电销, 驻场"
                  className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* 独立「个人简历母版」页 */}
        {section === 'master' && (
          <div className="space-y-4">
            <MasterResumeUploadCard
              master={data?.master}
              onUploaded={async () => {
                await load()
              }}
              onToast={onToast}
            />
          </div>
        )}

        {/* 独立「初筛打分规则」页 */}
        {section === 'rules' && (
          <div className="space-y-4">
            <FilterRulesPanel
              cfEnabled={cfEnabled}
              setCfEnabled={setCfEnabled}
              cfMode={cfMode}
              setCfMode={setCfMode}
              cfBaseScore={cfBaseScore}
              setCfBaseScore={setCfBaseScore}
              cfMinScore={cfMinScore}
              setCfMinScore={setCfMinScore}
              cfRules={cfRules}
              setCfRules={setCfRules}
              recommendedRules={RECOMMENDED_FILTER_RULES}
              fieldOptions={FIELD_OPTIONS}
              actionOptions={ACTION_OPTIONS}
              setDirty={setDirty}
              onToast={onToast}
            />
          </div>
        )}

        {/* 4. 企业背调 */}
        {section === 'company' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">企业工商背调与风控拦截</h2>
                <p className="text-[12px] text-[var(--text-secondary)]">默认启用免费两层核验（央国企/巨潮A股 + 中小企风控与官网 Logo 探测）</p>
              </div>
              <label className="inline-flex items-center gap-2 text-[12.5px] font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={ccEnabled}
                  onChange={(e) => { setCcEnabled(e.target.checked); setDirty(true) }}
                  className="accent-[var(--accent)]"
                />
                启用背调
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ccPresets.map((p) => {
                const selected = ccProvider === p.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => { setCcProvider(p.id); setDirty(true) }}
                    className={cn(
                      'rounded-2xl border p-3.5 text-left cursor-pointer',
                      selected
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">{p.label}</span>
                      {selected && <Badge tone="signal">当前</Badge>}
                    </div>
                    {p.hint && <p className="mt-1 text-[11px] leading-snug text-[var(--text-muted)]">{p.hint}</p>}
                  </button>
                )
              })}
            </div>

            {ccProvider !== 'free_local' && ccProvider !== 'none' && (
              <div>
                <label className="text-[11.5px] text-[var(--text-muted)]">第三方背调 MCP Token（留空保持不变）</label>
                <input
                  type="password"
                  value={ccApiKey}
                  onChange={(e) => { setCcApiKey(e.target.value); setDirty(true) }}
                  placeholder={data?.company_check?.api_key_masked || '输入 Bearer Token'}
                  className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 font-mono-num text-[12.5px] text-[var(--text-primary)] focus:outline-none"
                />
              </div>
            )}

            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  const res = await api.testCompanyCheck()
                  onToast(res.message || res.error || '背调连通测试完成', res.status === 'ok' ? 'ok' : 'error')
                } catch (err) {
                  onToast(err instanceof Error ? err.message : '背调测试失败', 'error')
                }
              }}
            >
              测试背调引擎连通性
            </Button>
          </div>
        )}

        {/* 5. 通知提醒 */}
        {section === 'notify' && (
          <div className="space-y-4">
            <div>
              <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">消息推送与邮件降级策略</h2>
              <p className="text-[12px] text-[var(--text-secondary)]">优先使用桌面系统原生通知与消息中心，按需开启邮箱降级</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                ['app_only', '仅独立 App 通知', '零打扰，纯桌面弹窗与消息流'],
                ['app_first', 'App 优先 + 邮箱兜底', 'App 离线时自动发送每日邮件'],
                ['email_only', '仅邮件简报', '每次同步后发送 HTML 求职简报'],
              ].map(([id, title, hint]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => { setNotifyProvider(id); setDirty(true) }}
                  className={cn(
                    'rounded-2xl border p-3.5 text-left cursor-pointer',
                    notifyProvider === id
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]',
                  )}
                >
                  <div className="text-[13px] font-semibold text-[var(--text-primary)]">{title}</div>
                  <div className="mt-1 text-[11px] text-[var(--text-muted)]">{hint}</div>
                </button>
              ))}
            </div>

            <div>
              <label className="text-[11.5px] text-[var(--text-muted)]">接收简报邮箱</label>
              <input
                type="email"
                value={emailTo}
                onChange={(e) => { setEmailTo(e.target.value); setDirty(true) }}
                placeholder="name@example.com"
                className="mt-1 h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 text-[12.5px] text-[var(--text-primary)] focus:outline-none"
              />
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  const res = await api.testEmail()
                  onToast(res.error ? res.error : '测试邮件已发出', res.status === 'ok' ? 'ok' : 'error')
                } catch (err) {
                  onToast(err instanceof Error ? err.message : '邮件测试失败', 'error')
                }
              }}
            >
              <Mail className="h-3.5 w-3.5" />
              发送测试邮件
            </Button>
          </div>
        )}

        {/* 6. 云端中继（Cloudflare 端到端加密 · 手机异地同步） */}
        {section === 'relay' && (
          <RelaySettingsPanel
            data={data}
            relayEnabled={relayEnabled}
            setRelayEnabled={setRelayEnabled}
            relayProvider={relayProvider}
            setRelayProvider={setRelayProvider}
            relayEndpoint={relayEndpoint}
            setRelayEndpoint={setRelayEndpoint}
            relayPairingId={relayPairingId}
            setRelayPairingId={setRelayPairingId}
            relaySecretInput={relaySecretInput}
            setRelaySecretInput={setRelaySecretInput}
            relayTtlDays={relayTtlDays}
            setRelayTtlDays={setRelayTtlDays}
            relayFallbackEmail={relayFallbackEmail}
            setRelayFallbackEmail={setRelayFallbackEmail}
            relayAutoSync={relayAutoSync}
            setRelayAutoSync={setRelayAutoSync}
            relayPullInterval={relayPullInterval}
            setRelayPullInterval={setRelayPullInterval}
            relayBusy={relayBusy}
            setRelayBusy={setRelayBusy}
            dirty={dirty}
            setDirty={setDirty}
            handleSave={handleSave}
            onToast={onToast}
          />
        )}

        {/* 常规与交互：外观 */}
        {section === 'appearance' && (
          <AppearanceSettingsPanel
            theme={theme}
            onThemeChange={onThemeChange}
            palette={palette}
            onPaletteChange={onPaletteChange}
            fontScale={fontScale}
            onFontScaleChange={onFontScaleChange}
            splashCfg={splashCfg}
            updateSplashCfg={updateSplashCfg}
          />
        )}
        {/* 同步与数据管理：垃圾箱 */}
        {section === 'trash' && <TrashSettingsPanel onToast={onToast} />}
      </section>
      </div>

      {/* Bottom Floating Save Bar */}
      <div
        className="reveal-block flex w-full items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3 shrink-0"
        style={{ animationDelay: '120ms' }}
      >
        <span className="text-[12px] text-[var(--text-secondary)]">
          {dirty
            ? '有未保存的本地配置修改'
            : instantSection
              ? '外观、快捷键与常规偏好修改后即时生效'
              : '当前配置已与本机 YAML / .env 同步'}
        </span>
        <Button variant="signal" size="sm" disabled={saving} onClick={() => void handleSave()}>
          <Save className="h-3.5 w-3.5" />
          {saving ? '保存中...' : '保存本地配置'}
        </Button>
      </div>
    </div>
  )
}
