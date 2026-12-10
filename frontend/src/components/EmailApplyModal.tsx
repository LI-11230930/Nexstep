import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileText, Mail, Send, ShieldCheck, X } from 'lucide-react'
import { api } from '../lib/api'
import { Button } from './ui/Button'

interface EmailApplyModalProps {
  packageId: number | null
  onClose: () => void
  onSent: () => void
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

export function EmailApplyModal({ packageId, onClose, onSent, onToast }: EmailApplyModalProps) {
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState<'test' | 'real' | null>(null)
  const [company, setCompany] = useState('')
  const [title, setTitle] = useState('')
  const [toEmail, setToEmail] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [attachmentExists, setAttachmentExists] = useState(false)
  const [attachmentName, setAttachmentName] = useState('')
  const [smtpReady, setSmtpReady] = useState(false)
  const [missingEnv, setMissingEnv] = useState<string[]>([])
  const [selfEmail, setSelfEmail] = useState('')
  const [selfTestPassed, setSelfTestPassed] = useState(false)
  const [alreadySent, setAlreadySent] = useState(false)
  const [confirmChecked, setConfirmChecked] = useState(false)

  useEffect(() => {
    if (!packageId) return
    let cancelled = false
    setLoading(true)
    setConfirmChecked(false)
    void api
      .fetchEmailPreview(packageId)
      .then((res) => {
        if (cancelled) return
        setCompany(res.company)
        setTitle(res.title)
        setToEmail(res.to_email || '')
        setSubject(res.subject || '')
        setBody(res.body || '')
        setAttachmentExists(Boolean(res.attachment_exists))
        setAttachmentName(res.attachment_name || '')
        setSmtpReady(Boolean(res.smtp_ready))
        setMissingEnv(res.missing_smtp_env || [])
        setSelfEmail(res.self_email || '')
        setSelfTestPassed(Boolean(res.self_test_passed))
        setAlreadySent(Boolean(res.already_sent_via_email))
      })
      .catch((err) => {
        if (!cancelled) onToast(err instanceof Error ? err.message : '读取邮箱直投预览失败', 'error')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [onToast, packageId])

  if (!packageId) return null

  const handleSend = async (testMode: boolean) => {
    if (!testMode && !confirmChecked) {
      onToast('请先勾选确认收件 HR 邮箱、主题与定制 PDF 附件无误', 'error')
      return
    }
    setSending(testMode ? 'test' : 'real')
    try {
      const res = await api.sendEmailApplication(packageId, {
        to_email: toEmail.trim(),
        subject: subject.trim(),
        body: body.trim(),
        test_mode: testMode,
      })
      if (testMode) {
        setSelfTestPassed(true)
        onToast(`测试邮件已发送至你的邮箱（${res.recipient}），请检查附件与排版`, 'ok')
      } else {
        onToast(`已正式投递至 ${company} HR 邮箱并自动流转状态为「已投递」`, 'ok')
        onSent()
        onClose()
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '邮件发送失败', 'error')
    } finally {
      setSending(null)
    }
  }

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-13 z-50 flex items-center justify-center bg-black/45 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-[660px] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="企业 HR 邮箱直投"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-[var(--accent)]" />
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">企业 HR 邮箱直投（安全门禁）</h2>
              <p className="text-[11.5px] text-[var(--text-muted)]">
                {company} · {title}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-5 text-[12.5px]">
          {loading ? (
            <div className="py-10 text-center text-[var(--text-muted)]">正在加载定制 PDF 与邮件模板...</div>
          ) : (
            <>
              {!smtpReady && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-[12px] text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    尚未配置完整 SMTP 发件凭据（缺少：{missingEnv.join(', ')}）。请先前往「设置 → 通知提醒」完成个人邮箱 SMTP 配置。
                  </div>
                </div>
              )}

              {alreadySent && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-700 dark:text-amber-300">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>该岗位已通过邮箱直投发送过，系统已自动锁定防重复投递。</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3">
                <label className="space-y-1">
                  <span className="text-[12px] font-medium text-[var(--text-primary)]">收件 HR 邮箱</span>
                  <input
                    type="email"
                    value={toEmail}
                    onChange={(e) => setToEmail(e.target.value)}
                    placeholder="例如：campus@company.com"
                    className="h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[12px] font-medium text-[var(--text-primary)]">邮件主题</span>
                  <input
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="h-9 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[12px] font-medium text-[var(--text-primary)]">邮件正文</span>
                  <textarea
                    rows={5}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-3 text-[12.5px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-[12px]">
                  <FileText className="h-4 w-4 text-[var(--accent)]" />
                  <span className="font-medium text-[var(--text-primary)]">
                    {attachmentExists ? `已挂载单页 PDF：${attachmentName}` : '未找到定制 PDF，请先在审阅台保存生成'}
                  </span>
                </div>
                {selfTestPassed && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    已完成自测发信
                  </span>
                )}
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] px-3.5 py-2.5 text-[12px] text-[var(--text-primary)] select-none">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={(e) => setConfirmChecked(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                />
                <span>我已亲眼核对收件 HR 邮箱、邮件主题、正文与 PDF 附件无误，确认人工正式投递</span>
              </label>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <Button
            variant="outline"
            size="sm"
            disabled={loading || !smtpReady || !attachmentExists || sending !== null}
            onClick={() => void handleSend(true)}
            title={selfEmail ? `仅发送到 ${selfEmail}` : '请先在设置中配置个人邮箱'}
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            {sending === 'test' ? '自测发送中...' : '1. 先发测试邮件给自己'}
          </Button>

          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              取消
            </Button>
            <Button
              variant="signal"
              size="sm"
              disabled={loading || !smtpReady || !attachmentExists || alreadySent || !confirmChecked || sending !== null}
              onClick={() => void handleSend(false)}
            >
              <Send className="h-3.5 w-3.5" />
              {sending === 'real' ? '正式投递中...' : '2. 确认正式直投 HR'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
