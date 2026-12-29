/**
 * 原生 Windows 键鼠输入（user32 SendInput / mouse_event / keybd_event）。
 *
 * 替代此前「每个动作启动一次 Python 进程」的回放方式：
 * Python 启动 + import pyautogui/uiautomation 单次就要 1.5~2 秒，
 * 导致录制完成后回放每个动作都出现很大延迟。
 * 这里通过 koffi 直接调用 user32，进程内常驻，单次动作仅需毫秒级。
 *
 * Electron 主进程是 DPI-aware 的，SetCursorPos/GetCursorPos 与 uiohook
 * 上报坐标同为屏幕物理像素，无需再做缩放换算。
 */

const MOUSEEVENTF_LEFTDOWN = 0x0002
const MOUSEEVENTF_LEFTUP = 0x0004
const MOUSEEVENTF_RIGHTDOWN = 0x0008
const MOUSEEVENTF_RIGHTUP = 0x0010
const MOUSEEVENTF_MIDDLEDOWN = 0x0020
const MOUSEEVENTF_MIDDLEUP = 0x0040
const MOUSEEVENTF_WHEEL = 0x0800
const MOUSEEVENTF_HWHEEL = 0x01000

const KEYEVENTF_KEYUP = 0x0002
const KEYEVENTF_UNICODE = 0x0004

const INPUT_KEYBOARD = 1
const VK_RETURN = 0x0D
const VK_TAB = 0x09

export type NativeMouseButton = 'left' | 'right' | 'middle'
export type NativeScrollDirection = 'up' | 'down' | 'left' | 'right'

type KoffiFunc = (...args: any[]) => any

interface User32InputApi {
  setCursorPos: KoffiFunc
  getCursorPos: KoffiFunc
  mouseEvent: KoffiFunc
  keybdEvent: KoffiFunc
  sendInput: KoffiFunc
  inputSize: number
}

let cachedApi: User32InputApi | null = null
let apiLoadFailed = false

function getApi(): User32InputApi {
  if (cachedApi) return cachedApi
  if (apiLoadFailed) {
    throw new Error('Windows 原生输入接口不可用')
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const koffi = require('koffi')
    const user32 = koffi.load('user32.dll')

    // 注册供 INPUT 联合体使用的结构类型，sizeof(INPUT) 在 x64 下应为 40
    koffi.struct('AutoRapPoint', { x: 'int32', y: 'int32' })
    const keybdInput = koffi.struct('AutoRapKeybdInput', {
      wVk: 'uint16',
      wScan: 'uint16',
      dwFlags: 'uint32',
      time: 'uint32',
      dwExtraInfo: 'uintptr_t'
    })
    const mouseInput = koffi.struct('AutoRapMouseInput', {
      dx: 'int32',
      dy: 'int32',
      mouseData: 'uint32',
      dwFlags: 'uint32',
      time: 'uint32',
      dwExtraInfo: 'uintptr_t'
    })
    const inputUnion = koffi.union('AutoRapInputUnion', {
      mi: mouseInput,
      ki: keybdInput
    })
    const inputStruct = koffi.struct('AutoRapInput', {
      type: 'uint32',
      u: inputUnion
    })

    cachedApi = {
      setCursorPos: user32.func('int __stdcall SetCursorPos(int32 X, int32 Y)'),
      getCursorPos: user32.func('int __stdcall GetCursorPos(_Out_ AutoRapPoint *lpPoint)'),
      mouseEvent: user32.func(
        'void __stdcall mouse_event(uint32 flags, uint32 dx, uint32 dy, uint32 data, uintptr_t extra)'
      ),
      keybdEvent: user32.func(
        'void __stdcall keybd_event(uint8 vk, uint8 scan, uint32 flags, uintptr_t extra)'
      ),
      sendInput: user32.func(
        'uint32 __stdcall SendInput(uint32 cInputs, AutoRapInput *pInputs, int cbSize)'
      ),
      inputSize: koffi.sizeof(inputStruct)
    }
    return cachedApi
  } catch (error) {
    apiLoadFailed = true
    console.warn('[NativeInput] 加载 user32 输入接口失败:', error)
    throw new Error('Windows 原生输入接口加载失败')
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function getCursorPosition(): { x: number; y: number } | null {
  if (process.platform !== 'win32') return null
  try {
    const api = getApi()
    const point = { x: 0, y: 0 }
    if (!api.getCursorPos(point)) return null
    return { x: Number(point.x), y: Number(point.y) }
  } catch {
    return null
  }
}

export function setCursorPosition(x: number, y: number): boolean {
  if (process.platform !== 'win32') return false
  const api = getApi()
  return Boolean(api.setCursorPos(Math.round(x), Math.round(y)))
}

export async function mouseClick(button: NativeMouseButton, clickCount = 1): Promise<void> {
  const api = getApi()
  let down = MOUSEEVENTF_LEFTDOWN
  let up = MOUSEEVENTF_LEFTUP
  if (button === 'right') {
    down = MOUSEEVENTF_RIGHTDOWN
    up = MOUSEEVENTF_RIGHTUP
  } else if (button === 'middle') {
    down = MOUSEEVENTF_MIDDLEDOWN
    up = MOUSEEVENTF_MIDDLEUP
  }
  const count = Math.max(1, Math.min(5, Math.floor(clickCount) || 1))
  for (let i = 0; i < count; i++) {
    api.mouseEvent(down, 0, 0, 0, 0)
    await sleep(10)
    api.mouseEvent(up, 0, 0, 0, 0)
    if (i < count - 1) await sleep(20)
  }
}

export function mouseScroll(direction: NativeScrollDirection, notches: number): void {
  const api = getApi()
  const amount = Math.max(1, Math.min(100, Math.floor(notches) || 1))
  if (direction === 'left' || direction === 'right') {
    const delta = (direction === 'right' ? 1 : -1) * amount * 120
    api.mouseEvent(MOUSEEVENTF_HWHEEL, 0, 0, delta >>> 0, 0)
    return
  }
  // Windows 滚轮：正数向上滚，负数向下滚
  const delta = (direction === 'up' ? 1 : -1) * amount * 120
  api.mouseEvent(MOUSEEVENTF_WHEEL, 0, 0, delta >>> 0, 0)
}

export async function keyPress(virtualKey: number, modifierKeys: number[] = []): Promise<void> {
  const api = getApi()
  const vk = Math.max(0, Math.min(255, Math.floor(virtualKey)))
  if (!vk) throw new Error('无效的虚拟键码')
  for (const modifier of modifierKeys) {
    api.keybdEvent(modifier, 0, 0, 0)
  }
  if (modifierKeys.length > 0) await sleep(5)
  api.keybdEvent(vk, 0, 0, 0)
  await sleep(10)
  api.keybdEvent(vk, 0, KEYEVENTF_KEYUP, 0)
  for (let i = modifierKeys.length - 1; i >= 0; i--) {
    api.keybdEvent(modifierKeys[i], 0, KEYEVENTF_KEYUP, 0)
  }
}

/**
 * 通过 KEYEVENTF_UNICODE 直接注入文本（支持中文、无需剪贴板、无需按键布局映射）
 */
export function typeUnicodeText(text: string): void {
  if (!text) return
  const api = getApi()
  const inputs: any[] = []
  const pushKeyboard = (wVk: number, wScan: number, flags: number) => {
    inputs.push({
      type: INPUT_KEYBOARD,
      u: { ki: { wVk, wScan, dwFlags: flags, time: 0, dwExtraInfo: 0 } }
    })
  }
  const pushKey = (vk: number) => {
    pushKeyboard(vk, 0, 0)
    pushKeyboard(vk, 0, KEYEVENTF_KEYUP)
  }
  const pushUnicodeUnit = (unit: number) => {
    pushKeyboard(0, unit, KEYEVENTF_UNICODE)
    pushKeyboard(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)
  }

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 13) continue // 忽略 \r，避免 \r\n 生成两次回车
    if (code === 10) {
      pushKey(VK_RETURN)
    } else if (code === 9) {
      pushKey(VK_TAB)
    } else {
      pushUnicodeUnit(code)
    }
  }

  const chunkSize = 128
  for (let offset = 0; offset < inputs.length; offset += chunkSize) {
    const chunk = inputs.slice(offset, offset + chunkSize)
    const sent = api.sendInput(chunk.length, chunk, api.inputSize)
    if (Number(sent) !== chunk.length) {
      throw new Error(`原生文本输入失败（已发送 ${sent}/${chunk.length}）`)
    }
  }
}
