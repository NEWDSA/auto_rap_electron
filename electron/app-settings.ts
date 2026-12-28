import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import {
  DEFAULT_RECORDER_PAUSE_HOTKEY,
  DEFAULT_RECORDER_STOP_HOTKEY,
  normalizeHotkey
} from './recorder-hotkey'

/**
 * 应用运行配置（持久化到 userData/app-settings.json）
 */
export interface AppSettings {
  /** 开机自启动 */
  autoLaunch: boolean
  /** 关闭主窗口时保持后台运行（最小化到系统托盘） */
  keepRunningInBackground: boolean
  /** 桌面录制停止热键（组合键，如 Ctrl+Alt+F9） */
  recorderStopHotkey: string
  /** 桌面录制暂停/继续热键（组合键，如 Ctrl+Alt+P） */
  recorderPauseHotkey: string
  /** 录制开始倒计时期间是否自动最小化所有窗口回到桌面（默认关闭，避免影响用户已有窗口状态） */
  minimizeAllWindowsOnRecord: boolean
}

/** 默认配置：开机自启动 + 保持后台运行 */
export const DEFAULT_APP_SETTINGS: AppSettings = {
  autoLaunch: true,
  keepRunningInBackground: true,
  recorderStopHotkey: DEFAULT_RECORDER_STOP_HOTKEY,
  recorderPauseHotkey: DEFAULT_RECORDER_PAUSE_HOTKEY,
  minimizeAllWindowsOnRecord: false,
}

let cachedSettings: AppSettings | null = null

function getSettingsFilePath(): string {
  return path.join(app.getPath('userData'), 'app-settings.json')
}

function normalizeSettings(
  raw: Partial<AppSettings> | null | undefined,
  fallback: AppSettings
): AppSettings {
  return {
    autoLaunch: typeof raw?.autoLaunch === 'boolean' ? raw.autoLaunch : fallback.autoLaunch,
    keepRunningInBackground:
      typeof raw?.keepRunningInBackground === 'boolean'
        ? raw.keepRunningInBackground
        : fallback.keepRunningInBackground,
    recorderStopHotkey: normalizeHotkey(raw?.recorderStopHotkey) || fallback.recorderStopHotkey,
    recorderPauseHotkey: normalizeHotkey(raw?.recorderPauseHotkey) || fallback.recorderPauseHotkey,
    minimizeAllWindowsOnRecord:
      typeof raw?.minimizeAllWindowsOnRecord === 'boolean'
        ? raw.minimizeAllWindowsOnRecord
        : fallback.minimizeAllWindowsOnRecord,
  }
}

/** 读取运行配置（文件不存在或损坏时回退到默认配置） */
export function loadAppSettings(): AppSettings {
  if (cachedSettings) return { ...cachedSettings }

  let loaded: Partial<AppSettings> = {}
  try {
    const filePath = getSettingsFilePath()
    if (fs.existsSync(filePath)) {
      loaded = JSON.parse(fs.readFileSync(filePath, 'utf8')) || {}
    }
  } catch (error) {
    console.warn('读取应用运行配置失败，将使用默认配置:', error)
  }

  cachedSettings = normalizeSettings(loaded, DEFAULT_APP_SETTINGS)
  return { ...cachedSettings }
}

/** 保存运行配置并更新内存缓存 */
export function saveAppSettings(partial: Partial<AppSettings>): AppSettings {
  const current = loadAppSettings()
  const next = normalizeSettings({ ...current, ...partial }, current)
  cachedSettings = next

  try {
    const filePath = getSettingsFilePath()
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf8')
  } catch (error) {
    console.error('保存应用运行配置失败:', error)
  }

  return { ...next }
}

/**
 * 将开机自启动配置同步到操作系统
 * - Windows：写入登录启动项；开启后台运行时附加 --hidden，登录后直接隐藏到托盘
 * - macOS：使用 openAsHidden
 */
export function applyAutoLaunch(settings: AppSettings): boolean {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return false

  try {
    const options: Parameters<typeof app.setLoginItemSettings>[0] = {
      openAtLogin: settings.autoLaunch,
      path: process.execPath,
    }

    if (process.platform === 'darwin') {
      options.openAsHidden = settings.keepRunningInBackground
    } else {
      const args: string[] = []
      if (!app.isPackaged) {
        // 开发模式下登录项需要指定应用入口路径
        args.push(app.getAppPath())
      }
      if (settings.keepRunningInBackground) {
        args.push('--hidden')
      }
      options.args = args
    }

    app.setLoginItemSettings(options)
    return true
  } catch (error) {
    console.error('应用开机自启动设置失败:', error)
    return false
  }
}
