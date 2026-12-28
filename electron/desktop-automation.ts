import { clipboard, screen } from 'electron'
import type { NodeProperties } from '../src/types/node-config'
import {
  invokeByLocator,
  setValueByLocator,
  toggleByLocator,
  selectByLocator,
  type UiaLocator
} from './uia-bridge'
import { pyAutoClick, pyAutoMove, pyAutoType } from './py-auto-bridge'

type NutModule = typeof import('@nut-tree-fork/nut-js')

let nutModule: NutModule | null = null

/**
 * 延迟加载 nut-js，避免在不需要桌面自动化时初始化原生模块
 */
function getNut(): NutModule {
  if (!nutModule) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    nutModule = require('@nut-tree-fork/nut-js') as NutModule
  }
  return nutModule
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 沿带缓动的贝塞尔曲线移动鼠标到目标坐标（模拟人工移动轨迹），
 * 而不是 setPosition 一步瞬移。
 */
async function smoothMove(nut: NutModule, targetX: number, targetY: number): Promise<void> {
  let startX = targetX
  let startY = targetY
  try {
    const pos = await nut.mouse.getPosition()
    startX = Number(pos.x)
    startY = Number(pos.y)
  } catch {
    // 取不到当前位置时按目标点处理
  }
  if (!Number.isFinite(startX) || !Number.isFinite(startY)) {
    startX = targetX
    startY = targetY
  }

  const dx = targetX - startX
  const dy = targetY - startY
  const dist = Math.hypot(dx, dy)
  if (dist < 3) {
    await nut.mouse.setPosition(new nut.Point(targetX, targetY))
    return
  }

  const duration = Math.max(0.18, Math.min(1.1, dist / 1800 + 0.08 + Math.random() * 0.14))
  const bend = dist < 30 ? 0 : (Math.random() * 2 - 1) * 0.12 * dist
  const nx = -dy / dist
  const ny = dx / dist
  const c1x = startX + dx * 0.3 + nx * bend
  const c1y = startY + dy * 0.3 + ny * bend
  const c2x = startX + dx * 0.7 + nx * bend
  const c2y = startY + dy * 0.7 + ny * bend

  const steps = Math.max(10, Math.min(60, Math.floor(dist / 12)))
  const frame = Math.max(8, Math.floor((duration * 1000) / steps))
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    // easeInOutCubic：慢起、加速、慢停
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
    const inv = 1 - e
    const bx =
      inv ** 3 * startX + 3 * inv * inv * e * c1x + 3 * inv * e * e * c2x + e ** 3 * targetX
    const by =
      inv ** 3 * startY + 3 * inv * inv * e * c1y + 3 * inv * e * e * c2y + e ** 3 * targetY
    await nut.mouse.setPosition(new nut.Point(Math.round(bx), Math.round(by)))
    await sleep(frame)
  }
  await nut.mouse.setPosition(new nut.Point(targetX, targetY))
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

function resolveKeyName(nut: NutModule, raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  const value = String(raw).trim()
  if (!value) return null
  const Key = nut.Key as Record<string, any>

  if (/^[a-zA-Z]$/.test(value)) {
    const letter = value.toUpperCase()
    if (typeof Key[letter] === 'number') return letter
  }

  if (/^[0-9]$/.test(value)) {
    const digitName = `Num${value}`
    if (typeof Key[digitName] === 'number') return digitName
  }

  if (value.length === 1 && CHAR_TO_KEY_NAME[value]) {
    const mapped = CHAR_TO_KEY_NAME[value]
    if (typeof Key[mapped] === 'number') return mapped
  }

  const normalized = value.toUpperCase().replace(/[\s_-]/g, '')
  if (KEY_ALIASES[normalized] && typeof Key[KEY_ALIASES[normalized]] === 'number') {
    return KEY_ALIASES[normalized]
  }

  if (typeof Key[value] === 'number') return value

  const caseInsensitive = Object.keys(Key).find(
    name => /^[A-Za-z]/.test(name) && name.toUpperCase() === normalized
  )
  if (caseInsensitive && typeof Key[caseInsensitive] === 'number') return caseInsensitive

  return null
}

function resolveModifiers(nut: NutModule, raw: unknown): any[] {
  if (!Array.isArray(raw)) return []
  const Key = nut.Key as Record<string, any>
  const result: any[] = []
  const push = (name: string) => {
    const key = Key[name]
    if (typeof key === 'number' && !result.includes(key)) result.push(key)
  }

  for (const item of raw) {
    const value = String(item || '').trim().toLowerCase().replace(/[\s_-]/g, '')
    if (!value) continue
    switch (value) {
      case 'control':
      case 'ctrl':
      case 'leftcontrol':
        push('LeftControl')
        break
      case 'rightcontrol':
        push('RightControl')
        break
      case 'alt':
      case 'leftalt':
        push('LeftAlt')
        break
      case 'rightalt':
      case 'altgr':
        push('RightAlt')
        break
      case 'shift':
      case 'leftshift':
        push('LeftShift')
        break
      case 'rightshift':
        push('RightShift')
        break
      case 'meta':
      case 'win':
      case 'super':
      case 'cmd':
      case 'command':
      case 'leftwin':
      case 'leftsuper':
      case 'leftmeta':
        push('LeftWin')
        break
      case 'rightwin':
      case 'rightsuper':
      case 'rightmeta':
        push('RightWin')
        break
    }
  }
  return result
}

function resolveButton(nut: NutModule, raw: unknown): any {
  const value = String(raw || 'left').toLowerCase()
  if (value === 'right') return nut.Button.RIGHT
  if (value === 'middle') return nut.Button.MIDDLE
  return nut.Button.LEFT
}

function readCoordinate(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? Math.round(num) : null
}

/**
 * 解析节点保存的屏幕物理像素坐标。
 *
 * Electron 主进程是 DPI-aware 的，nut-js 在 Electron 里 SetCursorPos
 * 接收的就是物理像素（与 uiohook 上报一致），直接使用即可。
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

async function executeClick(
  nut: NutModule,
  properties: NodeProperties
): Promise<void> {
  // 优先尝试 UIA pattern（不受窗口移动 / DPI 缩放影响）
  if (properties.hasUiaLocator && properties.uiaControlType) {
    const locator: UiaLocator = {
      controlType: properties.uiaControlType as UiaLocator['controlType'],
      name: properties.uiaName || '',
      automationId: properties.uiaAutomationId || undefined,
      className: properties.uiaClassName || undefined,
      windowTitle: properties.uiaWindowTitle || undefined,
      windowClassName: properties.uiaWindowClassName || undefined,
      relativeX: properties.uiaRelativeX,
      relativeY: properties.uiaRelativeY,
    }
    // 只有左键单击才走 UIA pattern；右键 / 中键 / 双击仍走物理点击
    const button = String(properties.button || 'left').toLowerCase()
    const count = Math.max(1, Math.floor(Number(properties.clickCount) || 1))
    if (button === 'left' && count === 1) {
      // 按控件类型选择最匹配的 UIA pattern
      // - checkbox / togglebutton → TogglePattern
      // - listitem / radiobutton / tab / treeitem → SelectionItemPattern.Select
      // - button / menuitem / hyperlink / 默认 → InvokePattern
      const ct = properties.uiaControlType
      try {
        let ok = false
        if (ct === 'checkbox' || ct === 'togglebutton') {
          ok = await toggleByLocator(locator)
        } else if (ct === 'listitem' || ct === 'radiobutton' || ct === 'tab' || ct === 'tabitem' || ct === 'treeitem') {
          ok = await selectByLocator(locator)
        } else {
          // button / menuitem / hyperlink / 其他默认走 Invoke
          ok = await invokeByLocator(locator)
        }
        if (ok) {
          return
        }
      } catch (error) {
        console.warn('[executeClick] UIA pattern 调用失败，退回 PyAutoGUI 点击:', error)
      }
    }
  }

  // 用 PyAutoGUI 点击（成熟开源方案，Python 进程自己控制 DPI 感知）
  const point = resolveExecutionPoint(properties)
  if (!point) {
    throw new Error('桌面点击缺少有效的屏幕坐标 (x, y)')
  }

  const button = String(properties.button || 'left').toLowerCase() as 'left' | 'right' | 'middle'
  const count = Math.max(1, Math.min(5, Math.floor(Number(properties.clickCount) || 1)))

  try {
    await pyAutoClick(point.x, point.y, button, count)
  } catch (pyError) {
    console.warn('[executeClick] PyAutoGUI 失败，退回 nut-js:', pyError)
    // 最后兜底：nut-js
    const buttonResolved = resolveButton(nut, properties.button)
    await smoothMove(nut, point.x, point.y)
    await sleep(50)
    for (let i = 0; i < count; i++) {
      await nut.mouse.click(buttonResolved)
      if (i < count - 1) await sleep(80)
    }
  }
}

async function executeType(
  nut: NutModule,
  properties: NodeProperties
): Promise<void> {
  const text = properties.text === undefined || properties.text === null ? '' : String(properties.text)
  if (!text) return

  // 优先尝试 UIA ValuePattern（直接 setValue，不受输入法 / 剪贴板影响）
  if (properties.hasUiaLocator && properties.uiaControlType === 'edit') {
    const locator: UiaLocator = {
      controlType: 'edit',
      name: properties.uiaName || '',
      automationId: properties.uiaAutomationId || undefined,
      className: properties.uiaClassName || undefined,
      windowTitle: properties.uiaWindowTitle || undefined,
      windowClassName: properties.uiaWindowClassName || undefined,
    }
    try {
      const set = await setValueByLocator(locator, text)
      if (set) {
        return
      }
    } catch (error) {
      console.warn('[executeType] UIA ValuePattern 失败，退回键盘输入:', error)
    }
  }

  // 用 PyAutoGUI 输入（成熟开源方案，Python 进程自己控制 DPI 感知）
  try {
    await pyAutoType(text)
    return
  } catch (pyError) {
    console.warn('[executeType] PyAutoGUI 失败，退回 nut-js 键盘:', pyError)
  }

  // 兜底：nut-js 键盘输入
  const typingDelay = Math.max(0, Math.min(1000, Number(properties.typingDelay ?? 20) || 0))
  const { keyboard } = nut
  const Key = nut.Key as Record<string, any>

  keyboard.config.autoDelayMs = typingDelay

  // 纯 ASCII 文本直接逐字符键入；包含中文等非 ASCII 字符时通过剪贴板粘贴
  if (/^[\x20-\x7E\r\n\t]*$/.test(text)) {
    let buffer = ''
    const flushBuffer = async () => {
      if (!buffer) return
      await keyboard.type(buffer)
      buffer = ''
    }

    for (const char of text) {
      if (char === '\r') continue
      if (char === '\n') {
        await flushBuffer()
        await keyboard.pressKey(Key.Return)
        await keyboard.releaseKey(Key.Return)
      } else if (char === '\t') {
        await flushBuffer()
        await keyboard.type(Key.Tab)
      } else {
        buffer += char
      }
    }
    await flushBuffer()
  } else {
    const previousClipboard = clipboard.readText()
    try {
      clipboard.writeText(text)
      await sleep(80)
      await keyboard.pressKey(Key.LeftControl, Key.V)
      await keyboard.releaseKey(Key.LeftControl, Key.V)
      await sleep(150)
    } finally {
      try {
        clipboard.writeText(previousClipboard)
      } catch {
        // 忽略剪贴板恢复失败
      }
    }
  }

  keyboard.config.autoDelayMs = 10
}

async function executeKey(
  nut: NutModule,
  properties: NodeProperties
): Promise<void> {
  const rawKey = properties.key
  if (!rawKey) {
    throw new Error('桌面按键操作缺少按键名称')
  }

  const keyName = resolveKeyName(nut, rawKey)
  if (!keyName) {
    throw new Error(`不支持的按键: ${String(rawKey)}`)
  }

  const Key = nut.Key as Record<string, any>
  const mainKey = Key[keyName]
  const modifierKeys = resolveModifiers(nut, properties.modifiers)

  if (modifierKeys.length > 0) {
    await nut.keyboard.pressKey(...modifierKeys, mainKey)
    await nut.keyboard.releaseKey(...modifierKeys, mainKey)
  } else {
    await nut.keyboard.type(mainKey)
  }
}

async function executeScroll(
  nut: NutModule,
  properties: NodeProperties
): Promise<void> {
  const point = resolveExecutionPoint(properties)
  if (point && (point.x !== 0 || point.y !== 0)) {
    await smoothMove(nut, point.x, point.y)
    await sleep(40)
  }

  const direction = String(properties.scrollDirection || 'down').toLowerCase()
  const notches = Math.max(1, Math.min(100, Math.floor(Number(properties.scrollAmount) || 3)))
  // libnut 的滚动参数直接作为 Windows 滚轮增量传入，一格滚轮对应 120
  const wheelDelta = notches * 120

  switch (direction) {
    case 'up':
      await nut.mouse.scrollUp(wheelDelta)
      break
    case 'down':
      await nut.mouse.scrollDown(wheelDelta)
      break
    case 'left':
      await nut.mouse.scrollLeft(wheelDelta)
      break
    case 'right':
      await nut.mouse.scrollRight(wheelDelta)
      break
    default:
      throw new Error(`不支持的滚动方向: ${direction}`)
  }
}

async function executeMove(
  nut: NutModule,
  properties: NodeProperties
): Promise<void> {
  const point = resolveExecutionPoint(properties)
  if (!point) {
    throw new Error('桌面鼠标移动缺少有效的屏幕坐标 (x, y)')
  }
  await smoothMove(nut, point.x, point.y)
}

/**
 * 执行桌面自动化节点（系统级鼠标 / 键盘操作）
 */
export async function executeDesktopNode(properties: NodeProperties): Promise<void> {
  const nut = getNut()
  const { mouse, keyboard } = nut

  mouse.config.autoDelayMs = 10
  keyboard.config.autoDelayMs = 10

  const actionType = String(properties.actionType || 'click').toLowerCase()
  const delay = Number(properties.delay ?? 0)
  if (Number.isFinite(delay) && delay > 0) {
    await sleep(Math.min(delay, 60000))
  }

  switch (actionType) {
    case 'click':
      await executeClick(nut, properties)
      break
    case 'type':
      await executeType(nut, properties)
      break
    case 'key':
      await executeKey(nut, properties)
      break
    case 'scroll':
      await executeScroll(nut, properties)
      break
    case 'move':
      await executeMove(nut, properties)
      break
    default:
      throw new Error(`不支持的桌面操作类型: ${actionType}`)
  }
}
