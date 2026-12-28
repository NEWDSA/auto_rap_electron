/**
 * PyAutoGUI 成熟方案桥接模块
 *
 * 标准做法（参考 PyAutoGUI / pynput / pywinauto 开源项目）：
 * 1. Python 子进程最开头调 SetProcessDpiAwarenessContext(-4) 设为 PER_MONITOR_AWARE_V2
 * 2. 用 pyautogui.click(x, y) / pyautogui.typewrite(text) 执行
 * 3. Python 进程自己控制 DPI 感知，确保录制坐标和回放坐标用同一套物理坐标系
 *
 * 为什么不用 nut-js：
 * nut-js 内部 libnut 原生模块可能不是 PER_MONITOR_AWARE_V2，
 * 导致 uiohook 上报的物理坐标被 SetCursorPos 钳制到逻辑范围 → 鼠标乱飞
 */

import { spawn } from 'child_process'
import path from 'path'
import os from 'os'
import fs from 'fs'

const PYTHON_SCRIPT = path.join(__dirname, '..', 'replay_pyautogui.py')

/**
 * 调用 Python 脚本执行单个动作
 */
async function callPython(action: Record<string, unknown>): Promise<void> {
  return new Promise((resolve, reject) => {
    // 把动作列表写到临时 JSON 文件
    const tmpFile = path.join(os.tmpdir(), `auto_rap_action_${Date.now()}_${Math.random().toString(36).slice(2)}.json`)
    fs.writeFileSync(tmpFile, JSON.stringify([action]), 'utf-8')

    const python = spawn('python', [PYTHON_SCRIPT, tmpFile], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''

    python.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    python.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    python.on('close', (code) => {
      // 清理临时文件
      try {
        fs.unlinkSync(tmpFile)
      } catch {}

      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`Python 执行失败 (exit ${code}): ${stderr || stdout}`))
      }
    })
  })
}

/**
 * 用 PyAutoGUI 点击指定坐标
 */
export async function pyAutoClick(
  x: number,
  y: number,
  button: 'left' | 'right' | 'middle' = 'left',
  clickCount = 1
): Promise<void> {
  await callPython({
    type: 'click',
    data: { x, y, button, clickCount },
  })
}

/**
 * 用 PyAutoGUI 移动鼠标
 */
export async function pyAutoMove(x: number, y: number): Promise<void> {
  await callPython({
    type: 'move',
    data: { x, y },
  })
}

/**
 * 用 PyAutoGUI 输入文本
 */
export async function pyAutoType(text: string): Promise<void> {
  await callPython({
    type: 'type',
    data: { text },
  })
}

/**
 * 用 PyAutoGUI 滚轮
 */
export async function pyAutoScroll(amount: number): Promise<void> {
  await callPython({
    type: 'scroll',
    data: { amount },
  })
}
