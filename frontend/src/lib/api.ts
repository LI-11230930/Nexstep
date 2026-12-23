export interface CompanyCheckInfo {
  risk_level: 'pass' | 'warning' | 'severe' | 'unknown' | string
  risk_summary: string
  reg_status?: string
  tags?: string[]
  checked_at?: string
  provider?: string
}

export interface ReviewReason {
  dimension?: string
  evidence?: string
  score?: number
}

export interface PackageSummary {
  package_id: number
  job_id: number
  match_id: number
  resume_pdf_path: string
  diff_md_path: string
  qa: Record<string, string>
  greeting: string
  retry_count: number
  factcheck_status: string
  package_created_at: string
  score: number
  ai_score?: number
  custom_rule_score?: number
  custom_rule_hits?: string[]
  reasons: (ReviewReason | string)[]
  gaps: string[]
  strategy: Record<string, unknown>
  model: string
  source: string
  company: string
  title: string
  cities: string[]
  job_type: string
  deadline: string
  url: string
  apply_channel: string
  company_logo_url?: string
  job_status: string
  jd_text: string
  decision: string
  decision_reason: string
  application_status: string
  company_check?: CompanyCheckInfo
  diff_md_text?: string
  pdf_exists?: boolean
}

export interface PackagesResponse {
  packages: PackageSummary[]
  applications_count: number
  campus_count: number
  intern_count: number
  available_cities?: { city: string; count: number }[]
  global_filter_active: boolean
  global_filter_summary: string
}

export interface DashboardJobItem {
  id: number
  source: string
  source_raw: string
  source_label: string
  company: string
  title: string
  cities: string[]
  job_type: string
  apply_channel: string
  channel_label: string
  deadline: string
  status: string
  url: string
  match_score: number | null
  package_id: number | null
  created_at: string
  custom_passed: boolean
  custom_score: number
  custom_hits: string[]
  company_logo_url?: string
  company_check?: CompanyCheckInfo
}

export interface JobsDashboardResponse {
  status: string
  summary: {
    total_jobs: number
    active_jobs: number
    filtered_out_jobs: number
    matched_jobs: number
    packages_count: number
    unique_companies: number
    recent_24h: number
    custom_filter_active: boolean
    custom_filter_summary: string
    custom_passed_jobs: number
    matched_query_count: number
    returned_count: number
  }
  breakdowns: {
    by_source: { key: string; label: string; count: number; active: number }[]
    by_job_type: { key: string; label: string; count: number }[]
    by_channel: { key: string; label: string; count: number }[]
    top_cities: { city: string; count: number }[]
    daily_trend: { date: string; count: number; manual_count?: number }[]
  }
  recent_runs: {
    id: number
    run_type: string
    status: string
    stats: Record<string, unknown>
    started_at: string
  }[]
  jobs: DashboardJobItem[]
}

export interface ApplicationItem {
  id: number
  job_id: number
  package_id: number | null
  channel: string
  mode: string
  status: string
  submitted_at: string
  notes: string
  updated_at: string
  company: string
  title: string
  cities: string[]
  job_type: string
  url: string
  source: string
  apply_channel: string
  apply_target: string
  company_logo_url?: string
  deadline: string
  jd_text: string
  resume_pdf_path: string
  greeting: string
  qa: Record<string, string>
  score: number | null
}

export interface Stage5OverviewResponse {
  status: string
  reminders: {
    total_alerts: number
    summary_text: string
    deadline_soon?: { company: string; title: string; deadline: string; status: string }[]
    stale_pending?: { company: string; title: string; updated_at: string; status: string }[]
  }
  weekly_report: {
    window_days?: number
    funnel?: {
      total_jobs?: number
      active_jobs?: number
      matches_total?: number
      high_matches_80plus?: number
      packages_visible?: number
      decisions?: { approve?: number; reject?: number; later?: number; pending?: number }
      applications_total?: number
      applications_by_status?: Record<string, number>
      rates?: {
        approval_rate_pct?: number
        submission_rate_pct?: number
        interview_advance_rate_pct?: number
      }
    }
  }
  rejection_tuning: {
    rejected_count: number
    top_keywords: { keyword: string; count: number }[]
    suggested_excluded_keywords: string[]
  }
}

export interface NotificationItem {
  id: number
  title: string
  body: string
  level: string
  category: string
  action_tab: string
  payload: Record<string, unknown>
  delivered_channels: string[]
  is_read: boolean
  created_at: string
}

export interface LlmPresetItem {
  id: string
  label: string
  mode?: 'gemini' | 'openai_compat' | string
  base_url: string
  configured_base_url?: string
  default_model: string
  configured_model?: string
  api_key_env: string
  requires_key?: boolean
  api_key_set?: boolean
  api_key_masked?: string
  hint?: string
}

export interface AppSettingsPayload {
  status?: string
  llm: {
    primary_provider: string
    primary_provider_label?: string
    base_url: string
    default_model: string
    lite_model?: string
    provider_models?: Record<string, string>
    provider_base_urls?: Record<string, string>
    api_key_env: string
    api_key_set: boolean
    api_key_masked: string
    fallback_enabled: boolean
    fallback_provider?: string
    fallback_model: string
  }
  llm_presets?: LlmPresetItem[]
  profile: {
    graduation_year: number
    degree: string
    major: string
    target_roles: string[]
    english_level: string
  }
  preferences: {
    primary_cities: string[]
    secondary_cities: string[]
    excluded_keywords: string[]
    custom_filter: {
      enabled: boolean
      mode: string
      base_score: number
      min_display_score: number
      city_scope: string
      rules: {
        name: string
        field: string
        match_mode: string
        values: string[]
        action: string
        score: number
        enabled: boolean
      }[]
    }
  }
  scoring: {
    min_score_for_package: number
    daily_top_n: number
  }
  company_check: {
    enabled: boolean
    provider: string
    mcp_url: string
    api_key_env: string
    api_key_set: boolean
    api_key_masked: string
    min_score_to_check: number
    cache_days: number
    auto_reject_severe_risk: boolean
  }
  company_check_presets?: { id: string; label: string; mcp_url: string; default_key_env: string; hint?: string }[]
  notifications: {
    provider: string
    email_preset: string
    email_to: string
    smtp_host: string
    smtp_port: number
    smtp_security: string
    smtp_user: string
    smtp_pass_set: boolean
    smtp_pass_masked: string
  }
  cloud_relay: {
    enabled: boolean
    provider: string
    endpoint_url: string
    pairing_id: string
    ttl_days: number
    auto_fallback_to_email: boolean
    auto_sync_enabled?: boolean
    auto_pull_interval_minutes?: number
    relay_secret_set: boolean
    relay_secret_masked: string
  }
  master?: {
    loaded: boolean
    version_tag: string | null
    school?: string
    major?: string
    graduation_year?: number | null
    bullets?: number
    bullets_count?: number
    experiences_count?: number
    skills_count?: number
    demo_url?: string
    certifications?: string[]
    experiences_preview?: {
      organization: string
      role: string
      period: string
      category: string
      bullet_count: number
    }[]
    uploaded_docs?: {
      filename: string
      size_bytes: number
      updated_at: string
    }[]
    updated_at?: string
    qa_count?: number
  }
}

function readApiToken(): string {
  if (typeof document === 'undefined') return ''
  return document.querySelector<HTMLMetaElement>('meta[name="job-auto-token"]')?.content?.trim() || ''
}

function isSensitiveGetUrl(url: string): boolean {
  return (
    url.includes('/api/system/settings') ||
    url.includes('/api/autofill/') ||
    url.includes('/api/relay/stub/')
  )
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const token = readApiToken()
  const method = (init?.method || 'GET').toUpperCase()
  const headers = new Headers(init?.headers)
  if (token && ((method !== 'GET' && method !== 'HEAD') || isSensitiveGetUrl(url))) {
    headers.set('X-JobAuto-Token', token)
  }
  const res = await fetch(url, { ...init, headers })
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const errBody = (await res.json()) as { detail?: string; error?: string }
      detail = errBody.detail || errBody.error || detail
    } catch {
      // ignore json parse failure
    }
    throw new Error(detail)
  }
  return (await res.json()) as T
}

export const api = {
  fetchPackages: (params: {
    decision?: string
    job_type?: string
    min_score?: number
    city?: string
    q?: string
    ignore_global_filter?: boolean
  } = {}) => {
    const sp = new URLSearchParams()
    if (params.decision) sp.set('decision', params.decision)
    if (params.job_type) sp.set('job_type', params.job_type)
    if (params.min_score !== undefined) sp.set('min_score', String(params.min_score))
    if (params.city) sp.set('city', params.city)
    if (params.q) sp.set('q', params.q)
    if (params.ignore_global_filter) sp.set('ignore_global_filter', 'true')
    return requestJson<PackagesResponse>(`/api/packages?${sp.toString()}`)
  },

  fetchPackageDetail: (packageId: number) =>
    requestJson<PackageSummary>(`/api/packages/${packageId}`),

  submitDecision: (packageId: number, decision: 'approve' | 'reject' | 'later', reason = '') =>
    requestJson<{ status: string; decision_id: number; application_id: number | null }>(
      `/api/packages/${packageId}/decision`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reason }),
      },
    ),

  fetchJobsDashboard: (params: { source?: string; job_type?: string; status?: string; q?: string; only_custom_matched?: boolean; limit?: number } = {}) => {
    const sp = new URLSearchParams()
    if (params.source) sp.set('source', params.source)
    if (params.job_type) sp.set('job_type', params.job_type)
    if (params.status) sp.set('status', params.status)
    if (params.q) sp.set('q', params.q)
    if (params.only_custom_matched) sp.set('only_custom_matched', 'true')
    if (params.limit) sp.set('limit', String(params.limit))
    return requestJson<JobsDashboardResponse>(`/api/data/jobs-dashboard?${sp.toString()}`)
  },

  verifyCompany: (company: string, force = false) =>
    requestJson<{ status: string; company_check: CompanyCheckInfo }>('/api/company-check/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company, force }),
    }),

  batchFreeCompanyCheck: (limit = 50) =>
    requestJson<{ status: string; processed: number; tier1_cleared: number; tier2_pass: number; tier2_warning: number; tier2_severe: number }>(
      '/api/company-check/batch-free',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit, probe_website: true }),
      },
    ),

  archiveExpiredJobs: () =>
    requestJson<{ status: string; checked: number; archived: number }>('/api/data/archive-expired', {
      method: 'POST',
    }),

  fetchApplications: (params: { status?: string; job_type?: string } = {}) => {
    const sp = new URLSearchParams()
    if (params.status) sp.set('status', params.status)
    if (params.job_type) sp.set('job_type', params.job_type)
    return requestJson<{ applications: ApplicationItem[] }>(`/api/applications?${sp.toString()}`)
  },

  updateApplicationStatus: (applicationId: number, status: string, notes?: string) =>
    requestJson<{ status: string }>(`/api/applications/${applicationId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, notes }),
    }),

  openApplicationInEdge: (applicationId: number) =>
    requestJson<{ status: string; ok?: boolean }>(`/api/applications/${applicationId}/open-edge`, {
      method: 'POST',
    }),

  prepareDelivery: () =>
    requestJson<{ status: string; prepared_count: number; checklist_path: string }>('/api/prepare-delivery', {
      method: 'POST',
    }),

  exportAutofill: () =>
    requestJson<{ status: string; backup_path?: string; basic_fields_filled?: number }>('/api/export-autofill', {
      method: 'POST',
    }),

  fetchStage5Overview: (days = 7) =>
    requestJson<Stage5OverviewResponse>(`/api/stage5/overview?days=${days}`),

  applyRejectionTuning: (keywords?: string[]) =>
    requestJson<{ status: string; added_keywords: string[] }>('/api/stage5/apply-rejection-tuning', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keywords }),
    }),

  triggerExpandOnly: () =>
    requestJson<{
      status: string
      steps?: {
        sync?: { sources?: Record<string, { inserted?: number; updated?: number }> }
        edge_takeover?: {
          active?: boolean
          skipped?: boolean
          reason?: string
          inserted?: number
          updated?: number
        }
      }
    }>('/api/stage5/expand-only', { method: 'POST' }),

  triggerSyncAllSources: () =>
    requestJson<{
      status: string
      detected_sources: string[]
      sources_count: number
      total_inserted: number
      total_updated: number
      expired_archived: number
      errors: string[]
    }>('/api/stage5/sync-all-sources', { method: 'POST' }),

  triggerRunScreen: () =>
    requestJson<{
      status: string
      steps?: {
        stage2?: {
          packages_built?: number
          skipped?: boolean
          reason?: string
          match?: { scored?: number; high_score_count?: number }
        }
      }
    }>('/api/stage5/run-screen', { method: 'POST' }),

  fetchNotifications: (unreadOnly = false) =>
    requestJson<{ status: string; unread_count: number; items: NotificationItem[] }>(
      `/api/notifications?unread_only=${unreadOnly ? 'true' : 'false'}&limit=50`,
    ),

  markNotificationsRead: (ids?: number[]) =>
    requestJson<{ status: string; marked: number; unread_count: number }>('/api/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ids ?? null }),
    }),

  sendTestNotification: () =>
    requestJson<{ status: string }>('/api/notifications/test', { method: 'POST' }),

  fetchSettings: () => requestJson<AppSettingsPayload>('/api/system/settings'),

  saveSettings: (payload: Record<string, unknown>) =>
    requestJson<{ status: string; updated_env_keys?: string[] }>('/api/system/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  importResume: (payload: {
    filename: string
    content_text?: string
    content_base64?: string
    auto_sync_profile?: boolean
  }) =>
    requestJson<{
      status: string
      master_id: number
      version_tag: string
      saved_path: string
      bullets_count: number
      experiences_count?: number
      skills_count?: number
      school?: string
      major?: string
      graduation_year?: number
      parsed_with_llm?: boolean
      synced_profile?: Record<string, unknown>
      extracted_chars?: number
    }>('/api/system/import-resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  importResumeBatch: (payload: {
    files: { filename: string; content_text?: string; content_base64?: string }[]
    auto_sync_profile?: boolean
  }) =>
    requestJson<{
      status: string
      imported_count: number
      imported_files: string[]
      bullets_count?: number
      experiences_count?: number
      parsed_with_llm?: boolean
      uploaded_docs?: { filename: string; size_bytes: number; updated_at: string }[]
    }>('/api/system/import-resume-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteMasterDoc: (filename: string) =>
    requestJson<{
      status: string
      deleted_filename: string
      rebuilt?: boolean
      bullets_count?: number
      uploaded_docs?: { filename: string; size_bytes: number; updated_at: string }[]
    }>(`/api/system/master-docs/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
    }),

  testLlm: () =>
    requestJson<{ ok?: boolean; status?: string; provider?: string; model?: string; message?: string; error?: string }>(
      '/api/system/test-llm',
      { method: 'POST' },
    ),
  testCompanyCheck: () =>
    requestJson<{ status: string; message?: string; error?: string }>('/api/system/test-company-check', { method: 'POST' }),
  testEmail: () => requestJson<{ status: string; error?: string }>('/api/system/test-email', { method: 'POST' }),

  seedDemoWorkspace: () =>
    requestJson<{ status: string; packages_created: number }>('/api/system/seed-demo', { method: 'POST' }),

  launchBrowser: () =>
    requestJson<{ status: string; message?: string; error?: string }>('/api/system/launch-browser', {
      method: 'POST',
    }),

  fetchRelayStatus: () =>
    requestJson<{
      status: string
      enabled: boolean
      provider: string
      auto_sync_enabled?: boolean
      auto_pull_interval_minutes?: number
      sync_state?: {
        last_push_at: string
        last_push_count: number
        last_pull_at: string
        last_pull_applied: number
        last_error: string
      }
      mode?: string
      configured?: boolean
      note?: string
    }>('/api/relay/status'),

  pushRelay: (limit = 20) =>
    requestJson<{ status: string; pushed_count?: number; mode?: string; error?: string }>(
      `/api/relay/push?limit=${limit}&decision_filter=pending`,
      { method: 'POST' },
    ),

  pullRelay: () =>
    requestJson<{ status: string; applied_count?: number; error?: string }>('/api/relay/pull', {
      method: 'POST',
    }),

  fetchResumeTemplates: () =>
    requestJson<{
      status: string
      default_template: string
      templates: {
        id: string
        name: string
        tagline: string
        best_for: string
        style_note: string
        accent_hex: string
      }[]
    }>('/api/resume/templates'),

  rerenderPackageTemplate: (packageId: number, templateId: string) =>
    requestJson<{ status: string; package_id: number; template_id: string }>(`/api/packages/${packageId}/rerender`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ template_id: templateId }),
    }),

  fetchOutreachCandidates: (dailyCap = 25) =>
    requestJson<{
      status: string
      sent_today: number
      daily_cap: number
      remaining_today: number
      candidates: {
        application_id: number
        job_id: number
        platform: string
        platform_label: string
        company: string
        title: string
        cities: string[]
        url: string
        status: string
        resume_pdf_path: string
        pdf_exists: boolean
        greeting: string
        already_sent: boolean
      }[]
    }>(`/api/outreach/candidates?daily_cap=${dailyCap}`),

  executeOutreachBatch: (payload: {
    items: {
      application_id: number
      job_id: number
      platform: string
      company: string
      title: string
      url: string
      greeting: string
      send_resume: boolean
    }[]
    send_resume_when_allowed: boolean
    daily_cap: number
  }) =>
    requestJson<{
      status: string
      sent_count: number
      halted: boolean
      halt_reason: string
      results: { application_id: number; company: string; status: string; detail: string }[]
    }>('/api/outreach/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  fetchPackageResumeDraft: (packageId: number) =>
    requestJson<{
      status: string
      package_id: number
      template_id: string
      summary: string
      selected: {
        id: string
        org: string
        role: string
        period: string
        original: string
        rewritten: string
      }[]
      ats_report?: {
        must_have: string[]
        nice_to_have: string[]
        coverage_pct: number
        hit_keywords: string[]
        missing_keywords: string[]
        gap_guidance: string
      }
    }>(`/api/packages/${packageId}/resume-draft`),

  polishPackageBullet: (
    packageId: number,
    payload: { original: string; rewritten: string },
  ) =>
    requestJson<{
      status: string
      package_id: number
      rewritten: string
      reason: string
      factcheck_passed: boolean
    }>(`/api/packages/${packageId}/polish-bullet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  savePackageResumeDraft: (
    packageId: number,
    payload: {
      summary: string
      selected: { id: string; rewritten: string }[]
      template_id?: string
    },
  ) =>
    requestJson<{
      status: string
      package_id: number
      template_id: string
      pdf_meta?: Record<string, unknown>
    }>(`/api/packages/${packageId}/resume-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  fetchPackageResumeDoc: (packageId: number, templateId?: string) =>
    requestJson<{
      status: string
      package_id: number
      doc: ResumeDocumentData
      ats_report?: {
        must_have: string[]
        nice_to_have: string[]
        coverage_pct: number
        hit_keywords: string[]
        missing_keywords: string[]
        gap_guidance: string
      }
    }>(
      templateId
        ? `/api/packages/${packageId}/resume-doc?template_id=${encodeURIComponent(templateId)}`
        : `/api/packages/${packageId}/resume-doc`,
    ),

  savePackageResumeDoc: (
    packageId: number,
    payload: { doc: ResumeDocumentData; rendered_html: string },
  ) =>
    requestJson<{
      status: string
      package_id: number
      template_id: string
      pdf_meta?: { page_count?: number; scroll_height_px?: number }
    }>(`/api/packages/${packageId}/resume-doc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  undoDecision: (packageId: number) =>
    requestJson<{
      status: string
      package_id: number
      undone_decision: string | null
      removed_draft_application?: boolean
    }>(`/api/packages/${packageId}/undo-decision`, { method: 'POST' }),

  trashPackage: (packageId: number) =>
    requestJson<{
      status: string
      package_id: number
      job_id: number
      deleted_at: string
      removed_applications: number
    }>(`/api/packages/${packageId}/trash`, { method: 'POST' }),

  fetchTrashPackages: () =>
    requestJson<{
      status: string
      count: number
      items: {
        package_id: number
        job_id: number
        company: string
        title: string
        score: number
        cities: string[]
        job_type: string
        decision: string
        deleted_at: string
        source: string
        is_manual?: number
      }[]
    }>('/api/trash/packages'),

  restoreTrashPackage: (packageId: number) =>
    requestJson<{ status: string; package_id: number; restored: boolean }>(
      `/api/trash/packages/${packageId}/restore`,
      { method: 'POST' },
    ),

  permanentlyDeleteTrashPackage: (packageId: number) =>
    requestJson<{ status: string; package_id: number; deleted: boolean }>(
      `/api/trash/packages/${packageId}`,
      { method: 'DELETE' },
    ),

  emptyTrash: () =>
    requestJson<{ status: string; deleted_count: number }>('/api/trash/empty', {
      method: 'POST',
    }),

  fetchEmailPreview: (packageId: number) =>
    requestJson<{
      status: string
      package_id: number
      company: string
      title: string
      to_email: string
      subject: string
      body: string
      attachment_exists: boolean
      attachment_name: string
      smtp_ready: boolean
      missing_smtp_env: string[]
      self_email: string
      self_test_passed: boolean
      already_sent_via_email: boolean
    }>(`/api/packages/${packageId}/email-preview`),

  sendEmailApplication: (
    packageId: number,
    payload: { to_email: string; subject: string; body: string; test_mode: boolean },
  ) =>
    requestJson<{
      status: string
      test_mode: boolean
      recipient?: string
      recipient_domain?: string
      attachment_name?: string
      application_status?: string
      self_test_passed?: boolean
    }>(`/api/packages/${packageId}/email-send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  fetchQuickCopyFields: () =>
    requestJson<{
      status: string
      fields: { key: string; label: string; value: string }[]
    }>('/api/autofill/quick-fields'),

  parseJobsText: (rawText: string, mode: 'auto' | 'single' | 'split' = 'split') =>
    requestJson<{
      status: string
      parser: 'llm' | 'fallback'
      notice?: string
      jobs: {
        company: string
        title: string
        cities: string[]
        job_type: string
        url?: string
        email?: string
        deadline?: string
        jd_text: string
      }[]
    }>('/api/jobs/parse-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw_text: rawText, mode }),
    }),

  importParsedJobs: (
    jobs: {
      company: string
      title: string
      cities: string[] | string
      job_type: string
      url?: string
      email?: string
      deadline?: string
      jd_text: string
    }[],
  ) =>
    requestJson<{ status: string; total: number; inserted: number; updated: number }>('/api/jobs/import-parsed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobs }),
    }),

  fetchSourceAccounts: () =>
    requestJson<{
      status: string
      cdp_available: boolean
      sync_error?: string
      platforms: {
        id: string
        name: string
        home_url: string
        messages_url: string
        supports_live_scan: boolean
        description: string
        job_count: number
        status: 'logged_in' | 'needs_login' | 'unknown' | 'error'
        account_name: string
        unread_count: number
        invitation_count: number
        invitations: {
          hr_name: string
          company: string
          job_title: string
          message: string
          time: string
          unread: number
          is_invitation?: boolean
          url: string
        }[]
        checked_at: string
        note: string
      }[]
    }>('/api/accounts/sources'),

  syncSourceAccounts: (platform?: string) =>
    requestJson<{
      status: string
      cdp_available: boolean
      sync_error?: string
      platforms: {
        id: string
        name: string
        home_url: string
        messages_url: string
        supports_live_scan: boolean
        description: string
        job_count: number
        status: 'logged_in' | 'needs_login' | 'unknown' | 'error'
        account_name: string
        unread_count: number
        invitation_count: number
        invitations: {
          hr_name: string
          company: string
          job_title: string
          message: string
          time: string
          unread: number
          is_invitation?: boolean
          url: string
        }[]
        checked_at: string
        note: string
      }[]
    }>('/api/accounts/sources/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(platform ? { platform } : {}),
    }),

  openSourceAccount: (platform: string, target: 'messages' | 'home' = 'messages') =>
    requestJson<{ status: string; platform: string; url: string; ok?: boolean; error?: string }>(
      `/api/accounts/sources/${encodeURIComponent(platform)}/open?target=${target}`,
      { method: 'POST' },
    ),

  tailorSingleJob: (jobId: number) =>
    requestJson<{
      status: string
      already_exists: boolean
      existing_location?: 'review' | 'queue' | 'trash'
      existing_location_label?: string
      package_id: number
      score?: number
      company: string
      title: string
    }>(`/api/jobs/${jobId}/tailor`, { method: 'POST' }),
}

export interface ResumeDocumentData {
  basic: {
    name: string
    targetRole: string
    companyTarget: string
    location: string
    phone: string
    email: string
    demoUrl?: string
    politicalStatus?: string
    status: string
    photoDataUrl: string
    tagPills?: string[]
  }
  education: {
    id: string
    school: string
    college: string
    major: string
    degree: string
    period: string
    courses: string
  }[]
  internships: {
    id: string
    org: string
    role: string
    period: string
    bullets: { id: string; original: string; text: string }[]
  }[]
  projects: {
    id: string
    org: string
    role: string
    period: string
    bullets: { id: string; original: string; text: string }[]
  }[]
  skills: { id: string; category: string; name: string; level: string }[]
  certifications: string[]
  summary: string
  customSections: { id: string; title: string; content: string }[]
  style: {
    templateId: 'obsidian_column' | 'executive_classic' | 'banner_modern' | 'editorial_academic' | string
    accentColor: string
    fontFamily: 'sans' | 'serif' | 'yahei' | string
    fontSize: number
    lineHeight: number
    sectionGap: number
    pagePadding: number
  }
  modules: { id: string; label: string; visible: boolean }[]
}
