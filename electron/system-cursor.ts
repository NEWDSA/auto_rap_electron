import fs from 'fs'
import os from 'os'
import path from 'path'

/**
 * Windows 系统光标替换：
 * 录制时通过 user32.SetSystemCursor 把系统指针直接替换为大号红色十字光标，
 * 这样十字光标与硬件指针完全重合（热区在十字中心），不存在悬浮窗跟随延迟；
 * 录制结束后调用 SystemParametersInfo(SPI_SETCURSORS) 恢复系统光标方案。
 */

const CURSOR_SIZE = 64
const HOTSPOT = CURSOR_SIZE / 2
const WHITE_RADIUS = 4.2
const RED_RADIUS = 2.2
const RED = { r: 255, g: 26, b: 26 }

/** Windows 系统光标 ID（winuser.h 中的 OCR_* 常量） */
const SYSTEM_CURSOR_IDS = [
  32512, // OCR_NORMAL
  32513, // OCR_IBEAM
  32514, // OCR_WAIT
  32515, // OCR_CROSS
  32516, // OCR_UP
  32640, // OCR_SIZE
  32641, // OCR_ICON
  32642, // OCR_SIZENWSE
  32643, // OCR_SIZENESW
  32644, // OCR_SIZEWE
  32645, // OCR_SIZENS
  32646, // OCR_SIZEALL
  32648, // OCR_NO
  32649, // OCR_HAND
  32650, // OCR_APPSTARTING
  32651 // OCR_HELP
]

const SPI_SETCURSORS = 0x0057
const SPIF_SENDCHANGE = 0x0002

type KoffiFunc = (...args: any[]) => any

interface User32CursorApi {
  loadCursorFromFileW: KoffiFunc
  setSystemCursor: KoffiFunc
  systemParametersInfoW: KoffiFunc
}

let cachedApi: User32CursorApi | null = null
let apiLoadFailed = false
let crosshairActive = false
let exitHookRegistered = false

function getUser32Api(): User32CursorApi | null {
  if (process.platform !== 'win32') return null
  if (cachedApi) return cachedApi
  if (apiLoadFailed) return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const koffi = require('koffi')
    const user32 = koffi.load('user32.dll')
    cachedApi = {
      loadCursorFromFileW: user32.func('void * __stdcall LoadCursorFromFileW(str16 lpFileName)'),
      setSystemCursor: user32.func('int __stdcall SetSystemCursor(void *hcur, uint32 id)'),
      systemParametersInfoW: user32.func(
        'int __stdcall SystemParametersInfoW(uint32 uiAction, uint32 uiParam, void *pvParam, uint32 fWinIni)'
      )
    }
    return cachedApi
  } catch (error) {
    apiLoadFailed = true
    console.warn('[SystemCursor] 加载 user32 光标接口失败:', error)
    return null
  }
}

function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const lengthSq = dx * dx + dy * dy
  if (lengthSq === 0) return Math.hypot(px - x1, py - y1)
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSq))
  const projX = x1 + t * dx
  const projY = y1 + t * dy
  return Math.hypot(px - projX, py - projY)
}

/** 十字光标四条臂 + 中心点的距离场，距离越小越靠近红色核心 */
function distanceToCrosshair(x: number, y: number): number {
  let min = Math.hypot(x - HOTSPOT, y - HOTSPOT)
  const arms: Array<[number, number, number, number]> = [
    [HOTSPOT, 4, HOTSPOT, 22],
    [HOTSPOT, 42, HOTSPOT, 60],
    [4, HOTSPOT, 22, HOTSPOT],
    [42, HOTSPOT, 60, HOTSPOT]
  ]
  for (const [x1, y1, x2, y2] of arms) {
    min = Math.min(min, distanceToSegment(x, y, x1, y1, x2, y2))
  }
  return min
}

/** 4x4 超采样生成像素，返回小端 BGRA */
function renderCrosshairPixels(): { pixels: Buffer; alphas: Uint8Array } {
  const pixels = Buffer.alloc(CURSOR_SIZE * CURSOR_SIZE * 4)
  const alphas = new Uint8Array(CURSOR_SIZE * CURSOR_SIZE)
  const samplesPerAxis = 4
  const totalSamples = samplesPerAxis * samplesPerAxis

  for (let y = 0; y < CURSOR_SIZE; y++) {
    for (let x = 0; x < CURSOR_SIZE; x++) {
      let redSamples = 0
      let whiteSamples = 0
      for (let sy = 0; sy < samplesPerAxis; sy++) {
        for (let sx = 0; sx < samplesPerAxis; sx++) {
          const px = x + (sx + 0.5) / samplesPerAxis
          const py = y + (sy + 0.5) / samplesPerAxis
          const dist = distanceToCrosshair(px, py)
          if (dist <= RED_RADIUS) redSamples++
          else if (dist <= WHITE_RADIUS) whiteSamples++
        }
      }
      const opaque = redSamples + whiteSamples
      if (opaque === 0) continue

      const alpha = Math.round((opaque / totalSamples) * 255)
      const r = Math.round((redSamples * RED.r + whiteSamples * 255) / opaque)
      const g = Math.round((redSamples * RED.g + whiteSamples * 255) / opaque)
      const b = Math.round((redSamples * RED.b + whiteSamples * 255) / opaque)

      // DIB 像素按自底向上存储
      const invertedY = CURSOR_SIZE - 1 - y
      const pixelIndex = invertedY * CURSOR_SIZE + x
      const offset = pixelIndex * 4
      pixels[offset] = b
      pixels[offset + 1] = g
      pixels[offset + 2] = r
      pixels[offset + 3] = alpha
      alphas[pixelIndex] = alpha
    }
  }
  return { pixels, alphas }
}

/** 生成 Windows .cur 文件内容（ICONDIR + ICONDIRENTRY + BITMAPINFOHEADER + XOR + AND） */
function buildCrosshairCursorBuffer(): Buffer {
  const { pixels, alphas } = renderCrosshairPixels()
  const maskStride = Math.ceil(CURSOR_SIZE / 32) * 4
  const mask = Buffer.alloc(maskStride * CURSOR_SIZE)

  for (let row = 0; row < CURSOR_SIZE; row++) {
    for (let col = 0; col < CURSOR_SIZE; col++) {
      if (alphas[row * CURSOR_SIZE + col] !== 0) continue
      const byteIndex = row * maskStride + (col >> 3)
      mask[byteIndex] |= 0x80 >> (col & 7)
    }
  }

  const bitmapInfoHeader = Buffer.alloc(40)
  bitmapInfoHeader.writeUInt32LE(40, 0)
  bitmapInfoHeader.writeInt32LE(CURSOR_SIZE, 4)
  // XOR 位图与 AND 掩码上下拼接，高度为两倍
  bitmapInfoHeader.writeInt32LE(CURSOR_SIZE * 2, 8)
  bitmapInfoHeader.writeUInt16LE(1, 12)
  bitmapInfoHeader.writeUInt16LE(32, 14)
  bitmapInfoHeader.writeUInt32LE(0, 16)
  bitmapInfoHeader.writeUInt32LE(pixels.length + mask.length, 20)

  const image = Buffer.concat([bitmapInfoHeader, pixels, mask])
  const iconDir = Buffer.alloc(6)
  iconDir.writeUInt16LE(0, 0)
  iconDir.writeUInt16LE(2, 2) // CUR 类型
  iconDir.writeUInt16LE(1, 4)

  const iconDirEntry = Buffer.alloc(16)
  iconDirEntry.writeUInt8(CURSOR_SIZE, 0)
  iconDirEntry.writeUInt8(CURSOR_SIZE, 1)
  iconDirEntry.writeUInt8(0, 2)
  iconDirEntry.writeUInt8(0, 3)
  // CUR 的该字段表示热点坐标而非 planes/bitCount
  iconDirEntry.writeUInt16LE(HOTSPOT, 4)
  iconDirEntry.writeUInt16LE(HOTSPOT, 6)
  iconDirEntry.writeUInt32LE(image.length, 8)
  iconDirEntry.writeUInt32LE(iconDir.length + iconDirEntry.length, 12)

  return Buffer.concat([iconDir, iconDirEntry, image])
}

function writeCrosshairCursorFile(): string {
  const cursorPath = path.join(os.tmpdir(), 'auto_rap_red_crosshair_64.cur')
  fs.writeFileSync(cursorPath, buildCrosshairCursorBuffer())
  return cursorPath
}

/**
 * 将系统所有常用光标替换为大号红色十字光标。
 * @returns 是否成功应用
 */
export function applyRedCrosshairCursor(): boolean {
  if (process.platform !== 'win32') return false
  const api = getUser32Api()
  if (!api) return false
  // 已应用时无需重复替换
  if (crosshairActive) return true

  try {
    const cursorPath = writeCrosshairCursorFile()
    let appliedCount = 0
    for (const cursorId of SYSTEM_CURSOR_IDS) {
      try {
        const handle = api.loadCursorFromFileW(cursorPath)
        if (!handle) continue
        const ok = api.setSystemCursor(handle, cursorId)
        if (ok) appliedCount++
        // 成功时系统会接管并销毁 handle，失败时保持不重复销毁以免出现悬空句柄
      } catch (error) {
        console.warn(`[SystemCursor] 替换系统光标 ${cursorId} 失败:`, error)
      }
    }
    if (appliedCount === 0) {
      console.warn('[SystemCursor] 未能替换任何系统光标')
      return false
    }
    crosshairActive = true
    ensureExitHook()
    return true
  } catch (error) {
    console.warn('[SystemCursor] 应用红色十字光标失败:', error)
    return false
  }
}

/** 恢复系统默认/当前方案光标 */
export function restoreSystemCursor(): void {
  if (!crosshairActive) return
  crosshairActive = false
  const api = getUser32Api()
  if (!api) return
  try {
    const ok = api.systemParametersInfoW(SPI_SETCURSORS, 0, null, SPIF_SENDCHANGE)
    if (!ok) {
      console.warn('[SystemCursor] 恢复系统光标失败')
    }
  } catch (error) {
    console.warn('[SystemCursor] 恢复系统光标异常:', error)
  }
}

export function isRedCrosshairCursorActive(): boolean {
  return crosshairActive
}

function ensureExitHook(): void {
  if (exitHookRegistered) return
  exitHookRegistered = true
  process.once('exit', () => {
    restoreSystemCursor()
  })
}
