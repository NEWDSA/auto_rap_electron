/**
 * UIA（UI Automation）桥接模块
 *
 * 完全走 Python 子进程（scripts/uia_bridge.py），调用成熟的 uiautomation 库：
 *  - 录制时：Python 用 ControlFromPoint(x, y) 反查控件，输出 JSON
 *  - 回放时：Python 按 automationId / name+controlType 查找控件并执行 pattern
 *
 * 为什么不用 win-auto-ts：
 *  - 它是纯 ESM 包，Electron 主进程（CommonJS）require 不了
 *  - 动态 import() 在 asar 打包后行为不稳定
 *  - Python uiautomation 库影刀同类底层，成熟稳定，零 Node 原生依赖
 *
 * 设计原则：
 *  - 所有 UIA 调用都包 try/catch，失败静默降级为纯坐标模式
 *  - Python 脚本输出单行 JSON，Node 侧 parse 后返回
 */

import { spawn } from 'child_process'
import path from 'path'

/** 控件类型的简短标识（与 Python 端输出对齐） */
export type UiaLocatorType =
  | 'button'
  | 'edit'
  | 'menuitem'
  | 'checkbox'
  | 'combobox'
  | 'listitem'
  | 'label'
  | 'radiobutton'
  | 'tab'
  | 'treeitem'
  | 'datagrid'
  | 'dataitem'
  | 'hyperlink'
  | 'slider'
  | 'spinner'
  | 'progressbar'
  | 'image'
  | 'window'
  | 'pane'
  | 'custom'

/** 录制时为某个动作附加的控件定位信息 */
export interface UiaLocator {
  controlType: UiaLocatorType
  name: string
  automationId?: string
  className?: string
  windowTitle?: string
  windowClassName?: string
  /** 录制点击位置在控件矩形内的相对比例，供无 Pattern 控件按当前位置回放 */
  relativeX?: number
  relativeY?: number
  boundingRect?: { left: number; top: number; right: number; bottom: number }
}

/**
 * 定位 uia_bridge.py 脚本路径。
 * - dev 模式：__dirname 是 dist-electron/，脚本在项目根 scripts/
 * - packaged 模式：脚本被 extraResources 放到 resources/scripts/
 */
function resolveUiaScript(): string {
  // packaged：process.resourcesPath 指向 resources/
  if (process.resourcesPath) {
    const packed = path.join(process.resourcesPath, 'scripts', 'uia_bridge.py')
    if (require('fs').existsSync(packed)) return packed
  }
  // dev：dist-electron/../scripts/
  return path.join(__dirname, '..', 'scripts', 'uia_bridge.py')
}

const UIA_SCRIPT = resolveUiaScript()
console.log('[UiaBridge] 脚本路径:', UIA_SCRIPT, '存在:', require('fs').existsSync(UIA_SCRIPT))

/**
 * 调用 Python UIA 脚本，返回 stdout 第一行 JSON。
 */
function callPython(args: string[], timeoutMs = 3000): Promise<any> {
  return new Promise(resolve => {
    try {
      console.log('[UiaBridge] 调用 Python:', UIA_SCRIPT, args.join(' '))
      const py = spawn('python', [UIA_SCRIPT, ...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })

      let stdout = ''
      let stderr = ''
      let settled = false

      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try { py.kill() } catch {}
        resolve({ found: false, ok: false, error: 'timeout' })
      }, timeoutMs)

      py.stdout.on('data', (d) => { stdout += d.toString() })
      py.stderr.on('data', (d) => { stderr += d.toString() })

      py.on('close', (code) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try {
          const line = stdout.trim().split('\n')[0]
          if (line) {
            resolve(JSON.parse(line))
          } else {
            resolve({ found: false, ok: false, error: `exit ${code}: ${stderr.slice(0, 200)}` })
          }
        } catch (e) {
          resolve({ found: false, ok: false, error: 'json parse failed' })
        }
      })

      py.on('error', (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ found: false, ok: false, error: err.message })
      })
    } catch (err: any) {
      resolve({ found: false, ok: false, error: err?.message || String(err) })
    }
  })
}

/**
 * 根据屏幕物理坐标反查 UIA 控件。
 */
export async function locateElementAt(
  physicalX: number,
  physicalY: number
): Promise<UiaLocator | null> {
  try {
    const result = await callPython(['inspect', String(Math.round(physicalX)), String(Math.round(physicalY))], 2000)
    if (!result || result.found !== true) return null
    return {
      controlType: (result.controlType || 'custom') as UiaLocatorType,
      name: result.name || '',
      automationId: result.automationId || undefined,
      className: result.className || undefined,
      windowTitle: result.windowTitle || undefined,
      windowClassName: result.windowClassName || undefined,
      boundingRect: result.boundingRect || undefined,
    }
  } catch (error) {
    console.debug('[UiaBridge] locateElementAt 失败:', error)
    return null
  }
}

/**
 * 按 locator 执行 UIA InvokePattern 点击（button / menuitem / hyperlink 等）。
 */
export async function invokeByLocator(locator: UiaLocator): Promise<boolean> {
  try {
    const result = await callPython([
      'invoke',
      locator.automationId || '',
      locator.name || '',
      locator.controlType,
      String(locator.relativeX ?? 0.5),
      String(locator.relativeY ?? 0.5),
      locator.windowTitle || '',
      locator.className || '',
      locator.windowClassName || '',
    ], 8000)
    return result?.ok === true
  } catch (error) {
    console.debug('[UiaBridge] invokeByLocator 失败:', error)
    return false
  }
}

/**
 * 按 locator 向 edit 控件写入文本（ValuePattern）。
 */
export async function setValueByLocator(locator: UiaLocator, text: string): Promise<boolean> {
  try {
    const result = await callPython([
      'setvalue',
      locator.automationId || '',
      locator.name || '',
      locator.controlType,
      text,
      locator.windowTitle || '',
      locator.className || '',
      locator.windowClassName || '',
    ], 5000)
    return result?.ok === true
  } catch (error) {
    console.debug('[UiaBridge] setValueByLocator 失败:', error)
    return false
  }
}

/**
 * 按 locator 切换 checkbox / toggle button。
 */
export async function toggleByLocator(locator: UiaLocator): Promise<boolean> {
  try {
    const result = await callPython([
      'toggle',
      locator.automationId || '',
      locator.name || '',
      locator.controlType,
      String(locator.relativeX ?? 0.5),
      String(locator.relativeY ?? 0.5),
      locator.windowTitle || '',
      locator.className || '',
      locator.windowClassName || '',
    ], 8000)
    return result?.ok === true
  } catch (error) {
    console.debug('[UiaBridge] toggleByLocator 失败:', error)
    return false
  }
}

/**
 * 按 locator 选中 listitem / radiobutton / tab。
 */
export async function selectByLocator(locator: UiaLocator): Promise<boolean> {
  try {
    const result = await callPython([
      'select',
      locator.automationId || '',
      locator.name || '',
      locator.controlType,
      String(locator.relativeX ?? 0.5),
      String(locator.relativeY ?? 0.5),
      locator.windowTitle || '',
      locator.className || '',
      locator.windowClassName || '',
    ], 8000)
    return result?.ok === true
  } catch (error) {
    console.debug('[UiaBridge] selectByLocator 失败:', error)
    return false
  }
}

/**
 * 模块清理（应用退出时调用，Python 子进程都是短命的，无需特殊清理）。
 */
export function disposeUiaBridge(): void {
  // no-op
}
