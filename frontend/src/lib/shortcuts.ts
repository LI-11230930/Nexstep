import { useCallback, useEffect, useState } from 'react'

export type ShortcutActionId =
  | 'cmd_palette'
  | 'nav_hub'
  | 'toggle_theme'
  | 'nav_today'
  | 'nav_review'
  | 'nav_data'
  | 'nav_queue'
  | 'nav_insights'
  | 'nav_inbox'
  | 'nav_settings'
  | 'review_next'
  | 'review_prev'
  | 'review_approve'
  | 'review_later'
  | 'review_reject'
  | 'resume_undo'
  | 'resume_redo'

export type ShortcutGroup = '全局与导航' | '审阅台' | '简历工作室'

export interface ShortcutMeta {
  id: ShortcutActionId
  label: string
  description: string
  group: ShortcutGroup
  defaultCombo: string
}

export type ShortcutMap = Record<ShortcutActionId, string>

export const SHORTCUT_STORAGE_KEY = 'nextstop_shortcuts_v1'
const SHORTCUT_CHANGE_EVENT = 'nextstop:shortcuts-changed'

export const SHORTCUT_DEFINITIONS: ShortcutMeta[] = [
  { id: 'cmd_palette', label: '呼出全局命令面板', description: '随时搜索岗位、切换模块或执行快捷指令', group: '全局与导航', defaultCombo: 'Ctrl+K' },
  { id: 'nav_hub', label: '返回空间星环中枢', description: '切回主视觉空间导航台', group: '全局与导航', defaultCombo: 'Alt+0' },
  { id: 'toggle_theme', label: '切换浅色 / 深色模式', description: '即时切换全局明暗极性与玻璃质感', group: '全局与导航', defaultCombo: 'Alt+D' },
  { id: 'nav_today', label: '跳转：今日脉络', description: '打开每日求职推进总览', group: '全局与导航', defaultCombo: 'Alt+1' },
  { id: 'nav_review', label: '跳转：人工审阅', description: '打开 A4 简历工作室与完整 JD 审阅', group: '全局与导航', defaultCombo: 'Alt+2' },
  { id: 'nav_data', label: '跳转：岗位大盘', description: '查看全库岗位趋势与公司折叠列表', group: '全局与导航', defaultCombo: 'Alt+3' },
  { id: 'nav_queue', label: '跳转：投递队列', description: '管理待投递与已投递看板', group: '全局与导航', defaultCombo: 'Alt+4' },
  { id: 'nav_insights', label: '跳转：复盘洞察', description: '查看漏斗分析与临期预警', group: '全局与导航', defaultCombo: 'Alt+5' },
  { id: 'nav_inbox', label: '跳转：消息中心', description: '查看系统提醒与云端同步日志', group: '全局与导航', defaultCombo: 'Alt+6' },
  { id: 'nav_settings', label: '跳转：引擎配置', description: '打开系统与求职偏好设置', group: '全局与导航', defaultCombo: 'Alt+7' },

  { id: 'review_next', label: '下一个待审岗位', description: '在审阅台快速切至下一份投递包', group: '审阅台', defaultCombo: 'J' },
  { id: 'review_prev', label: '上一个待审岗位', description: '在审阅台返回上一份投递包', group: '审阅台', defaultCombo: 'K' },
  { id: 'review_approve', label: '通过并加入投递队列', description: '标记当前岗位通过审核', group: '审阅台', defaultCombo: 'A' },
  { id: 'review_later', label: '标记为暂缓查看', description: '稍后再做决定', group: '审阅台', defaultCombo: 'L' },
  { id: 'review_reject', label: '不考虑 / 跳过', description: '过滤当前岗位', group: '审阅台', defaultCombo: 'R' },

  { id: 'resume_undo', label: '撤销简历编辑', description: '回退上一步文本、润色或排版修改', group: '简历工作室', defaultCombo: 'Ctrl+Z' },
  { id: 'resume_redo', label: '重做简历编辑', description: '恢复刚刚撤销的编辑步骤', group: '简历工作室', defaultCombo: 'Ctrl+Y' },
]

export const DEFAULT_SHORTCUTS: ShortcutMap = SHORTCUT_DEFINITIONS.reduce((acc, item) => {
  acc[item.id] = item.defaultCombo
  return acc
}, {} as ShortcutMap)

function normalizeKeyName(rawKey: string): string | null {
  if (!rawKey) return null
  const k = rawKey.trim()
  if (['Control', 'Shift', 'Alt', 'Meta', 'OS', 'Dead', 'Process'].includes(k)) return null
  if (k === ' ') return 'Space'
  if (k.length === 1) return k.toUpperCase()
  const aliases: Record<string, string> = {
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Escape: 'Esc',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Enter: 'Enter',
    Tab: 'Tab',
  }
  return aliases[k] || k
}

export function normalizeCombo(combo: string): string {
  const parts = combo
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean)
  if (!parts.length) return ''
  let ctrl = false
  let alt = false
  let shift = false
  let mainKey = ''
  for (const p of parts) {
    const low = p.toLowerCase()
    if (low === 'ctrl' || low === 'control' || low === 'cmd' || low === 'meta') ctrl = true
    else if (low === 'alt' || low === 'option') alt = true
    else if (low === 'shift') shift = true
    else mainKey = normalizeKeyName(p) || p.toUpperCase()
  }
  if (!mainKey) return ''
  const out: string[] = []
  if (ctrl) out.push('Ctrl')
  if (alt) out.push('Alt')
  if (shift) out.push('Shift')
  out.push(mainKey)
  return out.join('+')
}

export function eventToCombo(e: KeyboardEvent): string | null {
  const mainKey = normalizeKeyName(e.key)
  if (!mainKey) return null
  const out: string[] = []
  if (e.ctrlKey || e.metaKey) out.push('Ctrl')
  if (e.altKey) out.push('Alt')
  if (e.shiftKey) out.push('Shift')
  out.push(mainKey)
  return out.join('+')
}

export function matchesShortcut(e: KeyboardEvent, combo: string): boolean {
  const expected = normalizeCombo(combo)
  if (!expected) return false
  const actual = eventToCombo(e)
  return actual === expected
}

export function loadShortcuts(): ShortcutMap {
  const base: ShortcutMap = { ...DEFAULT_SHORTCUTS }
  try {
    const raw = localStorage.getItem(SHORTCUT_STORAGE_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Partial<Record<ShortcutActionId, string>>
    for (const def of SHORTCUT_DEFINITIONS) {
      const val = parsed[def.id]
      if (typeof val === 'string' && val.trim()) {
        const norm = normalizeCombo(val)
        if (norm) base[def.id] = norm
      }
    }
  } catch {
    // ignore storage errors
  }
  return base
}

export function saveShortcuts(next: ShortcutMap): void {
  try {
    localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(SHORTCUT_CHANGE_EVENT, { detail: next }))
}

export function useShortcuts() {
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(() => loadShortcuts())

  useEffect(() => {
    const onChanged = (e: Event) => {
      const custom = e as CustomEvent<ShortcutMap>
      setShortcuts(custom.detail ? { ...DEFAULT_SHORTCUTS, ...custom.detail } : loadShortcuts())
    }
    window.addEventListener(SHORTCUT_CHANGE_EVENT, onChanged)
    return () => window.removeEventListener(SHORTCUT_CHANGE_EVENT, onChanged)
  }, [])

  const updateShortcut = useCallback((id: ShortcutActionId, combo: string) => {
    const norm = normalizeCombo(combo)
    if (!norm) return { ok: false, error: '无效按键组合' }
    const current = loadShortcuts()
    const conflictDef = SHORTCUT_DEFINITIONS.find((d) => d.id !== id && current[d.id] === norm)
    if (conflictDef) {
      return { ok: false, error: `快捷键 ${norm} 已被「${conflictDef.label}」占用` }
    }
    const next = { ...current, [id]: norm }
    saveShortcuts(next)
    setShortcuts(next)
    return { ok: true }
  }, [])

  const resetOne = useCallback((id: ShortcutActionId) => {
    const current = loadShortcuts()
    const def = SHORTCUT_DEFINITIONS.find((d) => d.id === id)
    if (!def) return
    const next = { ...current, [id]: def.defaultCombo }
    saveShortcuts(next)
    setShortcuts(next)
  }, [])

  const resetAll = useCallback(() => {
    const next = { ...DEFAULT_SHORTCUTS }
    saveShortcuts(next)
    setShortcuts(next)
  }, [])

  return { shortcuts, updateShortcut, resetOne, resetAll }
}
