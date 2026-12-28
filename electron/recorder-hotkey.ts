import type { UiohookKeyboardEvent } from 'uiohook-napi'

type UiohookModule = typeof import('uiohook-napi')
type GlobalShortcutModule = typeof import('electron').globalShortcut

/** 默认停止录制热键：避免直接占用目标软件常用的纯 F9 */
export const DEFAULT_RECORDER_STOP_HOTKEY = 'Ctrl+Alt+F9'

/** 默认暂停/继续录制热键：与停止热键分开，避免误停 */
export const DEFAULT_RECORDER_PAUSE_HOTKEY = 'Ctrl+Alt+P'

const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'] as const

const MODIFIER_ALIASES: Record<string, string> = {
  ctrl: 'Ctrl',
  control: 'Ctrl',
  leftcontrol: 'Ctrl',
  rightcontrol: 'Ctrl',
  alt: 'Alt',
  leftalt: 'Alt',
  rightalt: 'Alt',
  altgr: 'Alt',
  shift: 'Shift',
  leftshift: 'Shift',
  rightshift: 'Shift',
  meta: 'Meta',
  win: 'Meta',
  super: 'Meta',
  cmd: 'Meta',
  command: 'Meta',
  leftwin: 'Meta',
  rightwin: 'Meta',
}

const KEY_ALIASES: Record<string, string> = {
  esc: 'Escape',
  return: 'Enter',
  spacebar: 'Space',
  del: 'Delete',
  ins: 'Insert',
  pgup: 'PageUp',
  pgdn: 'PageDown',
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  numenter: 'NumpadEnter',
  numlock: 'NumLock',
  scrolllock: 'ScrollLock',
  printscreen: 'PrintScreen',
  prtsc: 'PrintScreen',
}

/** 系统级保留/危险组合，不允许作为录制停止热键 */
const RESERVED_HOTKEYS = new Set([
  'Ctrl+Alt+Delete',
  'Ctrl+Alt+Del',
  'Alt+Tab',
  'Alt+F4',
  'Ctrl+Shift+Esc',
  'Meta+L',
  'Meta+D',
  'Meta+R',
  'Meta+E',
  'Meta+Tab',
  'Ctrl+Alt+Tab',
  'Ctrl+Alt+Shift+Delete',
])

export interface ParsedStopHotkey {
  label: string
  keyName: string
  keycode: number
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

export interface HotkeyCheckResult {
  hotkey: string
  valid: boolean
  available: boolean
  reason?: string
}

/** 规范化组合键字符串，无效（空/纯修饰键/未知格式）返回空串 */
export function normalizeHotkey(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const parts = raw
    .split('+')
    .map(part => part.trim().toLowerCase())
    .filter(Boolean)
  if (!parts.length) return ''

  const modifiers = new Set<string>()
  const mainKeys: string[] = []
  for (const part of parts) {
    const mod = MODIFIER_ALIASES[part]
    if (mod) {
      modifiers.add(mod)
    } else {
      mainKeys.push(part)
    }
  }
  if (mainKeys.length !== 1) return ''

  const keyRaw = mainKeys[0]
  const keyName = KEY_ALIASES[keyRaw] || keyNameFromRaw(keyRaw)
  if (!keyName || MODIFIER_ALIASES[keyName.toLowerCase()]) return ''

  const ordered = MODIFIER_ORDER.filter(mod => modifiers.has(mod))
  return [...ordered, keyName].join('+')
}

function keyNameFromRaw(raw: string): string {
  if (/^[a-z]$/.test(raw)) return raw.toUpperCase()
  if (/^[0-9]$/.test(raw)) return raw
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(raw)) return raw.toUpperCase()
  if (/^numpad[0-9]$/.test(raw)) return `Numpad${raw.slice(6)}`
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

/** 将规范组合键解析为 uiohook 的 keycode + 修饰键掩码 */
export function parseStopHotkey(
  raw: unknown,
  uiohook: UiohookModule
): ParsedStopHotkey | null {
  const label = normalizeHotkey(raw)
  if (!label) return null
  const parts = label.split('+')
  const keyName = parts[parts.length - 1]
  const keycode = (uiohook.UiohookKey as Record<string, unknown>)[keyName]
  if (typeof keycode !== 'number') return null

  return {
    label,
    keyName,
    keycode,
    ctrlKey: parts.includes('Ctrl'),
    altKey: parts.includes('Alt'),
    shiftKey: parts.includes('Shift'),
    metaKey: parts.includes('Meta'),
  }
}

/** 严格匹配 uiohook 键盘事件与设定的停止热键 */
export function matchesStopHotkey(
  event: Pick<UiohookKeyboardEvent, 'keycode' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>,
  parsed: ParsedStopHotkey | null
): boolean {
  if (!parsed) return false
  return (
    event.keycode === parsed.keycode &&
    Boolean(event.ctrlKey) === parsed.ctrlKey &&
    Boolean(event.altKey) === parsed.altKey &&
    Boolean(event.shiftKey) === parsed.shiftKey &&
    Boolean(event.metaKey) === parsed.metaKey
  )
}

/** Electron globalShortcut 使用 Super 表示 Windows/Meta 键 */
export function toElectronAccelerator(label: string): string {
  return label
    .split('+')
    .map(part => (part === 'Meta' ? 'Super' : part))
    .join('+')
}

/**
 * 检测候选热键是否可用：
 * 1) 格式合法且非纯修饰键；2) 不在系统保留清单；3) 未被其他程序通过 RegisterHotKey 占用。
 * 探测成功后立即注销，不持久占用系统热键。
 */
export function checkHotkeyConflict(
  raw: unknown,
  globalShortcut: GlobalShortcutModule
): HotkeyCheckResult {
  const label = normalizeHotkey(raw)
  if (!label) {
    return {
      hotkey: '',
      valid: false,
      available: false,
      reason: '请按下一个有效按键（可搭配 Ctrl / Alt / Shift / Win）',
    }
  }
  if (RESERVED_HOTKEYS.has(label)) {
    return {
      hotkey: label,
      valid: true,
      available: false,
      reason: `${label} 为系统保留快捷键，请更换其他组合`,
    }
  }

  const accelerator = toElectronAccelerator(label)
  try {
    if (globalShortcut.isRegistered(accelerator)) {
      return {
        hotkey: label,
        valid: true,
        available: false,
        reason: `${label} 已被应用自身占用，请更换其他组合`,
      }
    }
    const registered = globalShortcut.register(accelerator, () => {})
    if (!registered) {
      return {
        hotkey: label,
        valid: true,
        available: false,
        reason: `${label} 已被其他程序占用，请更换其他组合`,
      }
    }
    globalShortcut.unregister(accelerator)
    return { hotkey: label, valid: true, available: true }
  } catch (error) {
    return {
      hotkey: label,
      valid: true,
      available: false,
      reason: `检测热键失败: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}
