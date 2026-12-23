import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, DownloadCloud, KeyRound, QrCode, RefreshCw, ShieldAlert, ShieldCheck, UploadCloud } from 'lucide-react'
import QRCode from 'qrcode'
import { api, type AppSettingsPayload } from '../../lib/api'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'

interface RelaySettingsPanelProps {
  data: AppSettingsPayload | null
  relayEnabled: boolean
  setRelayEnabled: (v: boolean) => void
  relayProvider: string
  setRelayProvider: (v: string) => void
  relayEndpoint: string
  setRelayEndpoint: (v: string) => void
  relayPairingId: string
  setRelayPairingId: (v: string) => void
  relaySecretInput: string
  setRelaySecretInput: (v: string) => void
  relayTtlDays: number
  setRelayTtlDays: (v: number) => void
  relayFallbackEmail: boolean
  setRelayFallbackEmail: (v: boolean) => void
  relayAutoSync: boolean
  setRelayAutoSync: (v: boolean) => void
  relayPullInterval: number
  setRelayPullInterval: (v: number) => void
  relayBusy: 'push' | 'pull' | null
  setRelayBusy: (v: 'push' | 'pull' | null) => void
  dirty: boolean
  setDirty: (v: boolean) => void
  handleSave: () => Promise<boolean>
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

function formatSyncTime(iso?: string): string {
  if (!iso) return '暂无记录'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function RelaySettingsPanel({
  data,
  relayEnabled,
  setRelayEnabled,
  relayProvider,
  setRelayProvider,
  relayEndpoint,
  setRelayEndpoint,
  relayPairingId,
  setRelayPairingId,
  relaySecretInput,
  setRelaySecretInput,
  relayTtlDays,
  setRelayTtlDays,
  relayFallbackEmail,
  setRelayFallbackEmail,
  relayAutoSync,
  setRelayAutoSync,
  relayPullInterval,
  setRelayPullInterval,
  relayBusy,
  setRelayBusy,
  dirty,
  setDirty,
  handleSave,
  onToast,
}: RelaySettingsPanelProps) {
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [syncState, setSyncState] = useState<{
    last_push_at: string
    last_push_count: number
    last_pull_at: string
    last_pull_applied: number
    last_error: string
  } | null>(null)

  const isRelayEndpointSafe = useMemo(() => {
    const raw = relayEndpoint.trim()
    if (!raw) return true
    try {
      const u = new URL(raw)
      if (u.protocol === 'https:') return true
      if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1')) {
        return true
      }
      return false
    } catch {
      return false
    }
  }, [relayEndpoint])

  const mobileLink = useMemo(() => {
    const base = relayEndpoint.trim().replace(/\/+$/, '')
    if (!base || !isRelayEndpointSafe || !/^https?:\/\//i.test(base)) return ''
    const pid = relayPairingId.trim()
    return pid ? `${base}/?pairing_id=${encodeURIComponent(pid)}` : `${base}/`
  }, [relayEndpoint, relayPairingId, isRelayEndpointSafe])

  const generateStrongSecret = useCallback(() => {
    const bytes = new Uint8Array(24)
    window.crypto.getRandomValues(bytes)
    let bin = ''
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i])
    const generated = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
    setRelaySecretInput(generated)
    setDirty(true)
    onToast('已生成 32 位高强度随机加密口令，请保存后同步记录到你的密码管理器', 'ok')
  }, [onToast, setDirty, setRelaySecretInput])

  useEffect(() => {
    if (!mobileLink) {
      setQrDataUrl('')
      return
    }
    let cancelled = false
    void QRCode.toDataURL(mobileLink, {
      width: 176,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('')
      })
    return () => {
      cancelled = true
    }
  }, [mobileLink])

  const loadStatus = useCallback(async () => {
    try {
      const st = await api.fetchRelayStatus()
      if (st.sync_state) setSyncState(st.sync_state)
    } catch {
      // ignore transient status fetch error
    }
  }, [])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
            Cloudflare 零知识端到端加密中继（手机异地审阅）
          </h2>
          <p className="text-[12px] text-[var(--text-secondary)]">
            本地 AES-GCM 加密后仅上传精简岗位摘要至你的私有 Cloudflare Worker 域名，手机端扫码直达并输入口令即可解密审阅
          </p>
        </div>
        <Badge tone={relayEnabled ? 'pass' : 'neutral'}>{relayEnabled ? '加密中继已开启' : '未开启'}</Badge>
      </div>

      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-4 py-3">
        <div>
          <div className="text-[13px] font-semibold text-[var(--text-primary)]">启用端到端加密云中继</div>
          <div className="text-[11.5px] text-[var(--text-secondary)]">
            开启后支持采岗后自动加密推送，以及启动/定时静默拉取手机端审批并弹系统通知
          </div>
        </div>
        <input
          type="checkbox"
          checked={relayEnabled}
          onChange={(e) => {
            setRelayEnabled(e.target.checked)
            setDirty(true)
          }}
          className="h-4 w-4 accent-[var(--accent)]"
        />
      </label>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <label className="space-y-1 text-[12px]">
          <span className="font-medium text-[var(--text-primary)]">中继服务模式</span>
          <select
            value={relayProvider}
            onChange={(e) => {
              setRelayProvider(e.target.value)
              setDirty(true)
            }}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          >
            <option value="cloudflare_worker">Cloudflare Workers 私有中继（推荐）</option>
            <option value="local_stub">本机回环测试模式（local_stub）</option>
          </select>
        </label>

        <label className="space-y-1 text-[12px]">
          <span className="font-medium text-[var(--text-primary)]">云端密文自动销毁天数（TTL）</span>
          <input
            type="number"
            min={1}
            max={30}
            value={relayTtlDays}
            onChange={(e) => {
              setRelayTtlDays(Number(e.target.value) || 7)
              setDirty(true)
            }}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
        </label>

        <label className="space-y-1 text-[12px] sm:col-span-2">
          <span className="font-medium text-[var(--text-primary)]">Cloudflare 指定域名（Endpoint URL）</span>
          <input
            type="url"
            value={relayEndpoint}
            placeholder="例如：https://your-relay.workers.dev"
            onChange={(e) => {
              setRelayEndpoint(e.target.value)
              setDirty(true)
            }}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
          {!isRelayEndpointSafe && (
            <span className="flex items-center gap-1 text-[11px] text-[var(--rose)]">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              远端中继必须使用 HTTPS 地址（仅本机 127.0.0.1 / localhost 允许 HTTP 调试）
            </span>
          )}
        </label>

        <label className="space-y-1 text-[12px]">
          <span className="font-medium text-[var(--text-primary)]">登录账户名 / 配对 ID（Pairing ID）</span>
          <input
            type="text"
            value={relayPairingId}
            placeholder="电脑端与手机端填写一致的独立账户名"
            onChange={(e) => {
              setRelayPairingId(e.target.value)
              setDirty(true)
            }}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
          <span className="block text-[10.5px] text-[var(--text-muted)]">
            账户名全网独立唯一：首次绑定后不可被其他密码重复使用，保存时自动校验。
          </span>
        </label>

        <label className="space-y-1 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--text-primary)]">端到端加密密码（仅存本机 .env）</span>
            <div className="flex items-center gap-2">
              {data?.cloud_relay?.relay_secret_set && (
                <span className="font-mono text-[10.5px] text-emerald-600 dark:text-emerald-400">
                  已设置 {data.cloud_relay.relay_secret_masked}
                </span>
              )}
              <button
                type="button"
                onClick={generateStrongSecret}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--accent)] hover:bg-[var(--bg-surface-2)]"
              >
                <KeyRound className="h-3 w-3" />
                生成强密码
              </button>
            </div>
          </div>
          <input
            type="password"
            value={relaySecretInput}
            placeholder={data?.cloud_relay?.relay_secret_set ? '留空保持原密码，输入则更新' : '至少 12 位强密码（推荐点击右侧生成）'}
            onChange={(e) => {
              setRelaySecretInput(e.target.value)
              setDirty(true)
            }}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
          {relaySecretInput.trim().length > 0 && relaySecretInput.trim().length < 12 && (
            <span className="block text-[10.5px] text-[var(--rose)]">
              当前密码少于 12 位，保存时将被拒绝，请加长或使用「生成强密码」。
            </span>
          )}
        </label>
      </div>

      {/* Auto Bidirectional Sync Controls */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex cursor-pointer select-none items-center gap-2 text-[12.5px] font-medium text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={relayAutoSync}
              onChange={(e) => {
                setRelayAutoSync(e.target.checked)
                setDirty(true)
              }}
              className="accent-[var(--accent)]"
            />
            <RefreshCw className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>开启自动双向同步（采岗后自动推送 + 启动与定时静默拉取手机审批）</span>
          </label>
          <div className="flex items-center gap-2 text-[12px]">
            <span className="text-[var(--text-muted)]">拉取间隔</span>
            <select
              disabled={!relayAutoSync}
              value={relayPullInterval}
              onChange={(e) => {
                setRelayPullInterval(Number(e.target.value) || 15)
                setDirty(true)
              }}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)] disabled:opacity-50"
            >
              <option value={5}>每 5 分钟</option>
              <option value={15}>每 15 分钟（推荐）</option>
              <option value={30}>每 30 分钟</option>
              <option value={60}>每 60 分钟</option>
            </select>
          </div>
        </div>
        {syncState && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-muted)]">
            <span>
              上次推送：{formatSyncTime(syncState.last_push_at)}
              {syncState.last_push_at ? `（${syncState.last_push_count} 份）` : ''}
            </span>
            <span>
              上次拉取：{formatSyncTime(syncState.last_pull_at)}
              {syncState.last_pull_at ? `（同步 ${syncState.last_pull_applied} 条）` : ''}
            </span>
            {syncState.last_error && (
              <span className="text-[var(--rose)]">最近异常：{syncState.last_error}</span>
            )}
          </div>
        )}
      </div>

      {/* Mobile Pairing QR Code Card */}
      {mobileLink && qrDataUrl && (
        <div className="flex flex-col items-start gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-4 sm:flex-row sm:items-center">
          <div className="shrink-0 rounded-xl border border-[var(--border-subtle)] bg-white p-2 shadow-sm">
            <img src={qrDataUrl} alt="手机扫码直达二维码" className="h-[144px] w-[144px] block" />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--text-primary)]">
              <QrCode className="h-4 w-4 text-[var(--accent)]" />
              <span>手机扫码直达审阅台</span>
            </div>
            <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              使用手机相机或微信扫一扫，自动打开你的私有云中继页面并预填配对账户名（<span className="font-mono">{relayPairingId.trim() || '未填'}</span>）。
            </p>
            <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>安全保障：二维码仅包含中继域名与配对账户名，绝不包含端到端加密密码。</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Button
                variant="outline"
                size="xs"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(mobileLink)
                    onToast('已复制手机直达链接', 'ok')
                  } catch {
                    onToast('复制失败，请手动复制域名', 'error')
                  }
                }}
              >
                <Copy className="h-3 w-3" />
                复制直达链接
              </Button>
              <span className="truncate max-w-[320px] font-mono text-[10.5px] text-[var(--text-muted)]">
                {mobileLink}
              </span>
            </div>
          </div>
        </div>
      )}

      <label className="inline-flex cursor-pointer select-none items-center gap-2 text-[12px] text-[var(--text-secondary)]">
        <input
          type="checkbox"
          checked={relayFallbackEmail}
          onChange={(e) => {
            setRelayFallbackEmail(e.target.checked)
            setDirty(true)
          }}
          className="accent-[var(--accent)]"
        />
        云端中继不可达时自动回退为邮件简报提醒
      </label>

      <div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--border-subtle)] pt-3.5">
        <Button
          variant="signal"
          size="sm"
          disabled={relayBusy !== null}
          onClick={async () => {
            if (dirty) {
              const ok = await handleSave()
              if (!ok) return
            }
            setRelayBusy('push')
            try {
              const res = await api.pushRelay(20)
              if (res.error) onToast(res.error, 'error')
              else onToast(`已加密推送 ${res.pushed_count ?? 0} 份待审岗位至云端中继`, 'ok')
              await loadStatus()
            } catch (err) {
              onToast(err instanceof Error ? err.message : '推送云端中继失败', 'error')
            } finally {
              setRelayBusy(null)
            }
          }}
        >
          <UploadCloud className="h-3.5 w-3.5" />
          {relayBusy === 'push' ? '加密推送中...' : '立即加密推送至云端'}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={relayBusy !== null}
          onClick={async () => {
            setRelayBusy('pull')
            try {
              const res = await api.pullRelay()
              if (res.error) onToast(res.error, 'error')
              else onToast(`已拉取并应用 ${res.applied_count ?? 0} 条手机端审阅决策`, 'ok')
              await loadStatus()
            } catch (err) {
              onToast(err instanceof Error ? err.message : '拉取手机端指令失败', 'error')
            } finally {
              setRelayBusy(null)
            }
          }}
        >
          <DownloadCloud className="h-3.5 w-3.5" />
          {relayBusy === 'pull' ? '拉取中...' : '拉取手机端审阅结果'}
        </Button>
      </div>
    </div>
  )
}
