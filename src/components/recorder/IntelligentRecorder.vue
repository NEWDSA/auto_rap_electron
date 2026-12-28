<template>
  <div class="intelligent-recorder">
    <el-dialog
      v-model="dialogVisible"
      title="智能录制"
      width="600px"
      :close-on-click-modal="false"
      @close="handleCancel"
    >
      <div class="recorder-content">
        <!-- 录制前设置 -->
        <div v-if="!isRecording && !recordingCompleted && !isPreparing">
          <el-form label-position="top">
            <el-form-item label="录制模式">
              <el-radio-group v-model="mode" @change="handleModeChange">
                <el-radio-button label="browser">网页录制</el-radio-button>
                <el-radio-button label="desktop">桌面应用录制</el-radio-button>
              </el-radio-group>
            </el-form-item>

            <template v-if="mode === 'browser'">
              <el-form-item label="目标URL">
                <el-input
                  v-model="targetUrl"
                  placeholder="请输入要录制的网页URL"
                  @keyup.enter="startRecording"
                />
              </el-form-item>

              <el-form-item label="录制选项">
                <el-checkbox v-model="options.includeScrollEvents">包含滚动事件</el-checkbox>
                <el-checkbox v-model="options.screenshotOnAction">每个动作截图</el-checkbox>
              </el-form-item>

              <el-form-item label="选择器优先级">
                <el-radio-group v-model="options.elementSelectorPreference">
                  <el-radio label="css">CSS选择器</el-radio>
                  <el-radio label="xpath">XPath</el-radio>
                  <el-radio label="mixed">混合模式</el-radio>
                </el-radio-group>
              </el-form-item>
            </template>

            <template v-else>
              <el-form-item label="开始倒计时（秒）">
                <el-input-number v-model="desktopCountdown" :min="0" :max="10" />
              </el-form-item>
              <el-form-item label="开始 / 停止热键">
                <div class="flex items-center gap-2 w-full">
                  <el-button
                    :type="capturingHotkey ? 'warning' : 'default'"
                    @click="toggleHotkeyCapture('stop')"
                  >
                    {{ capturingHotkey === 'stop' ? '请按下组合键…（Esc 取消）' : stopHotkey }}
                  </el-button>
                  <el-button link type="primary" @click="resetDefaultHotkey('stop')">
                    恢复默认
                  </el-button>
                </div>
                <div
                  v-if="hotkeyStatus"
                  :class="
                    hotkeyStatus.available
                      ? 'text-xs text-green-600 mt-1'
                      : 'text-xs text-red-500 mt-1'
                  "
                >
                  {{ hotkeyStatus.message }}
                </div>
              </el-form-item>
              <el-form-item label="暂停 / 继续热键">
                <div class="flex items-center gap-2 w-full">
                  <el-button
                    :type="capturingHotkey === 'pause' ? 'warning' : 'default'"
                    @click="toggleHotkeyCapture('pause')"
                  >
                    {{ capturingHotkey === 'pause' ? '请按下组合键…（Esc 取消）' : pauseHotkey }}
                  </el-button>
                  <el-button link type="primary" @click="resetDefaultHotkey('pause')">
                    恢复默认
                  </el-button>
                </div>
                <div
                  v-if="pauseHotkeyStatus"
                  :class="
                    pauseHotkeyStatus.available
                      ? 'text-xs text-green-600 mt-1'
                      : 'text-xs text-red-500 mt-1'
                  "
                >
                  {{ pauseHotkeyStatus.message }}
                </div>
              </el-form-item>
              <el-alert
                type="info"
                :closable="false"
                show-icon
                title="桌面应用录制"
                :description="`点击「开始录制」或按 ${stopHotkey} 都会进入全屏倒计时，倒计时结束后才开始捕获。倒计时期间请先切换到目标程序；录制时桌面右上角会显示可拖动的悬浮状态条，系统鼠标指针会直接替换为大号红色十字光标，可通过状态条或 ${pauseHotkey} 暂停/继续，再按 ${stopHotkey}（或点「结束」）停止；控制按钮与热键本身不会被录入流程。`"
              />
            </template>
          </el-form>

          <div class="text-sm text-gray-500 mb-4 mt-4">
            <template v-if="mode === 'browser'">
              <p>录制将在新窗口中打开目标网页，自动捕获您的操作。</p>
              <p>完成后点击"结束录制"按钮，系统将智能生成流程。</p>
            </template>
            <template v-else>
              <p>请提前打开需要操作的目标程序，开始录制后请直接在其界面上操作。</p>
              <p>录制完成后系统会将操作转换为可在电脑上自动回放的流程。</p>
            </template>
          </div>
        </div>

        <!-- 倒计时准备状态 -->
        <div v-if="isPreparing" class="text-center py-8">
          <div class="text-lg font-medium mb-2">
            {{ countdown > 0 ? `${countdown} 秒后开始录制...` : '正在启动全局监听...' }}
          </div>
          <div class="text-sm text-gray-500">
            主窗口已最小化，请切换到你要操作的程序，准备好后开始操作
          </div>
        </div>

        <!-- 录制中状态 -->
        <div v-if="isRecording && !recordingCompleted" class="recording-status">
          <div class="flex items-center justify-center my-4">
            <div class="recording-indicator" :class="{ paused: isPaused }"></div>
            <span class="ml-2 text-lg font-medium">{{ isPaused ? '录制已暂停' : '正在录制中...' }}</span>
          </div>

          <div class="text-center text-sm text-gray-500 mb-4">
            <template v-if="mode === 'desktop'">
              <p>
                {{
                  isPaused
                    ? '暂停期间的操作不会被记录，点击「继续录制」或按 ' + pauseHotkey + ' 恢复'
                    : '正在全局录制桌面操作，桌面右上角悬浮条可拖动，并可暂停或结束录制'
                }}
              </p>
              <p>
                按 <strong>{{ pauseHotkey }}</strong> 暂停/继续，按
                <strong>{{ stopHotkey }}</strong> 停止并保存操作
              </p>
            </template>
            <template v-else>
              <p>请在打开的窗口中执行您需要自动化的操作</p>
              <p>系统正在智能捕获您的每一步操作</p>
            </template>
          </div>

          <div v-if="capturedActions.length > 0" class="mt-4">
            <div class="text-sm font-medium mb-2">已捕获 {{ capturedActions.length }} 个操作：</div>
            <el-scrollbar height="200px">
              <div
                v-for="(action, index) in capturedActions"
                :key="action.id"
                class="action-item p-2 border-b last:border-0"
              >
                <div class="flex items-center">
                  <span
                    class="mr-2 text-xs bg-gray-200 rounded-full w-5 h-5 flex items-center justify-center"
                    >{{ index + 1 }}</span
                  >
                  <div>
                    <div class="font-medium">{{ formatActionType(action.type) }}</div>
                    <div class="text-xs text-gray-500">
                      {{ formatActionDetails(action) }}
                    </div>
                  </div>
                </div>
              </div>
            </el-scrollbar>
          </div>
        </div>

        <!-- 录制完成状态 -->
        <div v-if="recordingCompleted" class="completed-status">
          <div class="text-center mb-4">
            <div class="success-icon mx-auto"></div>
            <div class="text-lg font-medium">录制完成！</div>
            <div class="text-sm text-gray-500">成功捕获 {{ capturedActions.length }} 个操作</div>
          </div>

          <el-divider>录制结果</el-divider>

          <div v-if="capturedActions.length > 0" class="mt-4">
            <el-scrollbar height="200px">
              <div
                v-for="(action, index) in capturedActions"
                :key="action.id"
                class="action-item p-2 border-b last:border-0"
              >
                <div class="flex items-center">
                  <span
                    class="mr-2 text-xs bg-gray-200 rounded-full w-5 h-5 flex items-center justify-center"
                    >{{ index + 1 }}</span
                  >
                  <div>
                    <div class="font-medium">{{ formatActionType(action.type) }}</div>
                    <div class="text-xs text-gray-500">
                      {{ formatActionDetails(action) }}
                    </div>
                  </div>
                </div>
              </div>
            </el-scrollbar>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="dialog-footer">
          <!-- 录制前的按钮 -->
          <div v-if="!isRecording && !recordingCompleted && !isPreparing">
            <el-button @click="handleCancel">取消</el-button>
            <el-button
              type="primary"
              :disabled="mode === 'browser' && !targetUrl"
              @click="startRecording"
            >
              开始录制
            </el-button>
          </div>

          <!-- 倒计时准备中 -->
          <div v-if="isPreparing">
            <el-button type="danger" @click="cancelPreparing"> 取消录制 </el-button>
          </div>

          <!-- 录制中的按钮 -->
          <div v-if="isRecording && !recordingCompleted">
            <el-button v-if="mode === 'desktop'" @click="togglePauseRecording">
              {{ isPaused ? '继续录制' : '暂停录制' }}
            </el-button>
            <el-button type="danger" @click="stopRecording"> 结束录制 </el-button>
          </div>

          <!-- 录制完成的按钮 -->
          <div v-if="recordingCompleted">
            <el-button @click="handleCancel">取消</el-button>
            <el-button type="success" @click="generateFlow"> 生成流程 </el-button>
          </div>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
  import { ref, reactive, watch, onMounted, onUnmounted } from 'vue'
  import { ElMessage } from 'element-plus'
  import {
    IntelligentRecorder,
    RecordActionType,
    RecordAction,
    RecordingMode,
  } from '@/core/recorder/IntelligentRecorder'

  // 组件属性
  const props = defineProps<{
    visible: boolean
  }>()

  // 事件
  const emit = defineEmits<{
    (e: 'update:visible', visible: boolean): void
    (e: 'generate-flow', nodes: any[]): void
  }>()

  // 响应式状态
  const dialogVisible = ref(props.visible)
  const targetUrl = ref('')
  const mode = ref<RecordingMode>('browser')
  const desktopCountdown = ref(3)
  const DEFAULT_STOP_HOTKEY = 'Ctrl+Alt+F9'
  const DEFAULT_PAUSE_HOTKEY = 'Ctrl+Alt+P'
  const stopHotkey = ref(DEFAULT_STOP_HOTKEY)
  const pauseHotkey = ref(DEFAULT_PAUSE_HOTKEY)
  const capturingHotkey = ref<'stop' | 'pause' | null>(null)
  const hotkeyStatus = ref<{ available: boolean; message: string } | null>(null)
  const pauseHotkeyStatus = ref<{ available: boolean; message: string } | null>(null)
  const isPreparing = ref(false)
  const countdown = ref(0)
  const isRecording = ref(false)
  const isPaused = ref(false)
  const recordingCompleted = ref(false)
  const capturedActions = ref<RecordAction[]>([])
  const options = reactive({
    includeScrollEvents: false,
    includeHoverEvents: false,
    elementSelectorPreference: 'mixed' as 'css' | 'xpath' | 'mixed',
    minTimeBetweenEvents: 50,
    recordMouseMove: false,
    screenshotOnAction: false,
  })

  // 监听对话框可见性
  watch(
    () => props.visible,
    newVal => {
      dialogVisible.value = newVal
    }
  )

  // 监听对话框关闭
  watch(
    () => dialogVisible.value,
    newVal => {
      if (!newVal) capturingHotkey.value = null
      emit('update:visible', newVal)
    }
  )

  // 录制事件监听（组件挂载时注册一次，避免重复监听）
  let offActionCaptured: (() => void) | null = null
  let offRecordingCompleted: (() => void) | null = null
  let offCountdown: (() => void) | null = null
  let offStatus: (() => void) | null = null

  // 从主进程读取当前停止录制热键
  const loadStopHotkey = async () => {
    if (!window.electronAPI) return
    try {
      const res = await window.electronAPI.invoke('recorder:hotkey-get')
      if (res?.success && res.data?.hotkey) {
        stopHotkey.value = res.data.hotkey
      }
      if (res?.success && res.data?.pauseHotkey) {
        pauseHotkey.value = res.data.pauseHotkey
      }
    } catch (error) {
      console.error('读取停止录制热键失败:', error)
    }
  }

  const keyNameFromEvent = (event: KeyboardEvent): string => {
    const code = event.code || ''
    const key = event.key || ''
    if (/^Key[A-Z]$/.test(code)) return code.slice(3)
    if (/^Digit[0-9]$/.test(code)) return code.slice(5)
    if (/^Numpad[0-9]$/.test(code)) return `Numpad${code.slice(6)}`
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return key
    const namedKeys: Record<string, string> = {
      ' ': 'Space',
      Escape: 'Escape',
      Enter: 'Enter',
      Tab: 'Tab',
      Backspace: 'Backspace',
      Delete: 'Delete',
      Insert: 'Insert',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      CapsLock: 'CapsLock',
      NumLock: 'NumLock',
      ScrollLock: 'ScrollLock',
      PrintScreen: 'PrintScreen',
    }
    return namedKeys[key] || ''
  }

  const composeHotkeyFromEvent = (event: KeyboardEvent): string => {
    const mainKey = keyNameFromEvent(event)
    if (!mainKey) return ''
    const mods: string[] = []
    if (event.getModifierState('Control')) mods.push('Ctrl')
    if (event.getModifierState('Alt')) mods.push('Alt')
    if (event.getModifierState('Shift')) mods.push('Shift')
    if (event.getModifierState('Meta')) mods.push('Meta')
    return [...mods, mainKey].join('+')
  }

  const applyHotkey = async (candidate: string, kind: 'stop' | 'pause') => {
    const statusRef = kind === 'pause' ? pauseHotkeyStatus : hotkeyStatus
    const checkChannel = kind === 'pause' ? 'recorder:pause-hotkey-check' : 'recorder:hotkey-check'
    const setChannel = kind === 'pause' ? 'recorder:pause-hotkey-set' : 'recorder:hotkey-set'
    try {
      const check = await window.electronAPI.invoke(checkChannel, candidate)
      if (!check?.success || !check.data?.valid || !check.data?.available) {
        statusRef.value = {
          available: false,
          message: check?.data?.reason || check?.error || '热键不可用，请更换组合',
        }
        return false
      }
      const saved = await window.electronAPI.invoke(setChannel, candidate)
      if (!saved?.success) {
        statusRef.value = { available: false, message: saved?.error || '保存热键失败' }
        return false
      }
      const label = saved.data?.hotkey || check.data.hotkey
      if (kind === 'pause') pauseHotkey.value = label
      else stopHotkey.value = label
      capturingHotkey.value = null
      statusRef.value = { available: true, message: `已设置为 ${label}` }
      return true
    } catch (error) {
      statusRef.value = {
        available: false,
        message: `设置热键失败: ${error instanceof Error ? error.message : String(error)}`,
      }
      return false
    }
  }

  const handleHotkeyCapture = (event: KeyboardEvent) => {
    if (!capturingHotkey.value || !props.visible) return
    event.preventDefault()
    event.stopPropagation()
    const kind = capturingHotkey.value
    const statusRef = kind === 'pause' ? pauseHotkeyStatus : hotkeyStatus
    if (event.key === 'Escape' && !event.getModifierState('Control') && !event.getModifierState('Alt')) {
      capturingHotkey.value = null
      statusRef.value = null
      return
    }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return
    const candidate = composeHotkeyFromEvent(event)
    if (candidate) {
      void applyHotkey(candidate, kind)
    }
  }

  const toggleHotkeyCapture = (kind: 'stop' | 'pause') => {
    capturingHotkey.value = capturingHotkey.value === kind ? null : kind
    hotkeyStatus.value = null
    pauseHotkeyStatus.value = null
  }

  const resetDefaultHotkey = async (kind: 'stop' | 'pause') => {
    capturingHotkey.value = null
    await applyHotkey(kind === 'pause' ? DEFAULT_PAUSE_HOTKEY : DEFAULT_STOP_HOTKEY, kind)
  }

  // 倒计时设置实时同步到主进程，供快捷键启动复用
  watch(desktopCountdown, val => {
    if (!window.electronAPI) return
    void window.electronAPI
      .invoke('recorder:countdown-set', val)
      .catch((error: unknown) => console.error('同步录制倒计时失败:', error))
  })

  onMounted(() => {
    void loadStopHotkey()
    if (window.electronAPI) {
      void window.electronAPI
        .invoke('recorder:countdown-set', desktopCountdown.value)
        .catch((error: unknown) => console.error('同步录制倒计时失败:', error))
    }
    window.addEventListener('keydown', handleHotkeyCapture, true)
    if (!window.electronAPI) return
    offActionCaptured = window.electronAPI.on(
      'recorder:action-captured',
      (_event: unknown, action: RecordAction) => {
        console.log('捕获到操作:', action)
        if (!action) return
        // 桌面录制事件为 { type, timestamp, data }，无 target
        if (!action.id) {
          action = {
            ...action,
            id: `${action.type}_${action.timestamp}_${capturedActions.value.length}`,
          }
        }
        capturedActions.value.push(action)
      }
    )
    offRecordingCompleted = window.electronAPI.on(
      'recorder:recording-completed',
      (_event: unknown, actions: RecordAction[] | { actions?: RecordAction[] }) => {
        const list = Array.isArray(actions) ? actions : actions?.actions
        if (Array.isArray(list)) {
          capturedActions.value = list
        }
        if (isRecording.value || isPreparing.value) {
          isRecording.value = false
          isPreparing.value = false
          isPaused.value = false
          countdown.value = 0
          recordingCompleted.value = true
          ElMessage.success('录制已完成')
        }
      }
    )
    offCountdown = window.electronAPI.on(
      'recorder:countdown',
      (_event: unknown, payload: { seconds?: number; recording?: boolean; cancelled?: boolean }) => {
        if (!payload) return
        if (typeof payload.seconds === 'number') {
          countdown.value = payload.seconds
          // 快捷键启动时同步进入倒计时准备态
          if (payload.seconds > 0 && !payload.recording) {
            isPreparing.value = true
            isRecording.value = false
            recordingCompleted.value = false
          }
        }
        if (payload.recording) {
          countdown.value = 0
          isPreparing.value = false
          isRecording.value = true
          recordingCompleted.value = false
        }
        if (payload.cancelled) {
          countdown.value = 0
          isPreparing.value = false
          isRecording.value = false
          isPaused.value = false
        }
      }
    )
    offStatus = window.electronAPI.on(
      'recorder:status',
      (_event: unknown, payload: { phase?: string; stopHotkey?: string; pauseHotkey?: string }) => {
        if (!payload) return
        isPaused.value = payload.phase === 'paused'
        if (payload.stopHotkey) stopHotkey.value = payload.stopHotkey
        if (payload.pauseHotkey) pauseHotkey.value = payload.pauseHotkey
        if (payload.phase === 'idle') {
          isPreparing.value = false
          isRecording.value = false
          isPaused.value = false
          countdown.value = 0
        }
      }
    )
  })

  onUnmounted(() => {
    window.removeEventListener('keydown', handleHotkeyCapture, true)
    offActionCaptured?.()
    offRecordingCompleted?.()
    offCountdown?.()
    offStatus?.()
  })

  const handleModeChange = () => {
    capturedActions.value = []
    recordingCompleted.value = false
  }

  // 格式化动作类型
  const formatActionType = (type: string) => {
    const typeMap: Record<string, string> = {
      [RecordActionType.CLICK]: '点击元素',
      [RecordActionType.INPUT]: '输入文本',
      [RecordActionType.NAVIGATE]: '页面导航',
      [RecordActionType.SCROLL]: '滚动页面',
      [RecordActionType.KEYBOARD]: '键盘操作',
      [RecordActionType.EXTRACT]: '提取数据',
      [RecordActionType.DESKTOP_CLICK]: '桌面点击',
      [RecordActionType.DESKTOP_TYPE]: '桌面输入',
      [RecordActionType.DESKTOP_KEY]: '桌面按键',
      [RecordActionType.DESKTOP_SCROLL]: '桌面滚动',
    }

    return typeMap[type] || type
  }

  // 格式化动作详情
  const formatActionDetails = (action: RecordAction) => {
    switch (action.type) {
      case RecordActionType.CLICK:
        return `目标: ${action.target?.innerText || action.target?.selector || '未知元素'}`
      case RecordActionType.INPUT:
        return `输入: ${action.data?.text || ''}`
      case RecordActionType.NAVIGATE:
        return `URL: ${action.data?.url || ''}`
      case RecordActionType.SCROLL:
        return `滚动到: (${action.data?.x || 0}, ${action.data?.y || 0})`
      case RecordActionType.KEYBOARD:
        const modifiers = action.data?.modifiers || []
        const key = action.data?.key || ''
        return `按键: ${modifiers.length > 0 ? modifiers.join('+') + '+' : ''}${key}`
      case RecordActionType.DESKTOP_CLICK: {
        const button = action.data?.button || 'left'
        const buttonLabel = button === 'right' ? '右键' : button === 'middle' ? '中键' : '左键'
        const clickCount = action.data?.clickCount || 1
        return `${buttonLabel}${clickCount > 1 ? ` x${clickCount}` : ''} 坐标 (${action.data?.x ?? 0}, ${action.data?.y ?? 0})`
      }
      case RecordActionType.DESKTOP_TYPE:
        return `输入: ${action.data?.text || ''}`
      case RecordActionType.DESKTOP_KEY: {
        const mods = action.data?.modifiers || []
        return `按键: ${mods.length > 0 ? mods.join('+') + '+' : ''}${action.data?.key || ''}`
      }
      case RecordActionType.DESKTOP_SCROLL: {
        const delta = Number(action.data?.delta) || 0
        const direction = action.data?.orientation === 'horizontal'
          ? delta >= 0 ? '向右' : '向左'
          : delta > 0 ? '向下' : '向上'
        return `滚轮${direction} (${action.data?.x ?? 0}, ${action.data?.y ?? 0})`
      }
      default:
        return '未知动作'
    }
  }

  // 开始录制
  const startRecording = async () => {
    if (mode.value === 'desktop') {
      await startDesktopRecording()
      return
    }

    if (!targetUrl.value) {
      ElMessage.warning('请输入目标URL')
      return
    }

    try {
      isRecording.value = true
      capturedActions.value = []
      recordingCompleted.value = false

      // 验证URL格式
      let url = targetUrl.value
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        url = 'https://' + url
        targetUrl.value = url
      }

      console.log('开始录制URL:', url)

      // 测试electronAPI是否可用
      if (!window.electronAPI) {
        console.error('electronAPI 不可用！')
        throw new Error('electronAPI 不可用，请检查Electron配置')
      }

      // 测试IPC通道
      try {
        // 先尝试简单的IPC测试
        console.log('测试IPC通道前')
        const testResult = await window.electronAPI.invoke('test-ipc-channel', { message: 'test' })
        console.log('IPC测试结果:', testResult)
      } catch (testError) {
        console.error('IPC测试失败，详细错误:', testError)
        console.error('IPC测试错误类型:', typeof testError)
        console.error('IPC测试错误字符串:', String(testError))
        console.error(
          'IPC测试错误JSON:',
          JSON.stringify(testError, Object.getOwnPropertyNames(testError))
        )
        // 继续执行，不影响主流程
      }

      // 开始录制（动作通过已注册的 recorder:action-captured 事件收集）
      console.log('调用recorder:start前')
      const result = await window.electronAPI.invoke('recorder:start', url)
      console.log('调用recorder:start后, 结果:', result)

      if (result && result.success) {
        ElMessage.success('录制已开始')
      } else {
        throw new Error(result?.error || '启动录制失败')
      }
    } catch (error) {
      console.error('录制失败详情:', error)
      console.error('错误类型:', typeof error)
      console.error('错误字符串:', String(error))
      console.error('错误JSON:', JSON.stringify(error, Object.getOwnPropertyNames(error)))

      isRecording.value = false
      ElMessage.error(`启动录制失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 开始桌面应用录制
  const startDesktopRecording = async () => {
    try {
      if (!window.electronAPI) {
        throw new Error('electronAPI 不可用，请检查Electron配置')
      }

      // 不在启动前清空旧动作：启动被拒时保留已有列表，倒计时期间捕获的动作也不会被误删
      recordingCompleted.value = false
      isPaused.value = false
      countdown.value = desktopCountdown.value
      isPreparing.value = true

      const result = await window.electronAPI.invoke('recorder:start-desktop', {
        countdown: desktopCountdown.value,
      })

      if (result && result.success) {
        if (result.data?.cancelled) {
          isPreparing.value = false
          countdown.value = 0
          return
        }
        isPreparing.value = false
        isRecording.value = true
        countdown.value = 0
        ElMessage.success(`桌面录制已开始，按 ${stopHotkey.value} 可停止录制`)
      } else {
        isPreparing.value = false
        countdown.value = 0
        throw new Error(result?.error || '启动桌面录制失败')
      }
    } catch (error) {
      console.error('启动桌面录制失败:', error)
      isPreparing.value = false
      isRecording.value = false
      countdown.value = 0
      ElMessage.error(`启动桌面录制失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 倒计时阶段取消录制
  const cancelPreparing = async () => {
    try {
      await window.electronAPI.invoke('recorder:stop')
    } catch (error) {
      console.error('取消录制失败:', error)
    }
    isPreparing.value = false
    isRecording.value = false
    countdown.value = 0
  }

  // 暂停 / 继续桌面录制
  const togglePauseRecording = async () => {
    try {
      const result = await window.electronAPI.invoke('recorder:toggle-pause')
      if (result?.success) {
        isPaused.value = result.data?.phase === 'paused'
      } else {
        ElMessage.warning(result?.error || '切换暂停状态失败')
      }
    } catch (error) {
      console.error('切换暂停状态失败:', error)
      ElMessage.error(`切换暂停状态失败: ${(error as Error).message || '未知错误'}`)
    }
  }

  // 停止录制
  const stopRecording = async () => {
    try {
      console.log('尝试停止录制')
      const result = await window.electronAPI.invoke('recorder:stop')
      console.log('停止录制结果:', result)

      if (result && result.success) {
        if (result.data?.cancelled) {
          isRecording.value = false
          isPreparing.value = false
          return
        }
        if (result.data && result.data.actions) {
          capturedActions.value = result.data.actions
          isRecording.value = false
          if (!recordingCompleted.value) {
            recordingCompleted.value = true
            ElMessage.success('录制已完成')
          }
        } else if (result.data && Array.isArray(result.data)) {
          capturedActions.value = result.data
          isRecording.value = false
          if (!recordingCompleted.value) {
            recordingCompleted.value = true
            ElMessage.success('录制已完成')
          }
        } else if (isRecording.value) {
          // 等待 recording-completed 事件更新结果
          isRecording.value = false
          if (!recordingCompleted.value) {
            recordingCompleted.value = true
            ElMessage.success('录制已完成')
          }
        }
      } else {
        throw new Error(result.error || '停止录制失败')
      }
    } catch (error) {
      console.error('停止录制失败:', error)
      ElMessage.error(`停止录制失败: ${(error as Error).message || '未知错误'}`)
    }
  }

  // 取消录制
  const handleCancel = async () => {
    // 如果正在录制，先停止录制
    if (isRecording.value || isPreparing.value) {
      try {
        console.log('取消时停止录制')
        await window.electronAPI.invoke('recorder:stop')
      } catch (error) {
        console.error('停止录制失败:', error)
      }
    }

    // 重置状态
    isRecording.value = false
    isPreparing.value = false
    isPaused.value = false
    countdown.value = 0
    recordingCompleted.value = false
    capturedActions.value = []
    targetUrl.value = ''

    // 关闭对话框
    dialogVisible.value = false
    emit('update:visible', false)
  }

  // 生成流程
  const generateFlow = () => {
    try {
      console.log('开始生成流程，已捕获操作数:', capturedActions.value.length)

      if (capturedActions.value.length === 0) {
        ElMessage.warning('没有捕获到任何操作，无法生成流程')
        return
      }

      // 创建临时recorder实例来处理已捕获的操作
      const tempRecorder = new IntelligentRecorder(options)
      tempRecorder.setRecordingMode(mode.value)

      if (mode.value === 'browser') {
        // 设置必要的信息
        const browserInfo = {
          url: targetUrl.value,
          title: document.title || '未知页面',
          userAgent: navigator.userAgent,
        }
        console.log('设置浏览器信息:', browserInfo)
        tempRecorder.setBrowserInfo(browserInfo)
      }

      // 按时间戳排序操作
      const sortedActions = [...capturedActions.value].sort((a, b) => a.timestamp - b.timestamp)

      // 添加所有操作
      console.log('添加已排序的操作到临时录制器')
      sortedActions.forEach((action, index) => {
        console.log(`添加操作 #${index + 1}: ${action.type}`)
        tempRecorder.addCapturedAction(action)
      })

      // 生成流程节点
      console.log('开始生成流程节点...')
      const nodes = tempRecorder.actionsToFlowNodes()
      console.log('成功生成节点数:', nodes.length, '节点类型:', nodes.map(n => n.type).join(', '))

      if (nodes.length <= 2) {
        // 只有开始和结束节点
        ElMessage.warning('生成的流程只包含开始和结束节点，请检查录制操作是否有效')
        return
      }

      // 直接发送生成的节点到父组件
      console.log('发送节点到设计器组件')
      emit('generate-flow', nodes)

      // 关闭对话框
      dialogVisible.value = false
      emit('update:visible', false)

      ElMessage.success(`流程已成功生成，包含 ${nodes.length} 个节点`)
    } catch (error) {
      console.error('生成流程失败:', error)
      ElMessage.error(`生成流程失败: ${(error as Error).message || '未知错误'}`)
    }
  }
</script>

<style scoped>
  .recorder-content {
    min-height: 300px;
  }

  .recording-indicator {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background-color: #f56c6c;
    animation: pulse 1.5s infinite;
  }

  .recording-indicator.paused {
    background-color: #e6a23c;
    animation: none;
  }

  .success-icon {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background-color: #67c23a;
    position: relative;
  }

  .success-icon:after {
    content: '';
    position: absolute;
    width: 20px;
    height: 10px;
    border-left: 3px solid white;
    border-bottom: 3px solid white;
    transform: rotate(-45deg);
    top: 13px;
    left: 10px;
  }

  @keyframes pulse {
    0% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.5;
      transform: scale(1.2);
    }
    100% {
      opacity: 1;
      transform: scale(1);
    }
  }

  .action-item:hover {
    background-color: #f5f7fa;
  }
</style>
