import { BrowserWindow, globalShortcut, screen } from 'electron'
import { randomUUID } from 'crypto'
import path from 'path'
import { execFile } from 'child_process'
import type {
  UiohookKeyboardEvent,
  UiohookMouseEvent,
  UiohookWheelEvent
} from 'uiohook-napi'
import { loadAppSettings } from './app-settings'
import {
  matchesStopHotkey,
  normalizeHotkey,
  parseStopHotkey,
  toElectronAccelerator,
  type ParsedStopHotkey
} from './recorder-hotkey'
import type { UiaLocator } from './uia-bridge'
import { applyRedCrosshairCursor, restoreSystemCursor } from './system-cursor'

type UiohookModule = typeof import('uiohook-napi')

let uiohookModule: UiohookModule | null = null

/**
 * 延迟加载 uiohook-napi，避免在不需要桌面录制时初始化原生模块
 */
function getUiohookModule(): UiohookModule {
  if (!uiohookModule) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    uiohookModule = require('uiohook-napi') as UiohookModule
  }
  return uiohookModule
}

export type DesktopRecordActionType =
  | 'desktop-click'
  | 'desktop-type'
  | 'desktop-key'
  | 'desktop-scroll'

export interface DesktopRecordAction {
  id: string
  type: DesktopRecordActionType
  timestamp: number
  data: Record<string, any> & {
    /** UIA 控件 locator（异步反查后回填） */
    uiaLocator?: UiaLocator
    /** 是否成功反查到 UIA 控件 */
    hasUiaLocator?: boolean
  }
}

export interface DesktopRecordingOptions {
  countdown?: number
}

export interface DesktopRecordingResult {
  success: boolean
  data?: {
    actions?: DesktopRecordAction[]
    cancelled?: boolean
    phase?: RecorderPhase
  }
  error?: string
}

export type RecorderPhase = 'idle' | 'countdown' | 'recording' | 'paused'

export interface RecorderStatusPayload {
  phase: RecorderPhase
  seconds: number
  actions: number
  elapsedMs: number
  stopHotkey: string
  pauseHotkey: string
}

export interface DesktopOverlayOptions {
  /** 悬浮窗外置 preload 路径，默认 dist-electron/preload.js */
  preloadPath?: string
  /** 悬浮窗主页面路径，默认 dist/recorder-overlay.html */
  filePath?: string
  /** 开发模式 URL 前缀，默认 VITE_DEV_SERVER_URL 或 http://127.0.0.1:3000 */
  devServerUrl?: string
}

type MouseButtonName = 'left' | 'right' | 'middle'
type WheelOrientation = 'vertical' | 'horizontal'

interface PendingClick {
  x: number
  y: number
  button: MouseButtonName
  count: number
  timestamp: number
  lastTime: number
  timer: ReturnType<typeof setTimeout> | null
}

interface PendingWheel {
  x: number
  y: number
  orientation: WheelOrientation
  delta: number
  timestamp: number
  lastTime: number
  timer: ReturnType<typeof setTimeout> | null
}

interface PressedClick {
  x: number
  y: number
  button: MouseButtonName
  timestamp: number
  /** 按下期间移动超过阈值，视为拖拽，不再兜底记成点击 */
  dragging: boolean
  timer: ReturnType<typeof setTimeout> | null
}

const MODIFIER_KEY_NAMES = new Set([
  'Ctrl',
  'CtrlRight',
  'Alt',
  'AltRight',
  'Shift',
  'ShiftRight',
  'Meta',
  'MetaRight'
])

const SHIFTED_DIGITS = ')!@#$%^&*('

const PUNCTUATION_CHARS: Record<string, { normal: string; shift: string }> = {
  Backquote: { normal: '`', shift: '~' },
  Minus: { normal: '-', shift: '_' },
  Equal: { normal: '=', shift: '+' },
  BracketLeft: { normal: '[', shift: '{' },
  BracketRight: { normal: ']', shift: '}' },
  Backslash: { normal: '\\', shift: '|' },
  Semicolon: { normal: ';', shift: ':' },
  Quote: { normal: "'", shift: '"' },
  Comma: { normal: ',', shift: '<' },
  Period: { normal: '.', shift: '>' },
  Slash: { normal: '/', shift: '?' }
}

const NUMPAD_SYMBOL_CHARS: Record<string, string> = {
  NumpadMultiply: '*',
  NumpadAdd: '+',
  NumpadSubtract: '-',
  NumpadDecimal: '.',
  NumpadDivide: '/'
}

const CLICK_AGGREGATE_MS = 350
const WHEEL_AGGREGATE_MS = 180
const TEXT_IDLE_FLUSH_MS = 700
/** 按下后若系统丢失 mouseup/click 事件，超过该时长仍未抬起则按点击兜底记录 */
const CLICK_PRESS_FALLBACK_MS = 700
/** 按下期间移动超过该像素距离视为拖拽 */
const DRAG_THRESHOLD_PX = 12

/**
 * Windows 桌面全局录制服务
 * 使用 uiohook-napi 监听系统级鼠标、滚轮和键盘事件，
 * 按用户配置的停止热键结束录制，并通过主窗口事件通道返回录制动作。
 * 录制的坐标统一换算为屏幕物理像素，回放时再按显示器缩放换算回系统逻辑坐标。
 */
export class DesktopRecorderService {
  private mainWindow: BrowserWindow
  private isPreparing = false
  private isRecording = false
  private isPaused = false
  private suppressCapture = false

  private stopHotkeyLabel: string
  private pauseHotkeyLabel: string
  private parsedStopHotkey: ParsedStopHotkey | null = null
  private parsedPauseHotkey: ParsedStopHotkey | null = null
  private countdownSeconds = 3
  private currentCountdown = 0
  private hotkeyToggleRegistered = false
  private registeredToggleAccelerator: string | null = null
  private pauseHotkeyRegistered = false
  private registeredPauseAccelerator: string | null = null

  /** 录制开始倒计时期间是否自动最小化所有窗口回到桌面 */
  private minimizeAllWindowsOnRecord: boolean

  private actions: DesktopRecordAction[] = []
  private recordingStartTime = 0
  private pausedAt = 0
  private pausedTotalMs = 0
  private pausedIntervals: Array<{ start: number; end: number }> = []

  private countdownTimer: ReturnType<typeof setTimeout> | null = null
  private countdownResolve: (() => void) | null = null
  private statusTimer: ReturnType<typeof setInterval> | null = null

  private overlayEnabled = false
  private overlayOptions: Required<DesktopOverlayOptions>
  private barWindow: BrowserWindow | null = null
  private countdownWindow: BrowserWindow | null = null

  private textBuffer = ''
  private textStartTime = 0
  private textEndTime = 0
  private textFlushTimer: ReturnType<typeof setTimeout> | null = null

  private pendingClick: PendingClick | null = null
  private pendingWheel: PendingWheel | null = null
  private pressedButton: PressedClick | null = null

  private capsLockOn = false

  private hookAttached = false
  private hookRunning = false
  private keyNameByCode: Map<number, string> | null = null

  private readonly boundKeyDown = (event: UiohookKeyboardEvent) => {
    this.handleKeyDown(event)
  }

  private readonly boundMouseDown = (event: UiohookMouseEvent) => {
    this.handleMouseDown(event)
  }

  private readonly boundMouseUp = (event: UiohookMouseEvent) => {
    this.handleMouseUp(event)
  }

  private readonly boundWheel = (event: UiohookWheelEvent) => {
    this.handleWheel(event)
  }

  private readonly boundMouseMove = (event: UiohookMouseEvent) => {
    this.handleMouseMove(event)
  }

  constructor(
    mainWindow: BrowserWindow,
    stopHotkey?: string,
    pauseHotkey?: string,
    overlayOptions?: DesktopOverlayOptions | null
  ) {
    this.mainWindow = mainWindow
    const settings = loadAppSettings()
    this.stopHotkeyLabel = normalizeHotkey(stopHotkey) || settings.recorderStopHotkey
    this.pauseHotkeyLabel = normalizeHotkey(pauseHotkey) || settings.recorderPauseHotkey
    this.minimizeAllWindowsOnRecord = settings.minimizeAllWindowsOnRecord
    this.overlayEnabled = overlayOptions !== undefined && overlayOptions !== null
    this.overlayOptions = {
      preloadPath: overlayOptions?.preloadPath || path.join(__dirname, 'preload.js'),
      filePath: overlayOptions?.filePath || path.join(__dirname, '../dist/recorder-overlay.html'),
      devServerUrl:
        overlayOptions?.devServerUrl ||
        process.env.VITE_DEV_SERVER_URL ||
        'http://127.0.0.1:3000',
    }
  }

  /** 当前开始/停止录制热键（规范化组合键字符串） */
  public getStopHotkey(): string {
    return this.stopHotkeyLabel
  }

  /** 当前暂停/继续录制热键（规范化组合键字符串） */
  public getPauseHotkey(): string {
    return this.pauseHotkeyLabel
  }

  /** 更新停止录制热键（调用前应先做冲突检测） */
  public setStopHotkey(raw: string): string {
    const label = normalizeHotkey(raw)
    if (!label) {
      throw new Error('无效的停止录制热键')
    }
    if (label === this.pauseHotkeyLabel) {
      throw new Error('开始/停止热键不能与暂停热键相同')
    }
    this.stopHotkeyLabel = label
    // 录制中立即生效；未录制时延迟到 startRecording 加载原生模块后再解析
    if (this.isRecording) {
      this.refreshParsedHotkeys()
    } else {
      this.parsedStopHotkey = null
    }
    if (this.hotkeyToggleRegistered) {
      this.unregisterToggleHotkey()
      this.registerToggleHotkey()
    }
    this.emitStatus()
    return label
  }

  /** 更新暂停/继续录制热键（调用前应先做冲突检测） */
  public setPauseHotkey(raw: string): string {
    const label = normalizeHotkey(raw)
    if (!label) {
      throw new Error('无效的暂停录制热键')
    }
    if (label === this.stopHotkeyLabel) {
      throw new Error('暂停热键不能与开始/停止热键相同')
    }
    this.pauseHotkeyLabel = label
    if (this.isRecording) {
      this.refreshParsedHotkeys()
    } else {
      this.parsedPauseHotkey = null
    }
    if (this.pauseHotkeyRegistered) {
      this.unregisterPauseHotkey()
      this.registerPauseHotkey()
    }
    this.emitStatus()
    return label
  }

  /** 设置快捷键启动录制时使用的倒计时秒数（与录制界面保持一致） */
  public setCountdown(seconds: number): void {
    const value = Math.floor(Number(seconds))
    if (Number.isFinite(value)) {
      this.countdownSeconds = Math.max(0, Math.min(10, value))
    }
  }

  /** 更新「录制时是否自动最小化所有窗口」开关（设置界面变更时调用） */
  public setMinimizeAllWindowsOnRecord(enabled: boolean): void {
    this.minimizeAllWindowsOnRecord = Boolean(enabled)
  }

  /** 当前「录制时是否自动最小化所有窗口」开关状态 */
  public getMinimizeAllWindowsOnRecord(): boolean {
    return this.minimizeAllWindowsOnRecord
  }

  /**
   * 最小化所有窗口回到桌面（等价于任务栏右键→"显示桌面"）。
   *
   * 实现方式：通过 PowerShell 调用 Shell.Application COM 对象的 MinimizeAll() 方法，
   * 这是 Windows 官方推荐的"最小化所有窗口"API（Shell.MinimizeAll），
   * 与点击任务栏"显示桌面"按钮、Win+D 热键效果一致，但非切换式（不会误恢复）。
   *
   * 成熟 RPA（Power Automate Desktop / UiPath / Taskt）均采用此 API 实现"最小化所有窗口"动作。
   *
   * 使用 execFile 而非 exec，避免命令注入风险；
   * 使用 -WindowStyle Hidden 隐藏 PowerShell 窗口；
   * fire-and-forget：调用失败不影响录制流程，仅打日志。
   */
  private minimizeAllWindows(): void {
    if (process.platform !== 'win32') return
    try {
      const psCommand = '(New-Object -ComObject Shell.Application).MinimizeAll()'
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCommand],
        { timeout: 3000 },
        error => {
          if (error) {
            console.warn('[DesktopRecorder] 最小化所有窗口失败（忽略，继续录制）:', error.message)
          }
        }
      )
    } catch (error) {
      console.warn('[DesktopRecorder] 最小化所有窗口异常（忽略，继续录制）:', error)
    }
  }

  /** 全局注册「按一次开始/再按一次停止」的切换热键 */
  public registerToggleHotkey(): boolean {
    this.unregisterToggleHotkey()
    const accelerator = toElectronAccelerator(this.stopHotkeyLabel)
    if (!accelerator) return false
    try {
      const ok = globalShortcut.register(accelerator, () => {
        void this.toggleRecording()
      })
      this.hotkeyToggleRegistered = Boolean(ok)
      this.registeredToggleAccelerator = this.hotkeyToggleRegistered ? accelerator : null
      if (!ok) {
        console.warn(`注册录制切换热键失败: ${accelerator} 可能已被占用`)
      }
      return this.hotkeyToggleRegistered
    } catch (error) {
      console.warn('注册录制切换热键异常:', error)
      this.hotkeyToggleRegistered = false
      return false
    }
  }

  /** 临时注销切换热键，供热键冲突检测/变更使用 */
  public unregisterToggleHotkey(): void {
    if (!this.hotkeyToggleRegistered || !this.registeredToggleAccelerator) return
    try {
      globalShortcut.unregister(this.registeredToggleAccelerator)
    } catch (error) {
      console.warn('注销录制切换热键失败:', error)
    }
    this.hotkeyToggleRegistered = false
    this.registeredToggleAccelerator = null
  }

  /** 全局注册「暂停/继续」热键 */
  public registerPauseHotkey(): boolean {
    this.unregisterPauseHotkey()
    const accelerator = toElectronAccelerator(this.pauseHotkeyLabel)
    if (!accelerator) return false
    try {
      const ok = globalShortcut.register(accelerator, () => {
        void this.togglePause()
      })
      this.pauseHotkeyRegistered = Boolean(ok)
      this.registeredPauseAccelerator = this.pauseHotkeyRegistered ? accelerator : null
      if (!ok) {
        console.warn(`注册录制暂停热键失败: ${accelerator} 可能已被占用`)
      }
      return this.pauseHotkeyRegistered
    } catch (error) {
      console.warn('注册录制暂停热键异常:', error)
      this.pauseHotkeyRegistered = false
      return false
    }
  }

  /** 临时注销暂停热键，供热键冲突检测/变更使用 */
  public unregisterPauseHotkey(): void {
    if (!this.pauseHotkeyRegistered || !this.registeredPauseAccelerator) return
    try {
      globalShortcut.unregister(this.registeredPauseAccelerator)
    } catch (error) {
      console.warn('注销录制暂停热键失败:', error)
    }
    this.pauseHotkeyRegistered = false
    this.registeredPauseAccelerator = null
  }

  /** 冲突检测时临时注销/恢复应用自身占用的两个录制热键 */
  public unregisterOwnHotkeys(): void {
    this.unregisterToggleHotkey()
    this.unregisterPauseHotkey()
  }

  public registerOwnHotkeys(): void {
    this.registerToggleHotkey()
    this.registerPauseHotkey()
  }

  /** 快捷键触发的开始/停止切换（状态判定均在 await 前完成，倒计时期间可再次按键停止） */
  public async toggleRecording(): Promise<DesktopRecordingResult | null> {
    if (this.isActive()) {
      return await this.stopRecording()
    }
    return await this.startRecording({ countdown: this.countdownSeconds })
  }

  /** 暂停桌面录制：清空并落盘缓冲动作，暂停期间的输入不再记录，计时冻结 */
  public pauseRecording(): DesktopRecordingResult {
    if (!this.isRecording || this.isPaused) {
      return { success: false, error: '当前没有正在进行的录制' }
    }
    this.clearPressedButton()
    this.flushPendingClick()
    this.flushPendingWheel()
    this.flushText()
    this.isPaused = true
    this.pausedAt = Date.now()
    this.pausedIntervals.push({ start: this.pausedAt, end: 0 })
    this.clearTextTimer()
    this.emitStatus()
    return { success: true, data: { phase: this.getPhase() } }
  }

  /** 继续桌面录制 */
  public resumeRecording(): DesktopRecordingResult {
    if (!this.isRecording || !this.isPaused) {
      return { success: false, error: '当前录制未暂停' }
    }
    const resumedAt = Date.now()
    this.pausedTotalMs += resumedAt - this.pausedAt
    const lastPaused = this.pausedIntervals[this.pausedIntervals.length - 1]
    if (lastPaused && lastPaused.end === 0) {
      lastPaused.end = resumedAt
    }
    this.pausedAt = 0
    this.isPaused = false
    this.suppressCapture = false
    this.pendingClick = null
    this.pendingWheel = null
    this.emitStatus()
    return { success: true, data: { phase: this.getPhase() } }
  }

  /** 暂停/继续切换（供暂停热键与悬浮条按钮使用） */
  public togglePause(): DesktopRecordingResult {
    if (this.isPaused) return this.resumeRecording()
    return this.pauseRecording()
  }

  /** 当前录制阶段 */
  public getPhase(): RecorderPhase {
    if (this.isPreparing) return 'countdown'
    if (this.isPaused) return 'paused'
    if (this.isRecording) return 'recording'
    return 'idle'
  }

  /** 当前录制状态快照（供悬浮窗加载后立即同步） */
  public getStatus(): RecorderStatusPayload {
    return {
      phase: this.getPhase(),
      seconds: this.currentCountdown,
      actions: this.actions.length,
      elapsedMs: this.getElapsedMs(),
      stopHotkey: this.stopHotkeyLabel,
      pauseHotkey: this.pauseHotkeyLabel
    }
  }

  private refreshParsedHotkeys(): void {
    try {
      const uiohook = getUiohookModule()
      this.parsedStopHotkey = parseStopHotkey(this.stopHotkeyLabel, uiohook)
      this.parsedPauseHotkey = parseStopHotkey(this.pauseHotkeyLabel, uiohook)
    } catch (error) {
      console.warn('解析录制热键失败:', error)
      this.parsedStopHotkey = null
      this.parsedPauseHotkey = null
    }
  }

  /** 是否处于录制中或倒计时准备阶段 */
  public isActive(): boolean {
    return this.isPreparing || this.isRecording
  }

  /**
   * 开始桌面录制
   */
  public async startRecording(
    options: DesktopRecordingOptions = {}
  ): Promise<DesktopRecordingResult> {
    if (this.isActive()) {
      return { success: false, error: '已经在录制中' }
    }

    let uiohook: UiohookModule
    try {
      uiohook = getUiohookModule()
    } catch (error) {
      return {
        success: false,
        error: `桌面录制模块加载失败: ${error instanceof Error ? error.message : String(error)}`
      }
    }

    this.refreshParsedHotkeys()
    this.resetState()
    this.isPreparing = true
    this.currentCountdown = Math.max(
      0,
      Math.min(10, Math.floor(Number(options.countdown ?? this.countdownSeconds) || 0))
    )
    this.createOverlayWindows()
    if (this.currentCountdown > 0) {
      this.showCountdownWindow()
    }
    this.showBarWindow()
    this.startStatusTimer()
    this.emitStatus()

    try {
      // 最小化主窗口，让用户能够直接操作桌面上的其他应用
      this.minimizeMainWindow()

      // 可选：最小化所有窗口回到桌面（用户配置开启时生效）。
      // 放在 uiohook 挂载之前，避免 PowerShell 启动/COM 调用被误录为动作；
      // 放在倒计时循环之前，让进程启动延迟被倒计时完全吸收，用户无感。
      if (this.minimizeAllWindowsOnRecord) {
        this.minimizeAllWindows()
      }

      for (let seconds = this.currentCountdown; seconds > 0; seconds--) {
        if (!this.isPreparing) {
          this.restoreMainWindow()
          this.cleanupAfterFinish()
          return { success: true, data: { cancelled: true } }
        }
        this.currentCountdown = seconds
        this.sendToRenderer('recorder:countdown', { seconds, recording: false })
        this.emitStatus()
        await this.waitCountdown(1000)
      }

      if (!this.isPreparing) {
        this.restoreMainWindow()
        this.cleanupAfterFinish()
        return { success: true, data: { cancelled: true } }
      }

      // 倒计时结束后才挂全局监听并正式开始捕获
      this.attachHook()
      try {
        uiohook.uIOhook.start()
        this.hookRunning = true
      } catch (error) {
        this.detachHook()
        throw new Error(
          `启动全局键鼠监听失败: ${error instanceof Error ? error.message : String(error)}`
        )
      }

      this.isPreparing = false
      this.isRecording = true
      this.isPaused = false
      this.currentCountdown = 0
      this.recordingStartTime = Date.now()
      this.hideCountdownWindow()
      // 直接替换系统光标为红色十字光标，与硬件指针完全重合
      if (!applyRedCrosshairCursor()) {
        console.warn('[DesktopRecorder] 应用红色十字光标失败，继续使用系统默认光标')
      }
      this.sendToRenderer('recorder:countdown', { seconds: 0, recording: true })
      this.emitStatus()

      return { success: true }
    } catch (error) {
      this.isPreparing = false
      this.isRecording = false
      this.isPaused = false
      this.suppressCapture = false
      this.detachHook()
      this.stopHookSafely(uiohook)
      this.restoreMainWindow()
      this.cleanupAfterFinish()
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  /**
   * 停止桌面录制（倒计时阶段视为取消，倒计时结束后保存已录动作）
   */
  public async stopRecording(): Promise<DesktopRecordingResult> {
    if (this.isPreparing) {
      this.isPreparing = false
      this.cancelCountdownWait()
      this.restoreMainWindow()
      this.cleanupAfterFinish()
      this.sendToRenderer('recorder:countdown', {
        seconds: 0,
        recording: false,
        cancelled: true
      })
      return { success: true, data: { actions: [], cancelled: true } }
    }

    if (!this.isRecording) {
      return { success: false, error: '没有正在进行的录制' }
    }

    // 先刷新所有缓冲动作，保证顺序完整
    this.clearPressedButton()
    this.flushPendingClick()
    this.flushPendingWheel()
    this.flushText()

    if (this.isPaused) {
      const lastPaused = this.pausedIntervals[this.pausedIntervals.length - 1]
      if (lastPaused && lastPaused.end === 0) {
        lastPaused.end = Date.now()
      }
    }

    this.isRecording = false
    this.isPaused = false
    this.currentCountdown = 0

    this.detachHook()
    try {
      const uiohook = getUiohookModule()
      this.stopHookSafely(uiohook)
    } catch (error) {
      console.warn('停止全局键鼠监听失败:', error)
    }

    // 时间戳换算为「相对录制开始、且不含暂停时段」的有效时间，
    // 便于生成流程时用相邻动作差值还原用户操作节奏，同时不会把暂停时长录进去
    const actions = this.actions.map(action => ({
      ...action,
      timestamp: this.toActiveTimestamp(action.timestamp)
    }))
    this.suppressCapture = false

    // 先通知完成（界面据此进入完成态），再广播 idle 状态
    this.sendToRenderer('recorder:recording-completed', actions)
    this.cleanupAfterFinish()
    this.restoreMainWindow()

    return { success: true, data: { actions } }
  }

  /**
   * 应用退出时清理资源
   */
  public dispose(): void {
    this.isPreparing = false
    this.isRecording = false
    this.isPaused = false
    this.suppressCapture = true
    this.unregisterOwnHotkeys()
    this.cancelCountdownWait()
    this.cleanupAfterFinish()
    this.clearTextTimer()
    this.clearPressedButton()
    if (this.pendingClick?.timer) clearTimeout(this.pendingClick.timer)
    if (this.pendingWheel?.timer) clearTimeout(this.pendingWheel.timer)
    this.pendingClick = null
    this.pendingWheel = null
    this.detachHook()

    try {
      const uiohook = getUiohookModule()
      this.stopHookSafely(uiohook)
    } catch {
      // 忽略模块未加载等情况
    }
  }

  // ==================== 状态与资源 ====================

  private resetState(): void {
    this.actions = []
    this.isPaused = false
    this.recordingStartTime = 0
    this.pausedAt = 0
    this.pausedTotalMs = 0
    this.pausedIntervals = []
    this.textBuffer = ''
    this.textStartTime = 0
    this.textEndTime = 0
    this.capsLockOn = false
    this.suppressCapture = false
    this.clearTextTimer()
    this.clearPressedButton()
    if (this.pendingClick?.timer) clearTimeout(this.pendingClick.timer)
    if (this.pendingWheel?.timer) clearTimeout(this.pendingWheel.timer)
    this.pendingClick = null
    this.pendingWheel = null
  }

  private minimizeMainWindow(): void {
    const win = this.mainWindow
    if (win && !win.isDestroyed()) {
      win.minimize()
    }
  }

  private restoreMainWindow(): void {
    const win = this.mainWindow
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) {
        win.restore()
      }
      win.show()
      win.focus()
    }
  }

  /**
   * 自身窗口过滤：物理坐标落在本程序任一可见窗口内时，视为操作了 RPA 程序自身，不记录。
   * 对应影刀 WindowFromPoint + GetWindowThreadProcessId 的自身进程判定，
   * 这里用 Electron 窗口 bounds 加 DPI 换算实现，无需额外原生依赖。
   */
  private isOwnWindowPoint(physicalX: number, physicalY: number): boolean {
    try {
      for (const win of BrowserWindow.getAllWindows()) {
        if (win.isDestroyed() || !win.isVisible() || win.isMinimized()) continue
        const bounds = win.getBounds()
        if (!bounds.width || !bounds.height) continue
        const topLeft = screen.dipToScreenPoint({ x: bounds.x, y: bounds.y })
        const bottomRight = screen.dipToScreenPoint({
          x: bounds.x + bounds.width,
          y: bounds.y + bounds.height
        })
        if (
          physicalX >= Math.min(topLeft.x, bottomRight.x) &&
          physicalX <= Math.max(topLeft.x, bottomRight.x) &&
          physicalY >= Math.min(topLeft.y, bottomRight.y) &&
          physicalY <= Math.max(topLeft.y, bottomRight.y)
        ) {
          return true
        }
      }
    } catch (error) {
      console.warn('自身窗口过滤失败:', error)
    }
    return false
  }

  /** 键盘事件是否发生在本程序窗口（焦点在本程序） */
  private isOwnWindowFocused(): boolean {
    try {
      return Boolean(BrowserWindow.getFocusedWindow())
    } catch {
      return false
    }
  }

  // ==================== 桌面悬浮状态条与光标标记 ====================

  private getElapsedMs(): number {
    if (!this.recordingStartTime) return 0
    const end = this.isPaused ? this.pausedAt : Date.now()
    return Math.max(0, end - this.recordingStartTime - this.pausedTotalMs)
  }

  private startStatusTimer(): void {
    this.clearStatusTimer()
    this.statusTimer = setInterval(() => this.emitStatus(), 400)
  }

  private clearStatusTimer(): void {
    if (this.statusTimer) {
      clearInterval(this.statusTimer)
      this.statusTimer = null
    }
  }

  private emitStatus(): void {
    const payload: RecorderStatusPayload = {
      phase: this.getPhase(),
      seconds: this.currentCountdown,
      actions: this.actions.length,
      elapsedMs: this.getElapsedMs(),
      stopHotkey: this.stopHotkeyLabel,
      pauseHotkey: this.pauseHotkeyLabel
    }
    this.sendToRenderer('recorder:status', payload)
    this.sendToOverlay('recorder:status', payload)
  }

  private sendToOverlay(channel: string, payload: any): void {
    for (const win of [this.barWindow, this.countdownWindow]) {
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) continue
      try {
        win.webContents.send(channel, payload)
      } catch (error) {
        console.warn(`发送悬浮窗事件 ${channel} 失败:`, error)
      }
    }
  }

  private createOverlayWindows(): void {
    if (!this.overlayEnabled) return
    if (
      this.barWindow &&
      !this.barWindow.isDestroyed() &&
      this.countdownWindow &&
      !this.countdownWindow.isDestroyed()
    ) {
      return
    }
    this.destroyOverlayWindows()

    const { preloadPath, filePath, devServerUrl } = this.overlayOptions
    const baseUrl =
      process.env.NODE_ENV === 'development'
        ? `${devServerUrl.replace(/\/+$/, '')}/recorder-overlay.html`
        : ''

    const loadOverlay = (win: BrowserWindow, view: 'bar' | 'countdown') => {
      const target = baseUrl ? `${baseUrl}?view=${view}` : filePath
      const promise = baseUrl
        ? win.loadURL(target)
        : win.loadFile(target, { query: { view } })
      void promise.catch(error => console.warn(`加载录制悬浮窗(${view})失败:`, error))
    }

    const primaryDisplay = screen.getPrimaryDisplay()
    const area = primaryDisplay.workArea
    const displayBounds = (primaryDisplay as any).bounds || area

    // 全屏倒计时遮罩：覆盖整个主屏，鼠标穿透，供用户看清倒计时并准备切换目标程序
    const countdown = new BrowserWindow({
      width: displayBounds.width,
      height: displayBounds.height,
      x: displayBounds.x,
      y: displayBounds.y,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      show: false,
      hasShadow: false,
      webPreferences: {
        preload: preloadPath,
        nodeIntegration: false,
        contextIsolation: true
      }
    })
    countdown.setAlwaysOnTop(true, 'screen-saver')
    countdown.setIgnoreMouseEvents(true)
    countdown.on('closed', () => {
      if (this.countdownWindow === countdown) this.countdownWindow = null
    })
    this.countdownWindow = countdown
    loadOverlay(countdown, 'countdown')

    const barWidth = 344
    const barHeight = 60
    const bar = new BrowserWindow({
      width: barWidth,
      height: barHeight,
      x: area.x + area.width - barWidth - 20,
      y: area.y + 16,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      focusable: false,
      show: false,
      hasShadow: false,
      webPreferences: {
        preload: preloadPath,
        nodeIntegration: false,
        contextIsolation: true
      }
    })
    bar.setAlwaysOnTop(true, 'screen-saver')
    bar.setIgnoreMouseEvents(false)
    bar.on('closed', () => {
      if (this.barWindow === bar) this.barWindow = null
    })
    this.barWindow = bar
    loadOverlay(bar, 'bar')
  }

  private showBarWindow(): void {
    if (!this.overlayEnabled) return
    this.createOverlayWindows()
    if (this.barWindow && !this.barWindow.isDestroyed() && !this.barWindow.isVisible()) {
      this.barWindow.showInactive()
    }
  }

  private showCountdownWindow(): void {
    if (!this.overlayEnabled) return
    this.createOverlayWindows()
    const win = this.countdownWindow
    if (!win || win.isDestroyed()) return
    try {
      const display = screen.getPrimaryDisplay()
      const bounds = (display as any).bounds || display.workArea
      win.setBounds({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height
      })
    } catch (error) {
      console.warn('同步倒计时全屏窗口尺寸失败:', error)
    }
    if (!win.isVisible()) win.showInactive()
  }

  private hideCountdownWindow(): void {
    const win = this.countdownWindow
    if (!win || win.isDestroyed() || !win.isVisible()) return
    win.hide()
  }

  private destroyOverlayWindows(): void {
    for (const key of ['barWindow', 'countdownWindow'] as const) {
      const win = this[key]
      this[key] = null
      if (win && !win.isDestroyed()) {
        try {
          win.close()
        } catch (error) {
          console.warn(`关闭录制悬浮窗(${key})失败:`, error)
        }
      }
    }
  }

  private cleanupAfterFinish(): void {
    this.clearStatusTimer()
    this.currentCountdown = 0
    restoreSystemCursor()
    this.destroyOverlayWindows()
    this.emitStatus()
  }

  /** 记录按下期间的移动距离，用于区分点击与拖拽 */
  private handleMouseMove(event: UiohookMouseEvent): void {
    if (!this.isRecording || this.isPaused) return
    const x = Math.round(Number(event.x))
    const y = Math.round(Number(event.y))
    if (!Number.isFinite(x) || !Number.isFinite(y)) return

    if (this.pressedButton && !this.pressedButton.dragging) {
      const dx = x - this.pressedButton.x
      const dy = y - this.pressedButton.y
      if (dx * dx + dy * dy > DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) {
        this.pressedButton.dragging = true
      }
    }
  }

  private sendToRenderer(channel: string, payload: any): void {
    const win = this.mainWindow
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
    try {
      win.webContents.send(channel, payload)
    } catch (error) {
      console.warn(`发送事件 ${channel} 失败:`, error)
    }
  }

  private waitCountdown(ms: number): Promise<void> {
    return new Promise(resolve => {
      this.countdownResolve = resolve
      this.countdownTimer = setTimeout(() => {
        this.countdownTimer = null
        this.countdownResolve = null
        resolve()
      }, ms)
    })
  }

  private cancelCountdownWait(): void {
    if (this.countdownTimer) {
      clearTimeout(this.countdownTimer)
      this.countdownTimer = null
    }
    if (this.countdownResolve) {
      const resolve = this.countdownResolve
      this.countdownResolve = null
      resolve()
    }
  }

  private attachHook(): void {
    if (this.hookAttached) return
    const uiohook = getUiohookModule()
    uiohook.uIOhook.on('keydown', this.boundKeyDown)
    // 用 mousedown/mouseup 成对捕获点击，而不是依赖合成的 click 事件：
    // 系统界面切换（如开始菜单开合）时 uiohook 偶发丢失 mouseup/click，导致漏录点击
    uiohook.uIOhook.on('mousedown', this.boundMouseDown)
    uiohook.uIOhook.on('mouseup', this.boundMouseUp)
    uiohook.uIOhook.on('wheel', this.boundWheel)
    uiohook.uIOhook.on('mousemove', this.boundMouseMove)
    this.hookAttached = true
  }

  private detachHook(): void {
    if (!this.hookAttached) return
    try {
      const uiohook = getUiohookModule()
      uiohook.uIOhook.removeListener('keydown', this.boundKeyDown)
      uiohook.uIOhook.removeListener('mousedown', this.boundMouseDown)
      uiohook.uIOhook.removeListener('mouseup', this.boundMouseUp)
      uiohook.uIOhook.removeListener('wheel', this.boundWheel)
      uiohook.uIOhook.removeListener('mousemove', this.boundMouseMove)
    } catch {
      // 忽略模块未加载等情况
    }
    this.hookAttached = false
  }

  private stopHookSafely(uiohook: UiohookModule): void {
    if (!this.hookRunning) return
    this.hookRunning = false
    try {
      uiohook.uIOhook.stop()
    } catch (error) {
      console.warn('停止 uiohook 失败:', error)
    }
  }

  // ==================== 动作写入 ====================

  private generateId(): string {
    try {
      return randomUUID()
    } catch {
      return `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
    }
  }

  private createAction(
    type: DesktopRecordActionType,
    data: Record<string, any>,
    timestamp: number = Date.now()
  ): DesktopRecordAction {
    return {
      id: this.generateId(),
      type,
      timestamp,
      data
    }
  }

  private pushAction(action: DesktopRecordAction): void {
    this.actions.push(action)
    this.sendToRenderer('recorder:action-captured', action)
    this.emitStatus()
  }

  /**
   * uiohook 的 WH_MOUSE_LL 上报与 nut-js 的 SetCursorPos 使用同一套屏幕物理像素坐标
   * （Electron screen.bounds 才是按 DPI 缩放后的 DIP 逻辑坐标），因此直接保存，不做缩放换算。
   */
  private toScreenPoint(physicalX: number, physicalY: number): Record<string, any> {
    return {
      x: Math.round(physicalX),
      y: Math.round(physicalY),
      coordinateSpace: 'physical'
    }
  }

  // ==================== 鼠标与滚轮 ====================

  private normalizeMouseButton(event: UiohookMouseEvent): MouseButtonName | null {
    const buttonValue = Number((event as any).button)
    if (buttonValue === 1) return 'left'
    if (buttonValue === 2) return 'right'
    if (buttonValue === 3) return 'middle'
    return null
  }

  private clearPressedButton(): void {
    if (this.pressedButton?.timer) {
      clearTimeout(this.pressedButton.timer)
    }
    this.pressedButton = null
  }

  private handleMouseDown(event: UiohookMouseEvent): void {
    if (!this.isRecording || this.isPaused || this.suppressCapture) return

    const button = this.normalizeMouseButton(event)
    if (!button) return

    const x = Math.round(Number(event.x))
    const y = Math.round(Number(event.y))
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (this.isOwnWindowPoint(x, y)) return

    // 上一次按下未收到抬起事件（系统偶发丢失 mouseup），先把上一次按下补记为点击
    if (this.pressedButton) {
      this.finalizePressedClick()
    }

    const pressed: PressedClick = {
      x,
      y,
      button,
      timestamp: Date.now(),
      dragging: false,
      timer: null
    }
    pressed.timer = setTimeout(() => {
      if (this.pressedButton === pressed) {
        this.finalizePressedClick()
      }
    }, CLICK_PRESS_FALLBACK_MS)
    this.pressedButton = pressed
  }

  private handleMouseUp(event: UiohookMouseEvent): void {
    if (!this.isRecording || this.isPaused || this.suppressCapture) return

    const button = this.normalizeMouseButton(event)
    if (!button) return

    const pressed = this.pressedButton
    if (!pressed || pressed.button !== button) return
    this.clearPressedButton()

    const rawX = Number(event.x)
    const rawY = Number(event.y)
    const x = Number.isFinite(rawX) ? Math.round(rawX) : pressed.x
    const y = Number.isFinite(rawY) ? Math.round(rawY) : pressed.y
    if (this.isOwnWindowPoint(x, y)) return

    const eventClicks = Math.max(1, Number((event as any).clicks) || 1)
    this.recordClick(x, y, button, eventClicks)
  }

  /** 抬起事件丢失时的兜底：未发生拖拽则按点击记录 */
  private finalizePressedClick(): void {
    const pressed = this.pressedButton
    if (!pressed) return
    const dragging = pressed.dragging
    const timestamp = pressed.timestamp
    this.clearPressedButton()
    if (dragging) return
    this.recordClick(pressed.x, pressed.y, pressed.button, 1, timestamp)
  }

  private recordClick(
    x: number,
    y: number,
    button: MouseButtonName,
    eventClicks = 1,
    timestamp?: number
  ): void {
    this.flushPendingWheel()
    this.flushText()

    const now = Date.now()

    if (
      this.pendingClick &&
      this.pendingClick.button === button &&
      Math.abs(this.pendingClick.x - x) <= 4 &&
      Math.abs(this.pendingClick.y - y) <= 4 &&
      now - this.pendingClick.lastTime <= 450
    ) {
      this.pendingClick.count = Math.max(this.pendingClick.count + 1, eventClicks)
      this.pendingClick.lastTime = now
      if (this.pendingClick.timer) clearTimeout(this.pendingClick.timer)
      this.pendingClick.timer = setTimeout(() => this.flushPendingClick(), CLICK_AGGREGATE_MS)
      return
    }

    this.flushPendingClick()
    this.pendingClick = {
      x,
      y,
      button,
      count: eventClicks,
      timestamp: timestamp ?? now,
      lastTime: now,
      timer: setTimeout(() => this.flushPendingClick(), CLICK_AGGREGATE_MS)
    }
  }

  private flushPendingClick(): void {
    const pending = this.pendingClick
    if (!pending) return
    this.pendingClick = null
    if (pending.timer) clearTimeout(pending.timer)
    const action = this.createAction(
      'desktop-click',
      {
        ...this.toScreenPoint(pending.x, pending.y),
        button: pending.button,
        clickCount: pending.count
      },
      pending.timestamp
    )
    this.pushAction(action)
  }

  private handleWheel(event: UiohookWheelEvent): void {
    if (!this.isRecording || this.isPaused || this.suppressCapture) return

    const rotation = Number(event.rotation)
    if (!Number.isFinite(rotation) || rotation === 0) return

    const x = Math.round(Number(event.x))
    const y = Math.round(Number(event.y))
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (this.isOwnWindowPoint(x, y)) return

    this.flushPendingClick()
    this.flushText()

    const orientation: WheelOrientation = Number(event.direction) === 4 ? 'horizontal' : 'vertical'
    const now = Date.now()

    if (
      this.pendingWheel &&
      this.pendingWheel.orientation === orientation &&
      Math.abs(this.pendingWheel.x - x) <= 20 &&
      Math.abs(this.pendingWheel.y - y) <= 20 &&
      now - this.pendingWheel.lastTime <= 300
    ) {
      this.pendingWheel.delta += rotation
      this.pendingWheel.lastTime = now
      if (this.pendingWheel.timer) clearTimeout(this.pendingWheel.timer)
      this.pendingWheel.timer = setTimeout(() => this.flushPendingWheel(), WHEEL_AGGREGATE_MS)
      return
    }

    this.flushPendingWheel()
    this.pendingWheel = {
      x,
      y,
      orientation,
      delta: rotation,
      timestamp: now,
      lastTime: now,
      timer: setTimeout(() => this.flushPendingWheel(), WHEEL_AGGREGATE_MS)
    }
  }

  private flushPendingWheel(): void {
    const pending = this.pendingWheel
    if (!pending) return
    this.pendingWheel = null
    if (pending.timer) clearTimeout(pending.timer)
    if (pending.delta === 0) return
    this.pushAction(
      this.createAction(
        'desktop-scroll',
        {
          ...this.toScreenPoint(pending.x, pending.y),
          orientation: pending.orientation,
          delta: pending.delta
        },
        pending.timestamp
      )
    )
  }

  // ==================== 键盘 ====================

  private handleKeyDown(event: UiohookKeyboardEvent): void {
    if (!this.isRecording || this.suppressCapture) return

    const name = this.getKeyName(event.keycode)
    if (!name) return

    // 记录大小写锁定状态，用于还原输入文本的大小写
    if (name === 'CapsLock') {
      this.capsLockOn = !this.capsLockOn
      return
    }

    // 命中开始/停止、暂停/继续热键时不记录为动作；全局热键已接管，仅注册失败时回退到钩子处理
    if (matchesStopHotkey(event, this.parsedStopHotkey)) {
      if (!this.hotkeyToggleRegistered) {
        this.requestHotkeyStop()
      }
      return
    }
    if (matchesStopHotkey(event, this.parsedPauseHotkey)) {
      if (!this.pauseHotkeyRegistered) {
        this.requestHotkeyPause()
      }
      return
    }

    if (this.isPaused) return

    // 单独的修饰键不记录
    if (MODIFIER_KEY_NAMES.has(name)) return

    // 按键发生在本程序窗口时不记录（如恢复主窗口点界面按钮）
    if (this.isOwnWindowFocused()) return

    this.flushPendingClick()
    this.flushPendingWheel()

    const hasShortcutModifier = Boolean(event.ctrlKey || event.altKey || event.metaKey)

    if (!hasShortcutModifier) {
      const printable = this.getPrintableChar(name, Boolean(event.shiftKey))
      if (printable !== null) {
        this.appendText(printable)
        return
      }
    }

    // 非可打印字符按键（回车、方向键、快捷键等）先刷新文本缓冲
    this.flushText()

    const modifiers = this.collectModifiers(event)
    const key = this.toCanonicalKeyName(name)

    this.pushAction(
      this.createAction('desktop-key', {
        key,
        modifiers
      })
    )
  }

  private requestHotkeyStop(): void {
    if (this.suppressCapture) return
    this.suppressCapture = true
    // 在事件回调外停止监听，避免在 uiohook 回调中重入 stop
    setTimeout(() => {
      void this.stopRecording()
    }, 0)
  }

  private requestHotkeyPause(): void {
    // 在事件回调外切换暂停，避免在 uiohook 回调中重入
    setTimeout(() => {
      void this.togglePause()
    }, 0)
  }

  private getKeyName(keycode: number): string | undefined {
    if (!this.keyNameByCode) {
      const map = new Map<number, string>()
      try {
        const uiohook = getUiohookModule()
        for (const [name, value] of Object.entries(uiohook.UiohookKey)) {
          if (typeof value === 'number' && !map.has(value)) {
            map.set(value, name)
          }
        }
      } catch (error) {
        console.warn('读取按键映射失败:', error)
      }
      this.keyNameByCode = map
    }
    return this.keyNameByCode.get(keycode)
  }

  private getPrintableChar(name: string, shiftKey: boolean): string | null {
    if (/^[A-Z]$/.test(name)) {
      const upper = shiftKey !== this.capsLockOn
      return upper ? name : name.toLowerCase()
    }

    if (/^[0-9]$/.test(name)) {
      return shiftKey ? SHIFTED_DIGITS[Number(name)] : name
    }

    if (/^Numpad[0-9]$/.test(name)) {
      return name.slice(6)
    }

    if (name === 'Space') return ' '

    if (PUNCTUATION_CHARS[name]) {
      return shiftKey ? PUNCTUATION_CHARS[name].shift : PUNCTUATION_CHARS[name].normal
    }

    if (NUMPAD_SYMBOL_CHARS[name]) {
      return NUMPAD_SYMBOL_CHARS[name]
    }

    return null
  }

  private collectModifiers(event: UiohookKeyboardEvent): string[] {
    const modifiers: string[] = []
    if (event.ctrlKey) modifiers.push('Control')
    if (event.altKey) modifiers.push('Alt')
    if (event.shiftKey) modifiers.push('Shift')
    if (event.metaKey) modifiers.push('Meta')
    return modifiers
  }

  private toCanonicalKeyName(name: string): string {
    if (/^[A-Z]$/.test(name)) return name
    if (/^[0-9]$/.test(name)) return name
    if (/^Numpad[0-9]$/.test(name)) return name.slice(6)
    if (name === 'NumpadEnter') return 'Enter'
    if (name === 'NumpadMultiply') return 'Multiply'
    if (name === 'NumpadAdd') return 'Add'
    if (name === 'NumpadSubtract') return 'Subtract'
    if (name === 'NumpadDecimal') return 'Decimal'
    if (name === 'NumpadDivide') return 'Divide'
    return name
  }

  // ==================== 文本缓冲 ====================

  private appendText(char: string): void {
    const now = Date.now()
    if (!this.textBuffer) {
      this.textStartTime = now
    }
    this.textEndTime = now
    this.textBuffer += char
    this.clearTextTimer()
    this.textFlushTimer = setTimeout(() => {
      this.textFlushTimer = null
      if (this.isRecording && !this.isPaused && !this.suppressCapture) {
        this.flushText()
      }
    }, TEXT_IDLE_FLUSH_MS)
  }

  private clearTextTimer(): void {
    if (this.textFlushTimer) {
      clearTimeout(this.textFlushTimer)
      this.textFlushTimer = null
    }
  }

  private flushText(): void {
    this.clearTextTimer()
    if (!this.textBuffer) return
    const text = this.textBuffer
    const timestamp = this.textEndTime || this.textStartTime || Date.now()
    this.textBuffer = ''
    this.textStartTime = 0
    this.textEndTime = 0
    this.pushAction(this.createAction('desktop-type', { text }, timestamp))
  }

  /**
   * 将绝对时间戳换算为相对录制开始的有效时间（剔除暂停区间），
   * 用于按录制时的操作间隔生成回放延迟。
   */
  private toActiveTimestamp(timestamp: number): number {
    let pausedBefore = 0
    for (const interval of this.pausedIntervals) {
      if (timestamp <= interval.start) break
      const end = interval.end > 0 ? Math.min(interval.end, timestamp) : timestamp
      pausedBefore += Math.max(0, end - interval.start)
    }
    return Math.max(0, timestamp - this.recordingStartTime - pausedBefore)
  }
}
