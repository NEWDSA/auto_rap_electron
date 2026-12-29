import type { NodeProperties } from '../src/types/node-config'
import {
  keyPress,
  mouseClick,
  mouseScroll,
  setCursorPosition,
  typeUnicodeText,
  type NativeMouseButton,
  type NativeScrollDirection
} from './native-input'

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 将鼠标直接移动到目标坐标。
 * 旧实现用贝塞尔曲线分 6~24 帧移动，且每帧 await sleep（Windows 定时器粒度约 15ms），
 * 单次移动就会额外耗时 100~400ms。回放速度优先，这里改为直接定位。
 */
async function smoothMove(targetX: number, targetY: number): Promise<void> {
  setCursorPosition(targetX, targetY)
}

const KEY_ALIASES: Record<string, string> = {
  ARROWUP: 'Up',
  UP: 'Up',
  ARROWDOWN: 'Down',
  DOWN: 'Down',
  ARROWLEFT: 'Left',
  LEFT: 'Left',
  ARROWRIGHT: 'Right',
  RIGHT: 'Right',
  ESC: 'Escape',
  ESCAPE: 'Escape',
  RETURN: 'Return',
  ENTER: 'Return',
  NUMPADENTER: 'Enter',
  NUMENTER: 'Enter',
  SPACE: 'Space',
  SPACEBAR: 'Space',
  TAB: 'Tab',
  BACKSPACE: 'Backspace',
  DELETE: 'Delete',
  DEL: 'Delete',
  INSERT: 'Insert',
  HOME: 'Home',
  END: 'End',
  PAGEUP: 'PageUp',
  PAGEDOWN: 'PageDown',
  PRINTSCREEN: 'Print',
  PRTSC: 'Print',
  CAPSLOCK: 'CapsLock',
  NUMLOCK: 'NumLock',
  SCROLLLOCK: 'ScrollLock',
  BACKQUOTE: 'Grave',
  GRAVE: 'Grave',
  SEMICOLON: 'Semicolon',
  EQUAL: 'Equal',
  COMMA: 'Comma',
  MINUS: 'Minus',
  PERIOD: 'Period',
  SLASH: 'Slash',
  BRACKETLEFT: 'LeftBracket',
  BACKSLASH: 'Backslash',
  BRACKETRIGHT: 'RightBracket',
  QUOTE: 'Quote',
  MULTIPLY: 'Multiply',
  ADD: 'Add',
  SUBTRACT: 'Subtract',
  DECIMAL: 'Decimal',
  DIVIDE: 'Divide',
  CTRL: 'LeftControl',
  CONTROL: 'LeftControl',
  ALT: 'LeftAlt',
  SHIFT: 'LeftShift',
  META: 'LeftWin',
  WIN: 'LeftWin',
  SUPER: 'LeftWin',
  CMD: 'LeftWin',
  COMMAND: 'LeftWin'
}

const CHAR_TO_KEY_NAME: Record<string, string> = {
  ' ': 'Space',
  ';': 'Semicolon',
  '=': 'Equal',
  ',': 'Comma',
  '-': 'Minus',
  '.': 'Period',
  '/': 'Slash',
  '`': 'Grave',
  '[': 'LeftBracket',
  '\\': 'Backslash',
  ']': 'RightBracket',
  "'": 'Quote'
}

/** 按键名称 → Windows 虚拟键码（VK） */
const KEY_NAME_TO_VK: Record<string, number> = {
  Backspace: 0x08,
  Tab: 0x09,
  Enter: 0x0d,
  Return: 0x0d,
  CapsLock: 0x14,
  Escape: 0x1b,
  Space: 0x20,
  PageUp: 0x21,
  PageDown: 0x22,
  End: 0x23,
  Home: 0x24,
  Left: 0x25,
  ArrowLeft: 0x25,
  Up: 0x26,
  ArrowUp: 0x26,
  Right: 0x27,
  ArrowRight: 0x27,
  Down: 0x28,
  ArrowDown: 0x28,
  Insert: 0x2d,
  Delete: 0x2e,
  Print: 0x2c,
  LeftWin: 0x5b,
  RightWin: 0x5c,
  NumLock: 0x90,
  ScrollLock: 0x91,
  Multiply: 0x6a,
  Add: 0x6b,
  Subtract: 0x6d,
  Decimal: 0x6e,
  Divide: 0x6f,
  Semicolon: 0xba,
  Equal: 0xbb,
  Comma: 0xbc,
  Minus: 0xbd,
  Period: 0xbe,
  Slash: 0xbf,
  Grave: 0xc0,
  Backquote: 0xc0,
  LeftBracket: 0xdb,
  BracketLeft: 0xdb,
  Backslash: 0xdc,
  RightBracket: 0xdd,
  BracketRight: 0xdd,
  Quote: 0xde,
  LeftControl: 0xa2,
  RightControl: 0xa3,
  LeftAlt: 0xa4,
  RightAlt: 0xa5,
  LeftShift: 0xa0,
  RightShift: 0xa1
}

const MODIFIER_VK: Record<string, number> = {
  control: 0xa2,
  ctrl: 0xa2,
  leftcontrol: 0xa2,
  rightcontrol: 0xa3,
  alt: 0xa4,
  leftalt: 0xa4,
  rightalt: 0xa5,
  altgr: 0xa5,
  shift: 0xa0,
  leftshift: 0xa0,
  rightshift: 0xa1,
  meta: 0x5b,
  win: 0x5b,
  super: 0x5b,
  cmd: 0x5b,
  command: 0x5b,
  leftwin: 0x5b,
  leftsuper: 0x5b,
  leftmeta: 0x5b,
  rightwin: 0x5c,
  rightsuper: 0x5c,
  rightmeta: 0x5c
}

function readCoordinate(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? Math.round(num) : null
}

/**
 * 解析节点保存的屏幕物理像素坐标。
 *
 * Electron 主进程是 DPI-aware 的，SetCursorPos 接收的就是物理像素
 * （与 uiohook 上报一致），直接使用即可。
 *
 * - 录制节点（coordinateSpace === 'physical'）的 x/y 直接使用；
 * - 兼容此前误乘 dpiScale 的历史节点：若同时带 logicalX/logicalY，则它们才是真实物理像素；
 * - 无 coordinateSpace 标记的旧节点原样使用 x/y，保持既有行为，保证存量流程兼容。
 */
function resolveExecutionPoint(properties: NodeProperties): { x: number; y: number } | null {
  if (properties.coordinateSpace === 'physical') {
    const legacyX = readCoordinate(properties.logicalX)
    const legacyY = readCoordinate(properties.logicalY)
    if (legacyX !== null && legacyY !== null) {
      return { x: legacyX, y: legacyY }
    }
  }
  const x = readCoordinate(properties.x)
  const y = readCoordinate(properties.y)
  if (x === null || y === null) return null
  return { x, y }
}

function resolveVirtualKey(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null
  const value = String(raw).trim()
  if (!value) return null

  if (/^[a-zA-Z]$/.test(value)) return value.toUpperCase().charCodeAt(0)
  if (/^[0-9]$/.test(value)) return 0x30 + Number(value)

  const numpadMatch = /^numpad([0-9])$/i.exec(value)
  if (numpadMatch) return 0x60 + Number(numpadMatch[1])

  if (value.length === 1 && CHAR_TO_KEY_NAME[value]) {
    const mapped = KEY_NAME_TO_VK[CHAR_TO_KEY_NAME[value]]
    if (mapped) return mapped
  }

  const normalized = value.toUpperCase().replace(/[\s_-]/g, '')
  const alias = KEY_ALIASES[normalized]
  if (alias && KEY_NAME_TO_VK[alias]) return KEY_NAME_TO_VK[alias]
  if (KEY_NAME_TO_VK[value]) return KEY_NAME_TO_VK[value]

  const functionMatch = /^F([1-9]|1[0-9]|2[0-4])$/i.exec(value)
  if (functionMatch) return 0x70 + Number(functionMatch[1]) - 1

  const caseInsensitive = Object.keys(KEY_NAME_TO_VK).find(
    name => name.toUpperCase() === normalized
  )
  if (caseInsensitive) return KEY_NAME_TO_VK[caseInsensitive]
  return null
}

function resolveModifierVks(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  const result: number[] = []
  for (const item of raw) {
    const value = String(item || '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]/g, '')
    if (!value) continue
    const vk = MODIFIER_VK[value]
    if (vk && !result.includes(vk)) result.push(vk)
  }
  return result
}

async function executeClick(properties: NodeProperties): Promise<void> {
  const point = resolveExecutionPoint(properties)
  if (!point) {
    throw new Error('桌面点击缺少有效的屏幕坐标 (x, y)')
  }

  const button = String(properties.button || 'left').toLowerCase()
  const resolvedButton: NativeMouseButton =
    button === 'right' ? 'right' : button === 'middle' ? 'middle' : 'left'
  const count = Math.max(1, Math.min(5, Math.floor(Number(properties.clickCount) || 1)))

  await smoothMove(point.x, point.y)
  await sleep(5)
  await mouseClick(resolvedButton, count)
}

async function executeType(properties: NodeProperties): Promise<void> {
  const text = properties.text === undefined || properties.text === null ? '' : String(properties.text)
  if (!text) return
  typeUnicodeText(text)
}

async function executeKey(properties: NodeProperties): Promise<void> {
  const rawKey = properties.key
  if (!rawKey) {
    throw new Error('桌面按键操作缺少按键名称')
  }

  const virtualKey = resolveVirtualKey(rawKey)
  if (!virtualKey) {
    throw new Error(`不支持的按键: ${String(rawKey)}`)
  }
  const modifierKeys = resolveModifierVks(properties.modifiers)
  await keyPress(virtualKey, modifierKeys)
}

async function executeScroll(properties: NodeProperties): Promise<void> {
  const point = resolveExecutionPoint(properties)
  if (point && (point.x !== 0 || point.y !== 0)) {
    await smoothMove(point.x, point.y)
    await sleep(5)
  }

  const direction = String(properties.scrollDirection || 'down').toLowerCase()
  const notches = Math.max(1, Math.min(100, Math.floor(Number(properties.scrollAmount) || 3)))
  const resolvedDirection: NativeScrollDirection =
    direction === 'up' || direction === 'left' || direction === 'right' ? direction : 'down'
  mouseScroll(resolvedDirection, notches)
}

async function executeMove(properties: NodeProperties): Promise<void> {
  const point = resolveExecutionPoint(properties)
  if (!point) {
    throw new Error('桌面鼠标移动缺少有效的屏幕坐标 (x, y)')
  }
  await smoothMove(point.x, point.y)
}

/**
 * 执行桌面自动化节点（系统级鼠标 / 键盘操作）
 * 全部走主进程内原生 Win32 输入，不再为每个动作启动 Python 子进程。
 */
export async function executeDesktopNode(properties: NodeProperties): Promise<void> {
  const actionType = String(properties.actionType || 'click').toLowerCase()
  const delay = Number(properties.delay ?? 0)
  if (Number.isFinite(delay) && delay > 0) {
    await sleep(Math.min(delay, 60000))
  }

  switch (actionType) {
    case 'click':
      await executeClick(properties)
      break
    case 'type':
      await executeType(properties)
      break
    case 'key':
      await executeKey(properties)
      break
    case 'scroll':
      await executeScroll(properties)
      break
    case 'move':
      await executeMove(properties)
      break
    default:
      throw new Error(`不支持的桌面操作类型: ${actionType}`)
  }
}
