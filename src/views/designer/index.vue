<template>
  <div class="flex flex-col h-full designer-shell">
    <!-- 顶部工具栏 -->
    <div class="designer-topbar">
      <div class="absolute inset-0 designer-topbar-grid"></div>
      <div class="relative flex items-center justify-between w-full gap-3 designer-topbar__inner">
        <div class="flex items-center gap-3 min-w-0">
          <div class="designer-title">
            <div class="designer-title__label">流程设计</div>
            <div class="designer-title__hint">拖拽节点到画布，连接边生成流程</div>
          </div>

          <div class="designer-title__sep"></div>

          <el-input
            v-model="flowName"
            size="small"
            class="designer-name"
            placeholder="未命名流程"
            clearable
          />
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <el-button-group>
            <el-button type="primary" @click="handleSave">
              <el-icon><Document /></el-icon>
              保存
            </el-button>
            <el-button type="success" :loading="isRunning" @click="handleRun" v-if="!isRunning">
              <el-icon><VideoPlay /></el-icon>
              运行
            </el-button>
            <el-button type="danger" @click="handleStop" v-else>
              <el-icon><VideoPause /></el-icon>
              停止
            </el-button>
          </el-button-group>

          <el-button-group>
            <el-button :disabled="!canUndo" @click="handleUndo">
              <el-icon><RefreshLeft /></el-icon>
            </el-button>
            <el-button :disabled="!canRedo" @click="handleRedo">
              <el-icon><RefreshRight /></el-icon>
            </el-button>
          </el-button-group>

          <el-button-group>
            <el-button @click="handleZoomOut">
              <el-icon><Remove /></el-icon>
            </el-button>
            <el-button @click="handleFitView">
              <el-icon><FullScreen /></el-icon>
            </el-button>
            <el-button @click="handleZoomIn">
              <el-icon><CirclePlus /></el-icon>
            </el-button>
          </el-button-group>

          <el-divider direction="vertical" />

          <el-button class="designer-cta" type="primary" @click="showRecorder = true">
            <el-icon><VideoCamera /></el-icon>
            智能录制
          </el-button>

          <el-button class="designer-cta" type="success" @click="showAIAssistant = true">
            <el-icon><Cpu /></el-icon>
            AI 助手
          </el-button>
        </div>
      </div>
    </div>

    <!-- 主要内容区域 -->
    <div class="flex relative flex-1 designer-body">
      <!-- 左侧工具箱 -->
      <div
        class="left-toolbox"
        :class="{
          'w-48': !toolsPanelCollapsed,
          'w-12': toolsPanelCollapsed,
          'left-toolbox--collapsed': toolsPanelCollapsed,
        }"
      >
        <div class="toolbox-header">
          <span v-show="!toolsPanelCollapsed" class="text-sm">组件面板</span>
          <el-button
            link
            :title="toolsPanelCollapsed ? '展开组件面板' : '收起组件面板'"
            @click="toolsPanelCollapsed = !toolsPanelCollapsed"
          >
            <el-icon>
              <component :is="toolsPanelCollapsed ? 'ArrowRight' : 'ArrowLeft'" />
            </el-icon>
          </el-button>
        </div>
        
        <div class="toolbox-content" v-show="!toolsPanelCollapsed">
          <div class="p-3">
            <el-input
              v-model="nodeSearch"
              size="small"
              placeholder="搜索节点"
              clearable
              class="mb-3"
            />
            <el-collapse v-model="activeCategories">
              <el-collapse-item title="基础组件" name="basic">
                <template #title>
                  <el-icon><Tools /></el-icon>
                  <span>基础组件</span>
                </template>
                <div class="space-y-1">
                  <div
                    v-for="node in filteredBasicNodes"
                    :key="node.type"
                    class="component-item"
                    draggable="true"
                    @dragstart="handleDragStart($event, node)"
                  >
                    <div class="component-item__icon">
                      <el-icon><component :is="node.icon" /></el-icon>
                    </div>
                    <div class="component-item__meta">
                      <div class="component-item__name">{{ node.name }}</div>
                      <div class="component-item__type">{{ node.type }}</div>
                    </div>
                  </div>
                </div>
              </el-collapse-item>
              
              <el-collapse-item title="控制组件" name="control">
                <template #title>
                  <el-icon><Operation /></el-icon>
                  <span>控制组件</span>
                </template>
                <div class="space-y-1">
                  <div
                    v-for="node in filteredControlNodes"
                    :key="node.type"
                    class="component-item"
                    draggable="true"
                    @dragstart="handleDragStart($event, node)"
                  >
                    <div class="component-item__icon">
                      <el-icon><component :is="node.icon" /></el-icon>
                    </div>
                    <div class="component-item__meta">
                      <div class="component-item__name">{{ node.name }}</div>
                      <div class="component-item__type">{{ node.type }}</div>
                    </div>
                  </div>
                </div>
              </el-collapse-item>
            </el-collapse>


          </div>
        </div>
      </div>

      <!-- 中间画布区域 -->
      <div class="flex flex-col flex-1 designer-canvas">
        <div class="relative flex-1" ref="container">
          <div ref="flowContainer" class="w-full h-full canvas-container"></div>
          <!-- 节点右键菜单 -->
          <div
            v-if="nodeContextMenu.visible && nodeContextMenu.node"
            class="node-context-menu"
            :style="{ left: nodeContextMenu.x + 'px', top: nodeContextMenu.y + 'px' }"
            @click.stop
            @contextmenu.stop.prevent
          >
            <div class="node-context-menu__title">
              {{ nodeContextMenu.node.properties.name || nodeContextMenu.node.text }}
            </div>
            <button
              type="button"
              class="node-context-menu__item"
              :disabled="isFixedNode(nodeContextMenu.node)"
              @click="handleContextMenuToggleEnabled"
            >
              <el-icon>
                <VideoPlay v-if="nodeContextMenu.node.properties.enabled === false" />
                <SwitchButton v-else />
              </el-icon>
              <span>{{ nodeContextMenu.node.properties.enabled === false ? '启用节点' : '禁用节点' }}</span>
            </button>
            <div class="node-context-menu__divider"></div>
            <button
              type="button"
              class="node-context-menu__item node-context-menu__item--danger"
              :disabled="isFixedNode(nodeContextMenu.node)"
              @click="handleContextMenuDelete"
            >
              <el-icon><Delete /></el-icon>
              <span>删除节点</span>
            </button>
          </div>
          <!-- 拖拽时的高亮圆点覆盖层 -->
          <div 
            v-if="isDragging"
            ref="dragOverlay"
            class="absolute inset-0 z-10 pointer-events-none"
          >
            <div
              v-for="dot in highlightDots"
              :key="dot.edgeId"
              class="absolute w-3 h-3 bg-orange-500 rounded-full border-2 border-white shadow-lg transform -translate-x-1/2 -translate-y-1/2"
              :style="{
                left: dot.x + 'px',
                top: dot.y + 'px'
              }"
            ></div>
          </div>
        </div>
      </div>

      <!-- 右侧属性面板 -->
      <div
        class="properties-panel"
        :class="[rightPanelWidthClass, { 'properties-panel--collapsed': propertiesPanelCollapsed }]"
      >
        <div class="panel-header">
          <div class="panel-header__left">
            <div class="panel-title">属性</div>
            <div class="panel-sub" v-if="selectedNode">
              <span class="panel-sub__name">{{ selectedNode.properties.name || selectedNode.text }}</span>
              <span class="panel-sub__type">{{ selectedNode.type }}</span>
              <span class="panel-sub__disabled" v-if="selectedNode.properties.enabled === false">已禁用</span>
            </div>
            <div class="panel-sub" v-else>
              <span class="panel-sub__muted">选择一个节点以编辑属性</span>
            </div>
          </div>
          <div class="panel-header__right">
            <el-button
              link
              :title="propertiesPanelCollapsed ? '展开属性面板' : '收起属性面板'"
              @click="propertiesPanelCollapsed = !propertiesPanelCollapsed"
            >
              <el-icon><component :is="propertiesPanelCollapsed ? 'ArrowLeft' : 'ArrowRight'" /></el-icon>
            </el-button>
            <el-button v-if="selectedNode" link @click="selectedNode = null">
              <el-icon><Close /></el-icon>
            </el-button>
          </div>
        </div>
        
        <div class="p-4 panel-content" v-if="selectedNode">
          <el-form label-position="top">
            <el-form-item label="节点名称">
              <el-input
                v-model="selectedNode.properties.name"
                @change="handleNodePropertyChange('name')"
              />
            </el-form-item>

            <el-form-item
              v-if="!isFixedNode(selectedNode)"
              label="节点状态"
            >
              <el-switch
                :model-value="selectedNode.properties.enabled !== false"
                active-text="启用"
                inactive-text="禁用"
                @change="handleNodeEnabledChange"
              />
            </el-form-item>

            <component
              v-if="nodeConfigComponent"
              :is="nodeConfigComponent"
              :node="selectedNode"
              @update="handleNodePropertyChange"
            />
          </el-form>
        </div>

        <div class="p-4 panel-empty" v-else>
          <div class="panel-empty__card">
            <div class="panel-empty__title">未选择节点</div>
            <div class="panel-empty__desc">从左侧拖拽节点到画布，然后点击节点进行配置</div>
            <div class="panel-empty__actions">
              <el-button type="primary" @click="showRecorder = true">智能录制</el-button>
              <el-button @click="showAIAssistant = true">AI 助手</el-button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 底部状态栏 -->
    <div class="designer-statusbar">
      <span class="text-sm" style="color: var(--text-color-secondary)">{{ statusText }}</span>
    </div>
  </div>
  
  <!-- 智能录制组件 -->
  <IntelligentRecorder 
    v-model:visible="showRecorder" 
    @generate-flow="handleRecorderFlow"
  />
  
  <!-- AI 助手组件 -->
  <AIAssistant
    v-model="showAIAssistant"
    @generate-flow="handleGenerateFlow"
  />
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, markRaw, nextTick, watch } from 'vue'
import { useRoute } from 'vue-router'
import LogicFlow, { 
  RectNode,
  RectNodeModel,
  PolylineEdge,
  PolylineEdgeModel
} from '@logicflow/core'
import { DndPanel, MiniMap, Control, SelectionSelect } from '@logicflow/extension'
import '@logicflow/core/dist/style/index.css'
import '@logicflow/extension/lib/style/index.css'
import { 
  Document, 
  VideoPlay, 
  VideoPause,
  Remove,
  CirclePlus,
  FullScreen,
  Close,
  Tools,
  Operation,
  RefreshLeft,
  RefreshRight,
  VideoCamera,
  Cpu,
  Delete,
  SwitchButton
} from '@element-plus/icons-vue'
import type { NodeConfigComponent, FlowNode, NodeConfig } from '@/types/node-config'
import { FlowExecutor } from '@/utils/flow-executor'
import { ElMessage, ElMessageBox } from 'element-plus'

// 导入节点配置组件
import BrowserConfig from '@/components/node-configs/BrowserConfig.vue'
import ClickConfig from '@/components/node-configs/ClickConfig.vue'
import InputConfig from '@/components/node-configs/InputConfig.vue'
import ConditionConfig from '@/components/node-configs/ConditionConfig.vue'
import LoopConfig from '@/components/node-configs/LoopConfig.vue'
import ExtractConfig from '@/components/node-configs/ExtractConfig.vue'
import KeyboardConfig from '@/components/node-configs/KeyboardConfig.vue'
import MouseConfig from '@/components/node-configs/MouseConfig.vue'
import DesktopConfig from '@/components/node-configs/DesktopConfig.vue'
import WaitConfig from '@/components/node-configs/WaitConfig.vue'
import ScreenshotConfig from '@/components/node-configs/ScreenshotConfig.vue'
import ScrollConfig from '@/components/node-configs/ScrollConfig.vue'
import ExportConfig from '@/components/node-configs/ExportConfig.vue'
import CaptchaConfig from '@/components/node-configs/CaptchaConfig.vue'
import PowerConfig from '@/components/node-configs/PowerConfig.vue'
import FileReaderConfig from '@/components/node-configs/FileReaderConfig.vue'
import VoiceConfig from '@/components/node-configs/VoiceConfig.vue'
import EmailConfig from '@/components/node-configs/EmailConfig.vue'
import VideoDownloadConfig from '@/components/node-configs/VideoDownloadConfig.vue'
import VideoConvertConfig from '@/components/node-configs/VideoConvertConfig.vue'
import LLMConfig from '@/components/node-configs/LLMConfig.vue'
import CollectImagesConfig from '@/components/node-configs/CollectImagesConfig.vue'
import DownloadFileConfig from '@/components/node-configs/DownloadFileConfig.vue'

// 导入智能录制组件
import IntelligentRecorder from '@/components/recorder/IntelligentRecorder.vue'
// 导入 AI 助手组件
import AIAssistant from '@/components/ai-assistant/AIAssistant.vue'

// LogicFlow 图数据中的节点与连线结构（getGraphData 返回值）
interface GraphNode {
  id: string
  type: string
  x: number
  y: number
  width?: number
  height?: number
  properties: Record<string, any>
  [key: string]: any
}

interface GraphEdge {
  id: string
  type?: string
  sourceNodeId: string
  targetNodeId: string
  properties?: Record<string, any>
  [key: string]: any
}

// 响应式状态
const flowName = ref('')
const activeCategories = ref(['basic', 'control'])
const selectedNode = ref<FlowNode | null>(null)
const canUndo = ref(false)
const canRedo = ref(false)
const container = ref<HTMLElement | null>(null)
const flowContainer = ref<HTMLElement | null>(null)
const minimapContainer = ref<HTMLElement | null>(null)
const nodeContextMenu = ref<{
  visible: boolean
  x: number
  y: number
  node: FlowNode | null
}>({ visible: false, x: 0, y: 0, node: null })
const lf = ref<InstanceType<typeof LogicFlow> | null>(null)
// 双档窗口布局：<1200px 进入紧凑档，默认折叠工具箱、属性面板取 260px
const compactMediaQuery = window.matchMedia('(max-width: 1199px)')
const isCompact = ref(compactMediaQuery.matches)
const toolsPanelCollapsed = ref(isCompact.value)
const propertiesPanelCollapsed = ref(false)

const rightPanelWidthClass = computed(() => {
  if (propertiesPanelCollapsed.value) return 'w-9'
  return isCompact.value ? 'w-[260px]' : 'w-[320px]'
})

const handleCompactChange = (event: MediaQueryListEvent) => {
  isCompact.value = event.matches
  toolsPanelCollapsed.value = event.matches
  propertiesPanelCollapsed.value = false
}

// 紧凑档双面板互斥展开，保证画布宽度不低于 500px
watch(toolsPanelCollapsed, collapsed => {
  if (isCompact.value && !collapsed) {
    propertiesPanelCollapsed.value = true
  }
})
watch(propertiesPanelCollapsed, collapsed => {
  if (isCompact.value && !collapsed) {
    toolsPanelCollapsed.value = true
  }
})
const isRunning = ref(false)
const statusText = ref('')
const showRecorder = ref(false)
const showAIAssistant = ref(false)
const isDragging = ref(false)
const highlightDots = ref<Array<{x: number, y: number, edgeId: string}>>([])
const dragOverlay = ref<HTMLElement | null>(null)
const customNodeCount = ref(0)

// 流程执行器实例
const flowExecutor = new FlowExecutor()

// 路由对象
const route = useRoute()

const basicNodes: NodeConfig[] = [
  { type: 'start', name: '开始', icon: 'VideoPlay' },
  { type: 'browser', name: '浏览器', icon: 'Monitor' },
  { type: 'click', name: '点击', icon: 'Pointer' },
  { type: 'input', name: '输入', icon: 'EditPen' },
  { type: 'extract', name: '提取', icon: 'Search' },
  { type: 'captcha', name: '验证码识别', icon: 'Key' },
  { type: 'keyboard', name: '键盘', icon: 'EditPen' },
  { type: 'mouse', name: '鼠标', icon: 'Position' },
  { type: 'desktop', name: '桌面操作', icon: 'Monitor' },
  { type: 'wait', name: '等待', icon: 'Timer' },
  { type: 'screenshot', name: '截图', icon: 'PictureRounded' },
  { type: 'scroll', name: '滚动', icon: 'DArrowDown' },
  { type: 'export', name: '导出', icon: 'Download' },
  { type: 'power', name: '系统电源', icon: 'SwitchButton' },
  { type: 'fileReader', name: '文件读取', icon: 'Document' },
  { type: 'voice', name: '语音合成', icon: 'Microphone' },
  { type: 'email', name: '发送邮件', icon: 'Message' },
  { type: 'video-download', name: '视频下载', icon: 'Download' },
  { type: 'video-convert', name: '视频转换', icon: 'RefreshRight' },
  { type: 'llm', name: '大模型处理', icon: 'MagicStick' },
  { type: 'collect-images', name: '获取图片地址', icon: 'Picture' },
  { type: 'download-file', name: '下载文件', icon: 'Download' },
  { type: 'end', name: '结束', icon: 'VideoPause' }
]

const controlNodes: NodeConfig[] = [
  { type: 'switch', name: '条件', icon: 'SwitchButton' },
  { type: 'loop', name: '循环', icon: 'RefreshRight' }
]

const nodeSearch = ref('')

const filteredBasicNodes = computed(() => {
  const q = nodeSearch.value.trim().toLowerCase()
  if (!q) return basicNodes
  return basicNodes.filter(n => `${n.name}${n.type}`.toLowerCase().includes(q))
})

const filteredControlNodes = computed(() => {
  const q = nodeSearch.value.trim().toLowerCase()
  if (!q) return controlNodes
  return controlNodes.filter(n => `${n.name}${n.type}`.toLowerCase().includes(q))
})

// 获取节点配置组件
const nodeConfigComponent = computed(() => {
  if (!selectedNode.value) return null

  const componentMap = {
    browser: BrowserConfig,
    click: ClickConfig,
    input: InputConfig,
    switch: ConditionConfig,
    loop: LoopConfig,
    extract: ExtractConfig,
    captcha: CaptchaConfig,
    keyboard: KeyboardConfig,
    mouse: MouseConfig,
    desktop: DesktopConfig,
    wait: WaitConfig,
    screenshot: ScreenshotConfig,
    scroll: ScrollConfig,
    export: ExportConfig,
    power: PowerConfig,
    fileReader: FileReaderConfig,
    voice: VoiceConfig,
    email: EmailConfig,
    'video-download': VideoDownloadConfig,
    'video-convert': VideoConvertConfig,
    llm: LLMConfig,
    'collect-images': CollectImagesConfig,
    'download-file': DownloadFileConfig
  } as const

  const component = componentMap[selectedNode.value.type as keyof typeof componentMap]
  return component ? markRaw(component) as NodeConfigComponent : null
})

// 节点固定不可禁用/删除
const isFixedNode = (node: FlowNode | null | undefined) => node?.type === 'start' || node?.type === 'end'

// 关闭右键菜单
const closeNodeContextMenu = () => {
  if (nodeContextMenu.value.visible) {
    nodeContextMenu.value = { visible: false, x: 0, y: 0, node: null }
  }
}

// 设置节点启用状态（右键菜单与配置面板共用）
const setNodeEnabled = (node: FlowNode, enabled: boolean) => {
  if (!lf.value || isFixedNode(node)) return
  const nextProperties = { ...(node.properties || {}), enabled }
  lf.value.setProperties(node.id, nextProperties)
  if (selectedNode.value?.id === node.id) {
    selectedNode.value.properties = nextProperties
  }
  if (nodeContextMenu.value.node?.id === node.id) {
    nodeContextMenu.value.node.properties = nextProperties
  }
}

// 配置面板开关
const handleNodeEnabledChange = (enabled: boolean | string | number) => {
  if (!selectedNode.value || isFixedNode(selectedNode.value)) return
  setNodeEnabled(selectedNode.value, Boolean(enabled))
}

// 右键菜单：启用/禁用
const handleContextMenuToggleEnabled = () => {
  const node = nodeContextMenu.value.node
  if (!node || isFixedNode(node)) return
  const nextEnabled = node.properties.enabled === false
  setNodeEnabled(node, nextEnabled)
  closeNodeContextMenu()
  ElMessage.success(nextEnabled ? '节点已启用' : '节点已禁用')
}

// 右键菜单：删除（保留原有确认流程）
const handleContextMenuDelete = () => {
  const node = nodeContextMenu.value.node
  closeNodeContextMenu()
  if (!node || isFixedNode(node)) {
    ElMessage.warning('不能删除开始或结束节点')
    return
  }
  ElMessageBox.confirm('确定要删除该节点吗？', '提示', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    type: 'warning'
  }).then(() => {
    lf.value?.deleteNode(node.id)
    if (selectedNode.value?.id === node.id) {
      selectedNode.value = null
    }
    ElMessage.success('节点已删除')
  }).catch(() => {})
}

// 添加事件注册方法
const registerEvents = () => {
  if (!lf.value) return

  lf.value.on('element:click', (data: { data: FlowNode }) => {
    closeNodeContextMenu()
    selectedNode.value = data.data
  })

  lf.value.on('blank:click', () => {
    closeNodeContextMenu()
    selectedNode.value = null
  })

  lf.value.on('history:change', (data: { undoAble: boolean, redoAble: boolean }) => {
    canUndo.value = data.undoAble
    canRedo.value = data.redoAble
    // 不再自动确保初始流程节点
  })

  // 节点右键菜单（启用/禁用、删除）
  lf.value.on('node:contextmenu', (data: { e: MouseEvent; data: FlowNode }) => {
    data.e.preventDefault()
    data.e.stopPropagation()
    const rect = container.value?.getBoundingClientRect()
    const x = rect ? Math.max(0, Math.min(data.e.clientX - rect.left, rect.width - 170)) : data.e.clientX
    const y = rect ? Math.max(0, Math.min(data.e.clientY - rect.top, rect.height - 130)) : data.e.clientY
    nodeContextMenu.value = {
      visible: true,
      x,
      y,
      node: data.data
    }
  })

  // 节点删除：用于快捷键/批量删除/右键删除后统一处理（重排、重连、计数）
  lf.value.on('node:delete', (data: { data: any }) => {
    console.log('[node:delete] 触发，被删节点:', data?.data?.id)

    const nodeData = data?.data
    if (!nodeData || nodeData.type === 'start' || nodeData.type === 'end') {
      ElMessage.warning('开始节点和结束节点不能删除')
      return
    }

    customNodeCount.value -= 1

    // 删除完成后：分析断链 → 自动重连 → 上移下游节点
    setTimeout(() => {
      console.log('[node:delete setTimeout] 开始处理')
      if (!lf.value) return
      const gModel = (lf.value as any).graphModel
      console.log('[node:delete setTimeout] gModel.moveNode 存在?', typeof gModel?.moveNode)
      if (!gModel?.moveNode) return

      const graphData = lf.value.getGraphData()
      const nodes = graphData.nodes || []
      const edges = (graphData.edges || []) as any[]
      console.log('[node:delete setTimeout] 节点数:', nodes.length, '边数:', edges.length)

      const startNode = nodes.find((n: any) => n.type === 'start')
      const endNode = nodes.find((n: any) => n.type === 'end')
      if (!startNode || !endNode) return

      // 构建出入度：定位断链两端
      const hasIncoming = new Set<string>(edges.map((e: any) => e.targetNodeId))
      const hasOutgoing = new Set<string>(edges.map((e: any) => e.sourceNodeId))

      const orphanedSources: string[] = []
      const orphanedTargets: string[] = []
      for (const node of nodes) {
        if (node.type === 'start' || node.type === 'end') continue
        if (hasIncoming.has(node.id) && !hasOutgoing.has(node.id)) orphanedSources.push(node.id)
        if (hasOutgoing.has(node.id) && !hasIncoming.has(node.id)) orphanedTargets.push(node.id)
      }

      // 重连断链：前驱 → 后继（兜底连 start/end）
      const pairCount = Math.min(orphanedSources.length, orphanedTargets.length)
      for (let i = 0; i < pairCount; i++) {
        lf.value.addEdge({
          type: 'polyline',
          sourceNodeId: orphanedSources[i],
          targetNodeId: orphanedTargets[i],
          properties: {}
        })
      }
      for (let i = pairCount; i < orphanedSources.length; i++) {
        lf.value.addEdge({
          type: 'polyline',
          sourceNodeId: orphanedSources[i],
          targetNodeId: endNode.id,
          properties: {}
        })
      }
      for (let i = pairCount; i < orphanedTargets.length; i++) {
        lf.value.addEdge({
          type: 'polyline',
          sourceNodeId: startNode.id,
          targetNodeId: orphanedTargets[i],
          properties: {}
        })
      }

      // 从断链后继出发，下游整体上移 100px
      const freshEdges = (lf.value.getGraphData().edges || []) as any[]
      const sourceToTarget = new Map<string, string>()
      for (const e of freshEdges) sourceToTarget.set(e.sourceNodeId, e.targetNodeId)

      const moved = new Set<string>()
      for (const targetId of orphanedTargets) {
        let cur: string | undefined = targetId
        while (cur && !moved.has(cur)) {
          moved.add(cur)
          gModel.moveNode(cur, 0, -100)
          cur = sourceToTarget.get(cur)
        }
      }

      // 边层级推到下层
      for (const e of freshEdges) {
        if (typeof gModel.setElementZIndex === 'function') {
          gModel.setElementZIndex(e.id, 'bottom')
        }
      }
    }, 50)
  })

  // 边删除：删除后检查 start→end 是否仍有路径（无路径则补一条直连）
  lf.value.on('edge:delete', () => {
    setTimeout(() => {
      if (!lf.value) return
      const graphData = lf.value.getGraphData()
      const nodes = graphData.nodes || []
      const edges = graphData.edges || []
      const startNode = nodes.find((n: any) => n.type === 'start')
      const endNode = nodes.find((n: any) => n.type === 'end')

      if (startNode && endNode) {
        const hasPath = checkPath(startNode.id, endNode.id, edges)
        if (!hasPath) {
          lf.value.addEdge({
            type: 'polyline',
            sourceNodeId: startNode.id,
            targetNodeId: endNode.id,
            properties: {}
          })
        }
      }
    }, 100)
  })
}

// 初始化流程 - 已移除自动创建节点逻辑
// 现在所有节点都需要用户手动拖拽添加

// 注册节点
const registerNodes = () => {
  if (!lf.value) return;

  try {
    console.log('开始注册节点...');
    
    // 注册开始节点
    lf.value.register({
      type: 'start',
      view: RectNode,
      model: class StartNodeModel extends RectNodeModel {
        initNodeData(data: any) {
          super.initNodeData(data);
          this.width = 80;
          this.height = 40;
          this.radius = 20;
        }

        getNodeStyle() {
          const style = super.getNodeStyle();
          return {
            ...style,
            fill: '#e1f3d8',
            stroke: '#67c23a',
            strokeWidth: 2
          };
        }

        // 允许节点拖拽
        isAllowMove() {
          return true;
        }
      }
    });

    // 注册结束节点
    lf.value.register({
      type: 'end',
      view: RectNode,
      model: class EndNodeModel extends RectNodeModel {
        initNodeData(data: any) {
          super.initNodeData(data);
          this.width = 80;
          this.height = 40;
          this.radius = 20;
        }

        getNodeStyle() {
          const style = super.getNodeStyle();
          return {
            ...style,
            fill: '#fde2e2',
            stroke: '#f56c6c',
            strokeWidth: 2
          };
        }

        // 允许节点拖拽
        isAllowMove() {
          return true;
        }
      }
    });

    // 注册其他节点
    const registerNodeConfig = (node: NodeConfig) => {
      // 跳过已注册的开始和结束节点
      if (node.type === 'start' || node.type === 'end') return;
      
      try {
        lf.value?.register({
          type: node.type,
          view: RectNode,
          model: class extends RectNodeModel {
            initNodeData(data: any) {
              super.initNodeData(data);
              this.width = 120;
              this.height = 44; 
              this.radius = 4;
              
              // 设置节点文本
              if (typeof data.text === 'string') {
                this.text.value = data.text;
              } else if (data.properties?.name) {
                this.text.value = data.properties.name;
              } else {
                this.text.value = '';
              }

              // 初始化浏览器节点的默认属性
              if (node.type === 'browser' && !data.properties) {
                data.properties = {
                  actionType: 'goto',
                  waitForLoad: true,
                  timeout: 30,
                  headless: false,
                  incognito: false,
                  width: 1280,
                  height: 800
                };
              }
              
              // 初始化桌面操作节点的默认属性
              if (node.type === 'desktop' && !data.properties) {
                data.properties = {
                  actionType: 'click',
                  x: 0,
                  y: 0,
                  button: 'left',
                  clickCount: 1,
                  text: '',
                  typingDelay: 20,
                  key: '',
                  modifiers: [],
                  scrollDirection: 'down',
                  scrollAmount: 3,
                  delay: 100
                };
              }

              // 初始化验证码节点的默认属性
              if (node.type === 'captcha' && !data.properties) {
                data.properties = {
                  provider: 'dama2',
                  apiKey: '',
                  captchaType: 'normal',
                  variableName: 'captcha_result',
                  autoInput: false,
                  timeout: 30,
                  retryCount: 3,
                  onFailure: 'stop'
                };
              }

              // 初始化大模型节点的默认属性
              if (node.type === 'llm' && !data.properties) {
                data.properties = {
                  inputSource: 'variable',
                  inputVariable: '',
                  inputText: '',
                  systemPrompt: '',
                  userPrompt: '',
                  apiUrl: '',
                  apiKey: '',
                  model: '',
                  requestFormat: 'openai',
                  customHeaders: '',
                  requestTemplate: '',
                  responsePath: '',
                  temperature: 0.7,
                  maxTokens: 4096,
                  timeout: 300,
                  outputVariable: 'llm_result',
                  outputFormat: 'text',
                  syncLastExtract: true
                };
              }
            }

            getNodeStyle() {
              const style = super.getNodeStyle();
              const properties = this.properties;

              // 禁用节点：灰化 + 虚线边框，视觉上与启用节点区分
              if (properties.enabled === false) {
                return {
                  ...style,
                  fill: '#f5f5f5',
                  stroke: '#c0c4cc',
                  strokeWidth: 2,
                  strokeDasharray: '4 3'
                };
              }

              // 根据进度改变边框颜色
              if (properties.progress !== undefined) {
                if (properties.progress >= 100) {
                  return {
                    ...style,
                    fill: '#f0f9eb',
                    stroke: '#67c23a',
                    strokeWidth: 2
                  };
                } else if (properties.progress > 0) {
                  return {
                    ...style,
                    fill: '#fdf6ec',
                    stroke: '#e6a23c',
                    strokeWidth: 2
                  };
                }
              }
              
              return {
                ...style,
                fill: '#fff',
                stroke: '#409eff',
                strokeWidth: 2
              };
            }

            getTextStyle() {
              const style = super.getTextStyle();
              if (this.properties?.enabled === false) {
                return {
                  ...style,
                  color: '#909399'
                };
              }
              return style;
            }

            // 允许节点拖拽
            isAllowMove() {
              return true;
            }
          }
        });
        console.log(`注册节点完成: ${node.type}`);
      } catch (error) {
        console.error(`注册节点失败: ${node.type}`, error);
      }
    };

    // 注册所有基础节点
    basicNodes.forEach(registerNodeConfig);
    // 注册所有控制节点
    controlNodes.forEach(registerNodeConfig);
  } catch (error) {
    console.error('注册节点失败:', error);
  }
};

// 初始化 LogicFlow
const initLogicFlow = async () => {
  if (!flowContainer.value) return;

  try {
    const logicFlow = new LogicFlow({
      container: flowContainer.value,
      grid: true,
      plugins: [DndPanel, MiniMap, Control, SelectionSelect],
      nodeTextEdit: false,
      edgeTextEdit: false,
      nodeTextDraggable: false,
      edgeTextDraggable: false,
      adjustNodePosition: false,
      snapline: true,
      allowMoveNode: true,
      allowMoveEdge: true,
      edgeType: 'polyline', // 使用折线边，更适合垂直布局
      overlapMode: 1, // 边的重叠模式
      keyboard: {
        enabled: true
      },
      adjustEdge: true, // 允许调整边
      style: {
        rect: {
          radius: 5,
          strokeWidth: 2,
        },
        nodeText: {
          fontSize: 12,
          color: '#333',
          overflowMode: 'autoWrap',
          lineHeight: 1.2,
          padding: 5,
          maxWidth: 170, // 限制最大宽度
        },
        edgeText: {
          fontSize: 12,
          color: '#666',
          background: {
            fill: '#fff'
          }
        },
        edge: {
          type: 'polyline',
          stroke: '#666',
          strokeWidth: 2,
          hoverStroke: '#1890ff',
          selectedStroke: '#1890ff',
          outlineColor: '#fff',
          outlineStroke: 3,
          edgeAnimation: true,
          adjustLineDistance: true,
          draginLimit: true,
          allowReconnect: true,
          allowAppendTo: true
        }
      }
    });

    lf.value = logicFlow;

    // 注册折线边类型，适合垂直布局
    lf.value.register({
      type: 'polyline',
      view: PolylineEdge,
      model: class CustomPolylineEdgeModel extends PolylineEdgeModel {
        initEdgeData(data: any) {
          super.initEdgeData(data);
          this.strokeWidth = 2;
        }

        getEdgeStyle() {
          const style = super.getEdgeStyle();
          return {
            ...style,
            strokeWidth: 2,
            stroke: '#666',
            strokeDasharray: '',
            hoverStroke: '#1890ff',
            selectedStroke: '#1890ff'
          };
        }
        
        // 配置垂直布局的折线点
        getEdgePointPath() {
          const { startPoint, endPoint } = this;
          const points = [];
          
          // 起点
          points.push(`${startPoint.x},${startPoint.y}`);
          
          // 中间点 - 垂直布局
          const midY = (startPoint.y + endPoint.y) / 2;
          points.push(`${startPoint.x},${midY}`);
          points.push(`${endPoint.x},${midY}`);
          
          // 终点
          points.push(`${endPoint.x},${endPoint.y}`);
          
          return points;
        }

        setProperties(properties: any) {
          super.setProperties(properties);
          if (properties.strokeWidth !== undefined) {
            this.strokeWidth = properties.strokeWidth;
          }
        }

        // 启用边的拖拽和修改
        isAllowMoveEdge() {
          return true;
        }
        
        // 允许调整边的锦点
        isAllowAdjustStartAndEnd() {
          return true;
        }

        isAllowAppendTo() {
          return true;
        }

        isAllowConnected() {
          return true;
        }

        isAllowMove() {
          return true;
        }

        updateStartPoint(point: { x: number; y: number }) {
          super.updateStartPoint(point);
          this.initEdgeData(this);
        }

        updateEndPoint(point: { x: number; y: number }) {
          super.updateEndPoint(point);
          this.initEdgeData(this);
        }
      }
    });

    // 注册节点
    registerNodes();
    
    // 设置默认边类型为 polyline
    lf.value.setDefaultEdgeType('polyline');
    
    // 启用手动连接模式
    // 允许从节点的锦点拖拽出连接线
    lf.value.on('anchor:dragstart', ({ data }: { data: FlowNode }) => {
      console.log('开始拖拽连接线', data);
    });
    
    lf.value.on('anchor:drop', ({ data }: { data: FlowNode }) => {
      console.log('放下连接线', data);
    });

    // 事件监听
    registerEvents();

    // 初始化小地图
    if (minimapContainer.value) {
      lf.value.extension.miniMap.init({
        container: minimapContainer.value,
        width: 192,
        height: 128
      });
    }

    // 渲染
    await nextTick();
    lf.value.render();

    // 初始化时创建开始和结束节点
    ensureInitialFlow()
  } catch (error) {
    console.error('初始化 LogicFlow 失败:', error);
  }
};

// 拖拽开始
const handleDragStart = (event: DragEvent, node: NodeConfig) => {
  if (!event.dataTransfer) return
  console.log(node,'...handleDragStart...');
  event.dataTransfer.setData('application/json', JSON.stringify(node))
  isDragging.value = true
}

// 将鼠标客户端坐标转换为 LogicFlow 图坐标与 DOM 覆盖层坐标
// 画布缩放/平移后，clientX - rect.left 不再是图坐标，必须通过 LogicFlow 的变换换算
const getDropPoint = (clientX: number, clientY: number) => {
  if (!lf.value) {
    return { graphX: clientX, graphY: clientY, domX: clientX, domY: clientY }
  }
  const point = lf.value.getPointByClient(clientX, clientY)
  return {
    graphX: point.canvasOverlayPosition.x,
    graphY: point.canvasOverlayPosition.y,
    domX: point.domOverlayPosition.x,
    domY: point.domOverlayPosition.y
  }
}

const handleDragOver = (event: DragEvent) => {
  event.preventDefault()
  
  if (!isDragging.value || !flowContainer.value) return

  // 更新高亮圆点位置（统一按图坐标判定命中边、DOM 坐标渲染圆点）
  updateHighlightDots(event.clientX, event.clientY)
}

const handleDrop = (event: DragEvent) => {
  event.preventDefault()
  isDragging.value = false
  highlightDots.value = []
  
  if (!event.dataTransfer || !lf.value) {
    return
  }

  const data = event.dataTransfer.getData('application/json')
  if (!data) {
    return
  }

  const dragNode = JSON.parse(data)
  const { clientX, clientY } = event
  const { graphX: offsetX, graphY: offsetY } = getDropPoint(clientX, clientY)

  // 获取鼠标位置下的节点
  const point = {
    x: offsetX,
    y: offsetY
  }

  // 获取图数据
  const graphData = lf.value.getGraphData() as { nodes: GraphNode[]; edges: GraphEdge[] }
  const nodes = graphData.nodes || []
  const edges = graphData.edges || []

  // 检查是否在节点上
  let targetNode: any = null
  for (const node of nodes) {
    const { x, y, width = 120, height = 40 } = node
    // 检查点是否在节点范围内
    if (
      point.x >= x - width / 2 &&
      point.x <= x + width / 2 &&
      point.y >= y - height / 2 &&
      point.y <= y + height / 2
    ) {
      targetNode = node
      break
    }
  }

  // 创建节点数据
  const nodeConfig: any = {
    type: dragNode.type,
    x: offsetX,
    y: offsetY,
    text: dragNode.name || '',
    properties: {
      name: dragNode.name,
      nodeType: dragNode.type,
      parentId: undefined,
      enabled: true,
      // 浏览器节点的默认属性
      ...(dragNode.type === 'browser' ? {
        actionType: 'goto',
        waitForLoad: true,
        timeout: 30,
        headless: false,
        incognito: false,
        width: 1280,
        height: 800
      } : {}),
      // 桌面操作节点的默认属性
      ...(dragNode.type === 'desktop' ? {
        actionType: 'click',
        x: 0,
        y: 0,
        button: 'left',
        clickCount: 1,
        text: '',
        typingDelay: 20,
        key: '',
        modifiers: [],
        scrollDirection: 'down',
        scrollAmount: 3,
        delay: 100
      } : {}),
      // 文件读取节点的默认属性
      ...(dragNode.type === 'fileReader' ? {
        filePath: '',
        fileType: 'auto',
        fileEncoding: 'auto',
        outputVariable: 'fileContent',
        includeMetadata: false,
        extractImages: false,
        extractTables: false
      } : {}),
      // 语音合成节点的默认属性
      ...(dragNode.type === 'voice' ? {
        voiceText: '',
        voiceType: 'system',
        language: 'zh-CN',
        voice: 'default',
        speed: 1.0,
        pitch: 1.0,
        volume: 0.8,
        outputFile: '',
        playImmediately: true
      } : {}),
      // 电源控制节点的默认属性
      ...(dragNode.type === 'power' ? {
        actionType: 'lock',
        force: false,
        description: ''
      } : {}),
      // 视频转换节点的默认属性
      ...(dragNode.type === 'video-convert' ? {
        inputPath: '',
        outputFormat: 'mp4',
        outputDir: '',
        outputPath: '',
        overwrite: true
      } : {}),
      // 大模型节点的默认属性
      ...(dragNode.type === 'llm' ? {
        inputSource: 'variable',
        inputVariable: '',
        inputText: '',
        systemPrompt: '',
        userPrompt: '',
        apiUrl: '',
        apiKey: '',
        model: '',
        requestFormat: 'openai',
        customHeaders: '',
        requestTemplate: '',
        responsePath: '',
        temperature: 0.7,
        maxTokens: 4096,
        timeout: 300,
        outputVariable: 'llm_result',
        outputFormat: 'text',
        syncLastExtract: true
      } : {}),
      // 获取图片地址节点的默认属性
      ...(dragNode.type === 'collect-images' ? {
        selector: '',
        attr: 'auto',
        baseUrl: '',
        dedupe: true,
        outputVariable: 'imageUrls',
        timeout: 30
      } : {}),
      // 下载文件节点的默认属性
      ...(dragNode.type === 'download-file' ? {
        downloadMode: 'url',
        url: '',
        selector: '',
        saveDir: '',
        fileName: '',
        overwrite: 'rename',
        waitComplete: true,
        timeout: 300,
        clickTimeout: 30,
        reuseSession: true,
        outputVariable: 'downloadPath'
      } : {})
    }
  }

  // 如果目标是循环节点
  if (targetNode && targetNode.type === 'loop') {
    // 设置父节点ID
    nodeConfig.properties.parentId = targetNode.id

    const childCount = nodes.filter(n => n.properties.parentId === targetNode.id).length

    // 调整新节点的位置 - 竖向排列
    nodeConfig.x = 400 // 固定X坐标
    nodeConfig.y = targetNode.y + 100 + childCount * 150 // 进一步增大间距

    // 添加新节点
    lf.value.addNode(nodeConfig)
    // 不再自动创建连接，用户需要手动连接

    return
  }

  // 检查是否在连接线上（落在节点本体上时不视为连线，避免误插到相邻边）
  let targetEdge: GraphEdge | null = null
  if (!targetNode) {
    const highlightedEdgeId = getHighlightedEdgeId(offsetX, offsetY)
    if (highlightedEdgeId) {
      targetEdge = edges.find(edge => edge.id === highlightedEdgeId) || null
    }
  }

  // 如果在连接线上，新节点对齐源节点 X，落在原目标节点 Y 上（目标及其下游整体下移）
  if (targetEdge) {
    const activeEdge = targetEdge
    const sourceNode = nodes.find(n => n.id === activeEdge.sourceNodeId)
    const targetNode = nodes.find(n => n.id === activeEdge.targetNodeId)
    if (sourceNode) {
      nodeConfig.x = sourceNode.x
      nodeConfig.y = targetNode ? targetNode.y : sourceNode.y + 100
    }
  }

  // 添加节点
  const newNode = lf.value.addNode(nodeConfig)
  if (nodeConfig.type !== 'start' && nodeConfig.type !== 'end') {
    customNodeCount.value++
  }
  
  // 自动连接：参考 n8n 模式，分两种情况处理
  const latestGraphData = lf.value.getGraphData()
  const latestNodes = latestGraphData.nodes || []
  const latestEdges = latestGraphData.edges || []
  const startNode2 = latestNodes.find((n: any) => n.type === 'start')
  const endNode2 = latestNodes.find((n: any) => n.type === 'end')

  if (startNode2 && endNode2 && newNode.id !== startNode2.id && newNode.id !== endNode2.id) {

    if (targetEdge && targetEdge.sourceNodeId && targetEdge.targetNodeId) {
      // ── 场景A：拖拽到连接线上 → 断边，在中间插入节点 ──
      lf.value.deleteEdge(targetEdge.id)
      lf.value.addEdge({
        type: 'polyline',
        sourceNodeId: targetEdge.sourceNodeId,
        targetNodeId: newNode.id,
        properties: {}
      })
      lf.value.addEdge({
        type: 'polyline',
        sourceNodeId: newNode.id,
        targetNodeId: targetEdge.targetNodeId,
        properties: {}
      })
    } else {
      // ── 场景B：拖拽到空白区域 → 追加到链末尾 ──
      const toEndEdge = latestEdges.find((e: any) => e.targetNodeId === endNode2.id)
      if (toEndEdge) {
        lf.value.deleteEdge(toEndEdge.id)
        lf.value.addEdge({
          type: 'polyline',
          sourceNodeId: toEndEdge.sourceNodeId,
          targetNodeId: newNode.id,
          properties: {}
        })
      }
      lf.value.addEdge({
        type: 'polyline',
        sourceNodeId: newNode.id,
        targetNodeId: endNode2.id,
        properties: {}
      })
    }

    // ── 下游推开：插入节点后，把目标节点及其所有下游整体下移，避免重叠 ──
    if (targetEdge) {
      const freshEdges = (lf.value.getGraphData().edges || []) as any[]
      const sourceToTargets = new Map<string, string[]>()
      for (const e of freshEdges) {
        const list = sourceToTargets.get(e.sourceNodeId) || []
        list.push(e.targetNodeId)
        sourceToTargets.set(e.sourceNodeId, list)
      }

      const moved = new Set<string>([newNode.id])
      const queue = [targetEdge.targetNodeId]
      const gModel = (lf.value as any).graphModel
      while (queue.length > 0) {
        const pushId = queue.shift()!
        if (moved.has(pushId)) continue
        moved.add(pushId)
        if (gModel && typeof gModel.moveNode === 'function') {
          gModel.moveNode(pushId, 0, 100)
        }
        for (const nextId of sourceToTargets.get(pushId) || []) {
          if (!moved.has(nextId)) queue.push(nextId)
        }
      }
    }

    // ── 修复边层级：新增边在 SVG 最后导致盖住节点，推到下层 ──
    const allEdgesNow = (lf.value.getGraphData().edges || []) as any[]
    const gModel = (lf.value as any).graphModel
    for (const e of allEdgesNow) {
      if (gModel && typeof gModel.setElementZIndex === 'function') {
        gModel.setElementZIndex(e.id, 'bottom')
      }
    }
  }

}

// 计算鼠标在连接线上的投影点
const getProjectionPointOnLine = (
  mouseX: number,
  mouseY: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
) => {
  const A = mouseX - x1
  const B = mouseY - y1
  const C = x2 - x1
  const D = y2 - y1

  const dot = A * C + B * D
  const lenSq = C * C + D * D
  let param = -1

  if (lenSq !== 0) {
    param = dot / lenSq
  }

  // 限制投影点在线段范围内
  param = Math.max(0, Math.min(1, param))
  
  const projX = x1 + param * C
  const projY = y1 + param * D
  
  return { x: projX, y: projY }
}

// 获取边的实际折线路径点（与 CustomPolylineEdgeModel.getEdgePointPath 的渲染规则一致）
const getEdgePolylinePoints = (edge: GraphEdge, nodes: GraphNode[]) => {
  const sourceNode = nodes.find(n => n.id === edge.sourceNodeId)
  const targetNode = nodes.find(n => n.id === edge.targetNodeId)
  if (!sourceNode || !targetNode) return null

  const edgeModel = (lf.value as any)?.graphModel?.getEdgeModelById?.(edge.id)
  const start = edgeModel?.startPoint || { x: sourceNode.x, y: sourceNode.y }
  const end = edgeModel?.endPoint || { x: targetNode.x, y: targetNode.y }
  const midY = (start.y + end.y) / 2
  return [
    { x: start.x, y: start.y },
    { x: start.x, y: midY },
    { x: end.x, y: midY },
    { x: end.x, y: end.y }
  ]
}

// 按实际折线路径查找离鼠标最近的连接线（图坐标），避免命中错误的边
const findClosestEdge = (graphX: number, graphY: number) => {
  if (!lf.value) return null

  const graphData = lf.value.getGraphData() as { nodes: GraphNode[]; edges: GraphEdge[] }
  const nodes = graphData.nodes || []
  const edges = graphData.edges || []

  // 鼠标落在节点上时不应命中连线，与 handleDrop 的节点判定保持一致
  for (const node of nodes) {
    const { x, y, width = 120, height = 40 } = node
    if (
      graphX >= x - width / 2 && graphX <= x + width / 2 &&
      graphY >= y - height / 2 && graphY <= y + height / 2
    ) {
      return null
    }
  }

  // 阈值按屏幕像素计，折算到图坐标后缩放画布也能保持一致的命中范围
  const scale = lf.value.getTransform?.().SCALE_X || 1
  const threshold = 25 / (scale || 1)

  let closest: { edgeId: string; distance: number; point: { x: number; y: number } } | null = null
  for (const edge of edges) {
    const points = getEdgePolylinePoints(edge, nodes)
    if (!points) continue
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]
      const b = points[i + 1]
      const distance = pointToLineDistance(graphX, graphY, a.x, a.y, b.x, b.y)
      if (distance < threshold && (!closest || distance < closest.distance)) {
        closest = {
          edgeId: edge.id,
          distance,
          point: getProjectionPointOnLine(graphX, graphY, a.x, a.y, b.x, b.y)
        }
      }
    }
  }
  return closest
}

// 获取当前高亮的连接线ID
const getHighlightedEdgeId = (graphX: number, graphY: number): string | null => {
  return findClosestEdge(graphX, graphY)?.edgeId || null
}

// 更新高亮圆点位置：与 handleDrop 使用同一套命中算法
const updateHighlightDots = (clientX: number, clientY: number) => {
  if (!lf.value) return
  const { graphX, graphY, domX, domY } = getDropPoint(clientX, clientY)
  const closest = findClosestEdge(graphX, graphY)
  if (!closest) {
    highlightDots.value = []
    return
  }

  // 投影点从图坐标换算回 DOM 覆盖层坐标
  const scale = lf.value.getTransform?.().SCALE_X || 1
  highlightDots.value = [{
    x: domX + (closest.point.x - graphX) * scale,
    y: domY + (closest.point.y - graphY) * scale,
    edgeId: closest.edgeId
  }]
}

// 计算点到线段的距离
const pointToLineDistance = (
  x: number,
  y: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
) => {
  const A = x - x1
  const B = y - y1
  const C = x2 - x1
  const D = y2 - y1

  const dot = A * C + B * D
  const lenSq = C * C + D * D
  let param = -1

  if (lenSq !== 0) {
    param = dot / lenSq
  }

  let xx, yy

  if (param < 0) {
    xx = x1
    yy = y1
  } else if (param > 1) {
    xx = x2
    yy = y2
  } else {
    xx = x1 + param * C
    yy = y1 + param * D
  }

  const dx = x - xx
  const dy = y - yy
  return Math.sqrt(dx * dx + dy * dy)
}

// 更新节点属性
const handleNodePropertyChange = (key?: string) => {
  if (!lf.value || !selectedNode.value) return
  
  // 更新节点属性
  lf.value.setProperties(selectedNode.value.id, {
    ...selectedNode.value.properties
  })

  // 如果是名称变更，或者下载类节点进度变更，更新节点文本
  const isProgressDownload =
    selectedNode.value.type === 'video-download' ||
    selectedNode.value.type === 'download-file'
  if (key === 'name' || key === 'properties' || isProgressDownload) {
    const defaultName =
      selectedNode.value.type === 'video-download'
        ? '视频下载'
        : selectedNode.value.type === 'download-file'
          ? '下载文件'
          : ''
    const name = selectedNode.value.properties.name || defaultName
    const progress = selectedNode.value.properties.progress

    let newText = name
    if (isProgressDownload && progress !== undefined && progress > 0 && progress < 100) {
      const baseName = name.split('(')[0].trim()
      newText = `${baseName} (${Math.floor(progress)}%)`
    }

    lf.value.updateText(selectedNode.value.id, newText)
  }
}

// 撤销
const handleUndo = () => {
  if (!lf.value) return
  if (customNodeCount.value > 0) {
    const graphData = lf.value.getGraphData()
    const nodes = graphData.nodes || []
    const lastCustomNode = [...nodes].reverse().find(n => n.type !== 'start' && n.type !== 'end')
    if (lastCustomNode) {
      lf.value.deleteNode(lastCustomNode.id)
      customNodeCount.value--
    }
  }
  // customNodeCount为0时，不做任何操作
}

// 重做
const handleRedo = () => {
  if (!lf.value) return
  lf.value.redo()
  // 不再自动确保初始流程节点
}

// 检查两个节点之间是否有路径
const checkPath = (startId: string, endId: string, edges: any[]): boolean => {
  const visited = new Set<string>()
  const queue = [startId]
  
  while (queue.length > 0) {
    const currentId = queue.shift()!
    
    if (currentId === endId) {
      return true
    }
    
    if (visited.has(currentId)) {
      continue
    }
    
    visited.add(currentId)
    
    // 找到所有从当前节点出发的边
    const outgoingEdges = edges.filter((e: any) => e.sourceNodeId === currentId)
    for (const edge of outgoingEdges) {
      if (!visited.has(edge.targetNodeId)) {
        queue.push(edge.targetNodeId)
      }
    }
  }
  
  return false
}

// 保证画布上始终有开始节点、结束节点和它们之间的连接线
const ensureInitialFlow = () => {
  if (!lf.value) return
  const graphData = lf.value.getGraphData()
  let nodes = graphData.nodes || []
  let edges = graphData.edges || []

  // 查找开始节点和结束节点
  let startNode = nodes.find((n: any) => n.type === 'start')
  let endNode = nodes.find((n: any) => n.type === 'end')

  // 如果没有开始节点，添加一个
  if (!startNode) {
    startNode = lf.value.addNode({
      type: 'start',
      x: 400,
      y: 150,
      text: '开始',
      properties: { 
        nodeType: 'start',
        name: '开始'
      }
    })
  }
  
  // 如果没有结束节点，添加一个
  if (!endNode) {
    endNode = lf.value.addNode({
      type: 'end',
      x: 400,
      y: 250,
      text: '结束',
      properties: { 
        nodeType: 'end',
        name: '结束'
      }
    })
  }

  // 确保开始和结束节点之间有连接线
  const hasDirectEdge = edges.some((e: any) => 
    e.sourceNodeId === startNode.id && e.targetNodeId === endNode.id
  )
  
  if (!hasDirectEdge && startNode && endNode) {
    lf.value.addEdge({
      type: 'polyline',
      sourceNodeId: startNode.id,
      targetNodeId: endNode.id,
      properties: {}
    })
  }
}

// 保存流程
const handleSave = async () => {
  if (!lf.value) return
  
  try {
    // 获取流程数据
    const data = lf.value.getGraphData()
    
    // 如果没有流程名称，提示用户输入
    if (!flowName.value) {
      const { value } = await ElMessageBox.prompt('请输入流程名称', '保存流程', {
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        inputValidator: (value) => !!value.trim(),
        inputErrorMessage: '流程名称不能为空'
      })
      flowName.value = value
    }
    
    // 保存到数据库
    const result = await window.electronAPI.invoke('save-configuration', flowName.value, JSON.stringify(data))
    
    if (result && result.success) {
      ElMessage.success('保存成功')
    } else {
      throw new Error(result?.error || '保存失败')
    }
  } catch (error: any) {
    if (error.message !== 'cancel') {
      ElMessage.error(`保存失败: ${error.message}`)
    }
  }
}

// 运行流程
const handleRun = async () => {
  if (!lf.value) return
  
  try {
    // 检查许可证是否允许执行任务 - 暂时注释掉
    // const { licenseService } = await import('@/services/license-service')
    // const canExecute = licenseService.canExecuteTask()
    
    // if (!canExecute.allowed) {
    //   ElMessage.error(canExecute.message || '无法运行流程')
    //   return
    // }
    
    const data = lf.value.getGraphData()
    
    // 检查节点数量限制 - 暂时注释掉
    // const nodeCount = data.nodes.length
    // const canUseNodes = licenseService.canUseNodes(nodeCount)
    
    // if (!canUseNodes.allowed) {
    //   ElMessage.error(canUseNodes.message || '节点数量超出限制')
    //   return
    // }
    
    await flowExecutor.start(data.nodes, data.edges)
    
    // 记录任务执行 - 暂时注释掉
    // licenseService.recordExecution()
  } catch (error: any) {
    ElMessage.error(`运行出错: ${error.message}`)
  }
}

// 停止流程
const handleStop = async () => {
  await flowExecutor.stop()
}

// 视图控制方法
const handleZoomIn = () => {
  if (!lf.value) return
  lf.value.zoom(lf.value.getTransform().SCALE_X * 1.1)
}

const handleZoomOut = () => {
  if (!lf.value) return
  lf.value.zoom(lf.value.getTransform().SCALE_X * 0.9)
}

const handleFitView = () => {
  if (!lf.value) return
  lf.value.resetZoom()
  lf.value.translateCenter()
}

// 生命周期钩子
onMounted(async () => {
  compactMediaQuery.addEventListener('change', handleCompactChange)
  await nextTick();
  await initLogicFlow();
  
  // 检查是否有任务ID参数，如果有则加载该任务
  const taskId = route.query.id
  if (taskId) {
    await loadFlowFromDatabase(Number(taskId))
  }
  
  if (flowContainer.value) {
    flowContainer.value.addEventListener('dragover', handleDragOver)
    flowContainer.value.addEventListener('drop', handleDrop)
  }

  // 点击画布外区域关闭节点右键菜单
  document.addEventListener('click', closeNodeContextMenu)

  // 监听节点进度
   if (window.electronAPI) {
     window.electronAPI.on('node:progress', (_event: any, { nodeId, progress, status }: any) => {
       if (!lf.value) return
       
       console.log(`[Progress] Node ${nodeId}: ${progress}% - ${status}`)
       
       // 尝试获取节点模型
       const nodeModel = lf.value.getNodeModelById(nodeId)
       
       if (nodeModel) {
         // 更新节点属性
         // setProperties 会触发 LogicFlow 内部的状态更新和重绘
         lf.value.setProperties(nodeId, {
           progress,
           status
         })
         
        // 更新节点文本显示进度
        const nodeType = nodeModel.properties.nodeType || (nodeModel as any).type
        const defaultName =
          nodeType === 'download-file' ? '下载文件' : '视频下载'
        const originalName = nodeModel.properties.name || defaultName
        const baseName = originalName.split('(')[0].trim()
        const newText = progress >= 100 ? baseName : `${baseName} (${Math.floor(progress)}%)`
         
         lf.value.updateText(nodeId, newText)
       }
     })
   }
});

onUnmounted(() => {
  compactMediaQuery.removeEventListener('change', handleCompactChange)
  // 清理状态
  isDragging.value = false
  highlightDots.value = []
  
  if (lf.value) {
    // lf.value.destroy();
  }
  if (flowContainer.value) {
    flowContainer.value.removeEventListener('dragover', handleDragOver)
    flowContainer.value.removeEventListener('drop', handleDrop)
  }
  document.removeEventListener('click', closeNodeContextMenu)
});

// 处理智能录制流程生成
const handleRecorderFlow = (nodes: any[]) => {
  handleGenerateFlow(nodes, 'recorder');
}

// 处理流程生成（默认来自 AI 助手）
const handleGenerateFlow = (nodes: any[], source: 'ai' | 'recorder' = 'ai') => {
  if (!lf.value) {
    console.error('LogicFlow实例未初始化，无法生成流程');
    ElMessage.error('设计器未准备好，请刷新页面重试');
    return;
  }

  if (!Array.isArray(nodes) || nodes.length === 0) {
    ElMessage.error('没有可生成的流程节点');
    return;
  }
  
  try {
    console.log('设计器收到节点数据，节点数:', nodes.length);
    
    // 清空当前画布 - 使用正确的API
    if (typeof lf.value.clearData !== 'function') {
      console.log('使用替代方法清空画布');
      const graphData = lf.value.getGraphData();
      // 删除所有节点
      if (graphData.nodes) {
        graphData.nodes.forEach((node: any) => {
          lf.value?.deleteNode(node.id);
        });
      }
    } else {
      lf.value.clearData();
    }
    
    // 添加所有节点
    for (const node of nodes) {
      console.log('添加节点:', node.type, node.id);
      lf.value.addNode(node);
    }
    
    // 创建连接线 - 仅连接顶层节点，控制流子节点通过 parentId 归属父节点
    const topLevelNodes = nodes.filter(
      (node: any) => !node?.properties?.parentId && node.type !== 'start' && node.type !== 'end'
    )
    const startNode = nodes.find((node: any) => node.type === 'start')
    const endNode = nodes.find((node: any) => node.type === 'end')
    const chain = [startNode, ...topLevelNodes, endNode].filter(Boolean)
    for (let i = 0; i < chain.length - 1; i++) {
      lf.value.addEdge({
        type: 'polyline',
        sourceNodeId: chain[i].id,
        targetNodeId: chain[i + 1].id,
        properties: {}
      })
    }
    
    // 自动适应视图 - 使用正确的API
    if (typeof lf.value.fitView !== 'function') {
      console.log('使用替代方法适应视图');
      lf.value.resetTransform && lf.value.resetTransform();
      lf.value.focusOn && lf.value.focusOn();
    } else {
      lf.value.fitView();
    }
    
    ElMessage.success(
      source === 'recorder'
        ? '智能录制流程已生成'
        : `AI 流程已生成，共 ${nodes.length} 个节点`
    );
  } catch (error) {
    console.error('生成流程失败:', error);
    ElMessage.error(`生成流程失败: ${(error as Error).message}`);
  }
}

// 从数据库加载流程
const loadFlowFromDatabase = async (id: number) => {
  if (!lf.value) return
  
  try {
    statusText.value = '正在加载流程...'
    
    // 从数据库获取流程配置
    const result = await window.electronAPI.invoke('get-configuration', id)
    
    if (result && result.success && result.data) {
      // 设置流程名称
      flowName.value = result.data.name
      
      // 解析流程数据
      const flowData = JSON.parse(result.data.content)
      
      // 清空当前画布 - 使用正确的API
      if (typeof lf.value.clearData !== 'function') {
        console.log('使用替代方法清空画布');
        const graphData = lf.value.getGraphData();
        // 删除所有节点
        if (graphData.nodes) {
          graphData.nodes.forEach((node: any) => {
            lf.value?.deleteNode(node.id);
          });
        }
      } else {
        lf.value.clearData()
      }
      
      // 加载流程数据
      if (typeof lf.value.render === 'function') {
        lf.value.render(flowData)
      } else {
        console.error('无法加载流程数据：LogicFlow实例缺少render方法');
        throw new Error('无法加载流程数据');
      }
      
      statusText.value = `已加载流程: ${flowName.value}`
      ElMessage.success('流程加载成功')
    } else {
      throw new Error(result?.error || '加载失败')
    }
  } catch (error: any) {
    statusText.value = '加载流程失败'
    ElMessage.error(`加载流程失败: ${error.message}`)
  }
}

// 删除事件监听已统一放入 registerEvents()，保证在 lf 初始化后注册
</script>

<style lang="postcss" scoped>
.designer-shell {
  background:
    radial-gradient(900px 520px at 15% 0%, rgba(64, 158, 255, 0.16), transparent 55%),
    radial-gradient(800px 480px at 100% 10%, rgba(103, 194, 58, 0.10), transparent 55%),
    var(--background-color);
}

.designer-topbar {
  @apply p-2 flex items-center space-x-2 border-b relative;
  z-index: var(--z-header);
  background: linear-gradient(180deg, var(--surface-color), rgba(255, 255, 255, 0.55));
  border-bottom: 1px solid var(--border-color-light);
  backdrop-filter: blur(12px);
  height: 56px;
  overflow: hidden;
}

.designer-topbar__inner {
  flex-wrap: nowrap;
}

.designer-title {
  @apply flex flex-col;
  line-height: 1.1;
}

.designer-title__label {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-color);
  letter-spacing: 0.2px;
  white-space: nowrap;
  flex-shrink: 0;
}

.designer-title__hint {
  margin-top: 3px;
  font-size: 11px;
  color: var(--text-color-secondary);
}

.designer-title__sep {
  width: 1px;
  height: 26px;
  background: var(--border-color-light);
}

.designer-name {
  width: 260px;
}

.designer-cta {
  border-radius: 12px;
}

.dark .designer-topbar {
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.70), rgba(15, 23, 42, 0.46));
}

.designer-topbar-grid {
  opacity: 0.16;
  background-image: var(--grid-dot);
  background-size: 18px 18px;
}

.designer-statusbar {
  @apply flex items-center h-8 border-t;
  background: var(--surface-muted);
  border-top: 1px solid var(--border-color-light);
  backdrop-filter: blur(12px);
}

.designer-body {
  min-height: 0;
  overflow-x: auto;
}

.designer-container {
  @apply h-full flex flex-col;
  --header-height: 64px;
  --footer-height: 32px;
  --toolbar-height: 56px;
}

.component-item {
  @apply flex items-center cursor-move select-none;
  gap: 10px;
  padding: 10px 10px;
  border-radius: 14px;
  border: 1px solid var(--border-color-light);
  background: rgba(255, 255, 255, 0.35);
  transition: transform 0.12s ease, background-color 0.12s ease, box-shadow 0.12s ease;
}

.dark .component-item {
  background: rgba(15, 23, 42, 0.22);
}

.component-item:hover {
  transform: translateY(-1px);
  box-shadow: var(--shadow-tight);
  background: rgba(64, 158, 255, 0.08);
}

.component-item:active {
  transform: translateY(0px);
}

.component-item__icon {
  width: 34px;
  height: 34px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(64, 158, 255, 0.22);
  background: linear-gradient(180deg, rgba(64, 158, 255, 0.18), rgba(64, 158, 255, 0.05));
}

.component-item__meta {
  min-width: 0;
  flex: 1;
}

.component-item__name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-color);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.component-item__type {
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-color-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.custom-node {
  @apply flex items-center space-x-2 p-2 bg-white dark:bg-gray-800 rounded border dark:border-gray-700;
}

:deep(.lf-element-selected) .custom-node {
  @apply ring-2 ring-blue-500;
}

:deep(.el-collapse) {
  @apply border-0;
}

:deep(.el-collapse-item__header) {
  @apply bg-transparent border-0 font-medium;
}

:deep(.el-collapse-item__content) {
  @apply p-0 border-0;
}

.bg-grid {
  background-image: radial-gradient(#e5e7eb 1px, transparent 1px);
  background-size: 24px 24px;
}

/* 左侧工具箱 */
.left-toolbox {
  @apply border-r flex flex-col transition-all duration-300;
  background: var(--surface-color);
  border-right: 1px solid var(--border-color-light);
  backdrop-filter: blur(14px);
  min-height: 0;

  .toolbox-header {
    @apply border-b flex items-center justify-between;
    border-bottom-color: var(--border-color-light);
    height: 56px;
    padding: 10px 12px;
  }

  .toolbox-content {
    @apply flex-1 overflow-y-auto;
    min-height: 0;
    overscroll-behavior: contain;
  }
}

.left-toolbox--collapsed .toolbox-header {
  justify-content: center;
  padding: 10px 0;
}

/* 右侧属性面板 */
.properties-panel {
  @apply border-l flex flex-col shadow-2xl relative overflow-hidden;
  z-index: var(--z-panel);
  background: var(--surface-color);
  border-left: 1px solid var(--border-color-light);
  backdrop-filter: blur(16px);
  transition: width 0.3s ease-in-out;
  min-height: 0;

  .panel-header {
    @apply border-b flex items-center justify-between;
    border-bottom-color: var(--border-color-light);
    height: 56px;
    padding: 10px 12px;
  }

  .panel-content {
    @apply flex-1 overflow-y-auto;
    min-height: 0;
  }
}

.properties-panel--collapsed .panel-header {
  justify-content: center;
  padding: 10px 0;
}

.properties-panel--collapsed .panel-header__left,
.properties-panel--collapsed .panel-content,
.properties-panel--collapsed .panel-empty {
  display: none;
}

.properties-panel--collapsed .panel-header__right {
  width: 100%;
  justify-content: center;
}

.panel-header__left {
  min-width: 0;
}

.panel-title {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.2px;
  color: var(--text-color);
}

.panel-sub {
  margin-top: 3px;
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
}

.panel-sub__name {
  font-size: 12px;
  color: var(--text-color);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 220px;
}

.panel-sub__type {
  font-size: 11px;
  color: var(--text-color-secondary);
  border: 1px solid var(--border-color-light);
  border-radius: 999px;
  padding: 2px 8px;
  background: var(--surface-muted);
}

.panel-sub__muted {
  font-size: 12px;
  color: var(--text-color-secondary);
}

.panel-header__right {
  display: flex;
  align-items: center;
  gap: 2px;
}

.panel-empty {
  height: calc(100% - 56px);
}

.panel-empty__card {
  border: 1px dashed var(--border-color);
  border-radius: 16px;
  padding: 14px;
  background: rgba(255, 255, 255, 0.28);
}

.dark .panel-empty__card {
  background: rgba(15, 23, 42, 0.18);
}

.panel-empty__title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-color);
}

.panel-empty__desc {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-color-secondary);
  line-height: 1.45;
}

.panel-empty__actions {
  margin-top: 12px;
  display: flex;
  gap: 8px;
}

/* 中间画布区域 */
.designer-canvas {
  @apply flex-1 relative;
  min-height: 0;
  min-width: 500px;
  overflow: hidden;

  .canvas-container {
    @apply w-full h-full;
    border-radius: 16px;
    background: rgba(255, 255, 255, 0.35);
    border: 1px solid var(--border-color-light);
    box-shadow: var(--shadow-soft);
  }
}

/* 隐藏 LogicFlow 浮动工具条，保留顶栏为唯一入口 */
:deep(.designer-canvas .lf-control) {
  display: none;
}

@media (max-width: 1100px) {
  .designer-title__hint {
    display: none;
  }
  .designer-name {
    width: 140px;
  }
}

.dark .designer-canvas .canvas-container {
  background: rgba(15, 23, 42, 0.28);
}

:deep(.el-form-item__label) {
  color: var(--text-color-secondary);
}

:deep(.el-input__wrapper),
:deep(.el-textarea__inner) {
  border-radius: 12px;
}

/* 底部状态栏样式 */
.status-bar {
  @apply h-8 border-t flex items-center bg-gray-50;
  
  .status-text {
    @apply text-sm text-gray-500;
  }
}

.panel-sub__disabled {
  font-size: 11px;
  color: #e6a23c;
  border: 1px solid rgba(230, 162, 60, 0.4);
  border-radius: 999px;
  padding: 2px 8px;
  background: rgba(230, 162, 60, 0.12);
  white-space: nowrap;
}

/* 节点右键菜单 */
.node-context-menu {
  position: absolute;
  z-index: var(--z-context-menu);
  min-width: 150px;
  padding: 6px;
  border-radius: 10px;
  border: 1px solid var(--border-color-light);
  background: var(--surface-color);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
}

.node-context-menu__title {
  font-size: 11px;
  color: var(--text-color-secondary);
  padding: 4px 10px 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 180px;
}

.node-context-menu__item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-color);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.node-context-menu__item:hover:not(:disabled) {
  background: rgba(64, 158, 255, 0.12);
}

.node-context-menu__item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.node-context-menu__item--danger:hover:not(:disabled) {
  background: rgba(245, 108, 108, 0.14);
  color: #f56c6c;
}

.node-context-menu__divider {
  height: 1px;
  margin: 4px 0;
  background: var(--border-color-light);
}
</style>
