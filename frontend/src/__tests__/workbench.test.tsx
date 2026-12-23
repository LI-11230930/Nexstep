import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { AstrolabeHub, type HubMetrics } from '../components/AstrolabeHub'
import { extractCompanyInitials } from '../components/ui/CompanyAvatar'
import { SettingsView } from '../views/SettingsView'
import { RelaySettingsPanel } from '../views/settings/RelaySettingsPanel'
import { SpatialHubView } from '../views/SpatialHubView'
import { TodayView } from '../views/TodayView'
import { api } from '../lib/api'

const MOCK_METRICS: HubMetrics = {
  reviewCount: 3,
  topScore: 94,
  topCompany: '星河科技集团',
  activeJobs: 12,
  recent24h: 4,
  uniqueCompanies: 8,
  trendPoints: [2, 4, 3, 6],
  queueCount: 4,
  queueBreakdown: { todo: 1, submitted: 1, exam: 1, interview: 1 },
  convRate: 33.3,
  alertCount: 1,
  unreadCount: 2,
  modelLabel: 'Gemini',
}

const MOCK_SETTINGS = {
  status: 'ok',
  llm_presets: [
    {
      id: 'gemini_interactions',
      label: 'Google Gemini（官方 Key）',
      mode: 'gemini',
      base_url: '',
      default_model: '',
      configured_model: 'gemini-3.8-flash',
      api_key_env: 'GEMINI_API_KEY',
      requires_key: true,
      api_key_set: true,
      api_key_masked: 'AIz...demo',
    },
    {
      id: 'deepseek',
      label: 'DeepSeek（深度求索）',
      mode: 'openai_compat',
      base_url: 'https://api.deepseek.com/v1',
      default_model: '',
      configured_model: '',
      api_key_env: 'DEEPSEEK_API_KEY',
      requires_key: true,
      api_key_set: false,
      api_key_masked: '',
    },
  ],
  company_check_presets: [
    { id: 'free_local', label: '免费两层核验', mcp_url: '', default_key_env: '' },
  ],
  llm: {
    primary_provider: 'gemini_interactions',
    primary_provider_label: 'Google Gemini（官方 Key）',
    base_url: '',
    default_model: 'gemini-3.8-flash',
    reasoning_model: 'gemini-3.8-flash',
    provider_models: { gemini_interactions: 'gemini-3.8-flash' },
    provider_base_urls: {},
    api_key_env: 'GEMINI_API_KEY',
    api_key_set: true,
    api_key_masked: 'AIz...demo',
    fallback_enabled: false,
    fallback_base_url: '',
    fallback_model: '',
  },
  profile: { major: '计算机科学', graduation_year: 2027 },
  preferences: {
    primary_cities: ['北京', '上海'],
    secondary_cities: ['杭州'],
    excluded_keywords: ['外包'],
    custom_filter: { enabled: true, mode: 'override', base_score: 50, min_display_score: 60, city_scope: 'all', rules: [] },
  },
  scoring: { min_score_for_package: 70, daily_top_n: 10 },
  company_check: {
    enabled: true,
    provider: 'free_local',
    mcp_url: '',
    api_key_env: '',
    api_key_set: false,
    api_key_masked: '',
    min_score_to_check: 60,
    cache_days: 30,
    auto_reject_severe_risk: true,
  },
  notifications: {
    provider: 'app_only',
    email_preset: 'qq',
    email_to: '',
    smtp_host: '',
    smtp_port: 465,
    smtp_security: 'ssl',
    smtp_user: '',
    smtp_pass_set: false,
    smtp_pass_masked: '',
  },
  cloud_relay: {
    enabled: false,
    provider: 'none',
    endpoint_url: '',
    pairing_id: '',
    ttl_days: 7,
    auto_fallback_to_email: true,
    relay_secret_set: false,
  },
  master: { loaded: true, version_tag: 'v1.0', bullet_count: 8, qa_count: 4 },
}

describe('Job-auto Frontend Workbench', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    document.head.innerHTML = ''
  })

  it('AstrolabeHub renders all 6 modules and triggers module navigation', () => {
    const onEnter = vi.fn()
    render(
      <AstrolabeHub
        metrics={MOCK_METRICS}
        sinking={false}
        rising={false}
        onEnterModule={onEnter}
      />,
    )

    expect(screen.getByText('审阅台')).toBeInTheDocument()
    expect(screen.getByText('数据全景')).toBeInTheDocument()
    expect(screen.getByText('投递管线')).toBeInTheDocument()
    expect(screen.getByText('复盘洞察')).toBeInTheDocument()
    expect(screen.getByText('消息中心')).toBeInTheDocument()
    expect(screen.getByText('系统设置')).toBeInTheDocument()

    fireEvent.click(screen.getByText('审阅台'))
    expect(onEnter).toHaveBeenCalledWith('review')
  })

  it('SettingsView loads presets, switches all 6 tabs, and saves with X-JobAuto-Token', async () => {
    const meta = document.createElement('meta')
    meta.name = 'job-auto-token'
    meta.content = 'vitest-session-token'
    document.head.appendChild(meta)

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/system/settings') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 })
      }
      if (url.includes('/api/system/settings') && init?.method === 'POST') {
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const onToast = vi.fn()
    const onThemeChange = vi.fn()
    const onPaletteChange = vi.fn()
    render(
      <SettingsView
        onToast={onToast}
        theme="dark"
        onThemeChange={onThemeChange}
        palette="cobalt"
        onPaletteChange={onPaletteChange}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('Google Gemini（官方 Key）')).toBeInTheDocument()
      // Saved model is displayed directly under configured provider; unconfigured provider shows empty prompt
      expect(screen.getByText('gemini-3.8-flash')).toBeInTheDocument()
      expect(screen.getByText('未配置模型')).toBeInTheDocument()
      expect(screen.getByDisplayValue('gemini-3.8-flash')).toBeInTheDocument()
    })

    // Switching to unconfigured provider clears model box & reveals Base URL field
    fireEvent.click(screen.getByText('DeepSeek（深度求索）'))
    expect(screen.getByDisplayValue('https://api.deepseek.com/v1')).toBeInTheDocument()
    const modelInput = screen.getByPlaceholderText(/输入要使用的模型名/) as HTMLInputElement
    expect(modelInput.value).toBe('')
    fireEvent.change(modelInput, { target: { value: 'deepseek-reasoner' } })
    expect(screen.getByText(/待保存：deepseek-reasoner/)).toBeInTheDocument()

    // Switch back to Google Gemini before switching sections
    fireEvent.click(screen.getByText('Google Gemini（官方 Key）'))
    expect(screen.getByDisplayValue('gemini-3.8-flash')).toBeInTheDocument()

    // Switch across grouped left-sidebar sections cleanly without crashing
    fireEvent.click(screen.getByRole('button', { name: /^求职偏好$/ }))
    expect(screen.getByDisplayValue('计算机科学')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^个人简历母版$/ }))
    expect(screen.getByText(/批量上传简历/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^初筛打分规则$/ }))
    expect(screen.getByText(/最低展示阈值分/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^企业背调$/ }))
    expect(screen.getByText('免费两层核验')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^云端同步$/ }))
    expect(screen.getByText(/Cloudflare 零知识端到端加密中继/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^通知提醒$/ }))
    expect(screen.getByText(/通知提醒/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^通用$/ }))
    expect(screen.getByText(/通用与桌面端行为/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^快捷键$/ }))
    expect(screen.getByText(/自定义快捷键/)).toBeInTheDocument()
    expect(screen.getByText('Ctrl+K')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^外观$/ }))
    expect(screen.getByText('深色矿石空间')).toBeInTheDocument()
    expect(screen.getByText('浅色制图空间')).toBeInTheDocument()
    expect(screen.getByText('松石 · 矿物翡翠')).toBeInTheDocument()
    fireEvent.click(screen.getByText('松石 · 矿物翡翠'))
    expect(onPaletteChange).toHaveBeenCalledWith('emerald')

    // Trigger save and confirm X-JobAuto-Token header is attached
    fireEvent.click(screen.getByRole('button', { name: /保存本地配置/ }))
    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST')
      expect(postCall).toBeTruthy()
      const headers = new Headers(postCall?.[1]?.headers)
      expect(headers.get('X-JobAuto-Token')).toBe('vitest-session-token')
    })
  })

  it('api helper attaches X-JobAuto-Token only on mutating requests', async () => {
    const meta = document.createElement('meta')
    meta.name = 'job-auto-token'
    meta.content = 'tok-xyz'
    document.head.appendChild(meta)

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ status: 'ok', items: [] }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await api.fetchNotifications()
    await api.markNotificationsRead([1])

    const getHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers)
    const postHeaders = new Headers(fetchMock.mock.calls[1]?.[1]?.headers)
    expect(getHeaders.get('X-JobAuto-Token')).toBeNull()
    expect(postHeaders.get('X-JobAuto-Token')).toBe('tok-xyz')
  })

  it('TodayView renders timeline pipeline, quick-approves top package, and never renders ¥0 pricing', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/packages') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            packages: [
              {
                package_id: 42,
                job_id: 7,
                match_id: 11,
                company: '清流智能',
                title: 'AI Agent 后端研发工程师',
                cities: ['北京', '上海'],
                score: 93,
                reasons: ['具备完整 FastAPI + SQLite + 浏览器自动化流水线实战经验'],
                factcheck_status: '已校验',
                job_type: '校招',
                source: 'demo',
                apply_channel: 'official',
                deadline: '2026-12-30',
                url: 'https://example.com/job/7',
                job_status: 'active',
                jd_text: 'JD',
                decision: 'pending',
                decision_reason: '',
                application_status: '',
                qa: {},
                greeting: '',
                gaps: [],
                strategy: {},
                model: 'gemini-3.8-flash',
                resume_pdf_path: '',
                diff_md_path: '',
                retry_count: 0,
                package_created_at: '2026-12-03',
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/api/dashboard')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            summary: { active_jobs: 18, recent_24h: 5 },
            breakdowns: { daily_trend: [] },
            recent_runs: [],
            jobs: [{ id: 7, company: '清流智能', title: 'AI Agent 后端研发工程师' }],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/api/applications')) {
        return new Response(JSON.stringify({ applications: [{ id: 1, status: 'queued' }] }), { status: 200 })
      }
      if (url.includes('/api/packages/42/decision') && init?.method === 'POST') {
        return new Response(JSON.stringify({ status: 'ok', decision_id: 9, application_id: 21 }), { status: 200 })
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const onToast = vi.fn()
    const onNavigate = vi.fn()
    const onRefreshHub = vi.fn(async () => {})

    render(
      <TodayView
        onToast={onToast}
        onNavigate={onNavigate}
        onRefreshHub={onRefreshHub}
        pendingCount={1}
        queueCount={1}
        activeJobs={18}
        recent24h={5}
        llmProviderLabel="Google Gemini"
        llmModel="gemini-3.8-flash"
        llmKeySet={true}
        masterLoaded={true}
        masterVersion="v2026-master"
        relayEnabled={false}
      />,
    )

    await waitFor(() => {
      expect(screen.getAllByText('清流智能').length).toBeGreaterThan(0)
      expect(screen.getByText(/匹配 93 分/)).toBeInTheDocument()
      expect(screen.getByText(/Google Gemini · gemini-3.8-flash/)).toBeInTheDocument()
    })

    // Ensure zero price / ¥0 text appears anywhere
    expect(document.body.textContent).not.toMatch(/¥0|\$0|免费试用 7 天/i)

    fireEvent.click(screen.getByRole('button', { name: /通过并入队/ }))
    await waitFor(() => {
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/api/packages/42/decision'))).toBe(true)
      expect(onRefreshHub).toHaveBeenCalled()
    })
  })

  it('extractCompanyInitials strips Chinese province/city prefixes to show true brand names', () => {
    expect(extractCompanyInitials('山东健诚会计师事务所')).toBe('健诚')
    expect(extractCompanyInitials('陕西衡律会计师事务所(普通合伙)')).toBe('衡律')
    expect(extractCompanyInitials('山东新势力化工集团有限公司')).toBe('新势')
    expect(extractCompanyInitials('深圳市腾讯计算机系统有限公司')).toBe('腾讯')
    expect(extractCompanyInitials('杭州宇树科技有限公司')).toBe('宇树')
    expect(extractCompanyInitials('北京字节跳动科技有限公司')).toBe('字节')
    expect(extractCompanyInitials('中国移动通信集团有限公司')).toBe('移动')
    expect(extractCompanyInitials('ByteDance Tech')).toBe('BT')
  })

  it('SpatialHubView renders orbital constellation stations and navigates on click', () => {
    const onSelect = vi.fn()
    render(
      <SpatialHubView
        onSelectModule={onSelect}
        pendingCount={4}
        activeJobs={28}
        recent24h={6}
        queueCount={3}
        unreadCount={2}
        llmProviderLabel="Google Gemini"
        llmModel="gemini-3.8-flash"
      />,
    )
    expect(screen.getByText('下一站 · Nexstep')).toBeInTheDocument()
    fireEvent.click(screen.getByText('人工审阅台'))
    expect(onSelect).toHaveBeenCalledWith('review')
  })

  it('api helper attaches X-JobAuto-Token on sensitive GET routes', async () => {
    const meta = document.createElement('meta')
    meta.name = 'job-auto-token'
    meta.content = 'tok-sensitive'
    document.head.appendChild(meta)

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ status: 'ok' }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await api.fetchSettings()
    const hdr = new Headers(fetchMock.mock.calls[0]?.[1]?.headers)
    expect(hdr.get('X-JobAuto-Token')).toBe('tok-sensitive')
  })

  it('RelaySettingsPanel warns on HTTP endpoint, warns on short secret, generates strong secret, and excludes secret from QR URL', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ status: 'ok' }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const setSecret = vi.fn()
    const setDirty = vi.fn()
    const onToast = vi.fn()

    const { rerender } = render(
      <RelaySettingsPanel
        data={null}
        relayEnabled={true}
        setRelayEnabled={vi.fn()}
        relayProvider="cloudflare_worker"
        setRelayProvider={vi.fn()}
        relayEndpoint="http://insecure.example.com"
        setRelayEndpoint={vi.fn()}
        relayPairingId="pair-qr-01"
        setRelayPairingId={vi.fn()}
        relaySecretInput="short1"
        setRelaySecretInput={setSecret}
        relayTtlDays={7}
        setRelayTtlDays={vi.fn()}
        relayFallbackEmail={true}
        setRelayFallbackEmail={vi.fn()}
        relayAutoSync={true}
        setRelayAutoSync={vi.fn()}
        relayPullInterval={15}
        setRelayPullInterval={vi.fn()}
        relayBusy={null}
        setRelayBusy={vi.fn()}
        dirty={false}
        setDirty={setDirty}
        handleSave={vi.fn(async () => true)}
        onToast={onToast}
      />,
    )

    expect(screen.getByText(/远端中继必须使用 HTTPS 地址/)).toBeInTheDocument()
    expect(screen.getByText(/当前密码少于 12 位/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /生成强密码/ }))
    expect(setSecret).toHaveBeenCalled()
    const generated = String(setSecret.mock.calls[0]?.[0] || '')
    expect(generated.length).toBeGreaterThanOrEqual(24)

    rerender(
      <RelaySettingsPanel
        data={null}
        relayEnabled={true}
        setRelayEnabled={vi.fn()}
        relayProvider="cloudflare_worker"
        setRelayProvider={vi.fn()}
        relayEndpoint="https://relay.example.com"
        setRelayEndpoint={vi.fn()}
        relayPairingId="pair-qr-01"
        setRelayPairingId={vi.fn()}
        relaySecretInput={generated}
        setRelaySecretInput={setSecret}
        relayTtlDays={7}
        setRelayTtlDays={vi.fn()}
        relayFallbackEmail={true}
        setRelayFallbackEmail={vi.fn()}
        relayAutoSync={true}
        setRelayAutoSync={vi.fn()}
        relayPullInterval={15}
        setRelayPullInterval={vi.fn()}
        relayBusy={null}
        setRelayBusy={vi.fn()}
        dirty={false}
        setDirty={setDirty}
        handleSave={vi.fn(async () => true)}
        onToast={onToast}
      />,
    )

    await waitFor(() => {
      const linkText = screen.getByText('https://relay.example.com/?pairing_id=pair-qr-01')
      expect(linkText).toBeInTheDocument()
      expect(linkText.textContent).not.toContain(generated)
    })
  })
})
