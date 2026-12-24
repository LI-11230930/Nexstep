import { useState } from 'react'
import { Download, RotateCcw, Sparkles, Sliders } from 'lucide-react'
import { Button } from '../../components/ui/Button'

interface GeneralSettingsPanelProps {
  onOpenOnboarding?: () => void
  onResetClosePref?: () => void
  onToast: (text: string, tone?: 'ok' | 'error' | 'info') => void
}

export function GeneralSettingsPanel({
  onOpenOnboarding,
  onResetClosePref,
  onToast,
}: GeneralSettingsPanelProps) {
  const [checkingUpdate, setCheckingUpdate] = useState(false)

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true)
    try {
      const bridge = window.jobAutoDesktop
      if (bridge?.checkUpdates) {
        const info = await bridge.checkUpdates()
        if (info.ok && info.latest_tag) {
          onToast(
            info.has_update
              ? `发现新版本 ${info.latest_tag}（当前 ${info.current_version}），即将打开安装包下载`
              : `当前已是最新版本 (${info.current_version})`,
            info.has_update ? 'ok' : 'info',
          )
          const target = info.installer_url || info.html_url
          if (info.has_update && target) window.open(target, '_blank', 'noopener,noreferrer')
        } else {
          onToast('暂未检测到 GitHub Release 新版本，可前往 Releases 页面查看', 'info')
        }
        return
      }
      window.open('https://github.com/LINK01LI/Nexstep/releases', '_blank', 'noopener,noreferrer')
    } finally {
      setCheckingUpdate(false)
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">通用与桌面端行为</h2>
        <p className="text-[12px] text-[var(--text-secondary)]">
          管理窗口关闭策略、初始化欢迎引导以及 GitHub Release 安装包更新检查
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text-primary)]">
              <Sliders className="h-4 w-4 text-[var(--accent)]" />
              <span>关闭主窗口时的默认动作</span>
            </div>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
              若之前勾选了「记住我的选择」，可随时在此重置，下次点击右上角关闭按钮将重新询问最小化托盘或彻底退出。
            </p>
          </div>
          {onResetClosePref && (
            <Button variant="outline" size="sm" onClick={onResetClosePref}>
              <RotateCcw className="h-3.5 w-3.5" />
              重置关闭询问
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text-primary)]">
              <Sparkles className="h-4 w-4 text-[var(--accent)]" />
              <span>初始化欢迎引导</span>
            </div>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
              重新打开首次启动时的配置引导页，快速检查 AI 模型、基础简历母版与筛选偏好。
            </p>
          </div>
          {onOpenOnboarding && (
            <Button variant="outline" size="sm" onClick={onOpenOnboarding}>
              重新体验引导
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-1)] p-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text-primary)]">
              <Download className="h-4 w-4 text-[var(--accent)]" />
              <span>版本检查与 GitHub Release 安装包</span>
            </div>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
              直接查询仓库最新 Release 版本，发现新版本时自动定位 Windows `.exe` 安装包直链。
            </p>
          </div>
          <Button variant="signal" size="sm" disabled={checkingUpdate} onClick={() => void handleCheckUpdates()}>
            <Download className="h-3.5 w-3.5" />
            {checkingUpdate ? '检查中...' : '检查新版本'}
          </Button>
        </div>
      </div>
    </div>
  )
}
