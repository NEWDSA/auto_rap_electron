import type { DefineComponent } from 'vue'
import { RectNodeModel } from '@logicflow/core'

// 扩展 RectNodeModel 的类型定义
declare module '@logicflow/core' {
  interface RectNodeModel {
    width: number;
    height: number;
    radius: number;
    fill: string;
    stroke: string;
    strokeWidth: number;
    text: {
      value: string;
      x: number;
      y: number;
      fontSize: number;
      color: string;
      textAlign: string;
      textBaseline: string;
    };
    getNodeStyle(): Record<string, any>;
    getTextStyle(): Record<string, any>;
  }

  interface BezierEdgeModel {
    strokeWidth: number;
    getEdgeStyle(): Record<string, any>;
  }
}

// 扩展 RectNodeModel 的属性
export interface CustomNodeModelProperties extends RectNodeModel {
  width: number
  height: number
  radius: number
  fill: string
  stroke: string
  strokeWidth: number
  text: {
    value: string
    x: number
    y: number
    fontSize: number
    color: string
    textAlign: string
    textBaseline: string
  }
}

export interface NodeConfig {
  type: string
  name: string
  icon: string
}

export interface NodeProperties {
  name?: string
  nodeType?: string
  parentId?: string
  branchType?: 'true' | 'false'
  /** 节点是否启用：默认 true；false 时执行阶段跳过该节点并继续下游 */
  enabled?: boolean

  // 通用操作类型（各节点按自身语义使用）
  actionType?: string

  // 浏览器节点属性
  browserActionType?: 'goto' | 'click' | 'back' | 'forward' | 'reload' | 'refresh' | 'close' | 'maximize' | 'minimize'
  url?: string
  waitForLoad?: boolean
  timeout?: number
  width?: number
  height?: number
  headless?: boolean
  incognito?: boolean
  userAgent?: string
  sessionName?: string
  clickSelector?: string

  // 桌面节点属性
  desktopButton?: 'left' | 'right' | 'middle'
  button?: 'left' | 'right' | 'middle'
  clickCount?: number
  scrollDirection?: 'up' | 'down' | 'left' | 'right'
  scrollAmount?: number
  delay?: number
  /** 桌面节点坐标基准：physical=屏幕物理像素（录制生成，与截图一致），缺省=存量旧节点保持原样 */
  coordinateSpace?: 'physical' | 'logical'
  /** @deprecated 历史录制节点字段，不再用于坐标换算 */
  dpiScale?: number
  /** @deprecated 历史录制节点字段：误乘 dpiScale 的版本中保存的真实物理像素，仅用于兼容回放 */
  logicalX?: number
  /** @deprecated 历史录制节点字段：同上 */
  logicalY?: number

  // UIA（UI Automation）控件定位字段（录制时由 UIA 反查回填，回放时优先使用）
  /** 是否成功反查到 UIA 控件 */
  hasUiaLocator?: boolean
  /** UIA 控件类型短标识：button / edit / menuitem / checkbox / combobox 等 */
  uiaControlType?: string
  /** UIA 控件 Name（按钮上显示的文字） */
  uiaName?: string
  /** UIA 控件 AutomationId（最稳定的定位标识） */
  uiaAutomationId?: string
  /** 所属顶层窗口的标题 */
  uiaWindowTitle?: string
  /** 控件类名（如 Start / Button），用于避免同名控件误匹配 */
  uiaClassName?: string
  /** 所属顶层窗口类名（如 Shell_TrayWnd），用于在所属窗口内精确查找 */
  uiaWindowClassName?: string
  /** 点击位置在录制时控件包围矩形内的横向比例（0~1），用于窗口移动后的当前位置回放 */
  uiaRelativeX?: number
  /** 点击位置在录制时控件包围矩形内的纵向比例（0~1） */
  uiaRelativeY?: number

  // 鼠标和滚动节点属性
  mouseActionType?: 'moveToElement' | 'moveToPosition' | 'scrollToElement' | 'scrollToPosition' | 'scrollToTop' | 'scrollToBottom'
  x?: number
  y?: number

  // 点击节点属性
  selector?: string
  selectorType?: 'css' | 'xpath' | 'id' | 'class' | 'name'
  iframeSelector?: string // 当元素在 iframe 内时，这个字段存 iframe 的选择器
  waitAfterClick?: boolean
  clickTimeout?: number

  // 滚动节点属性
  smooth?: boolean
  waitForScroll?: boolean

  // 等待节点属性
  waitType?: 'timeout' | 'visible' | 'hidden' | 'exists' | 'clickable'
  reverse?: boolean

  // 输入节点属性
  text?: string
  clearFirst?: boolean
  simulateTyping?: boolean
  typingDelay?: number
  waitAfterInput?: boolean
  waitTimeout?: number

  // 键盘节点属性
  keyboardActionType?: 'press' | 'combination' | 'type'
  key?: string
  modifiers?: string[]

  // 提取节点属性
  extractType?: 'text' | 'attribute' | 'html' | 'table' | 'list'
  attributeName?: string
  customAttributeName?: string
  customDataAttribute?: string
  variableName?: string
  headerSelector?: string
  rowSelector?: string
  cellSelector?: string
  hasHeader?: boolean
  extractInnerHTML?: boolean
  trimContent?: boolean
  enableFilter?: boolean
  filterType?: string
  filterValue?: string
  filterCaseInsensitive?: boolean
  filterNumeric?: boolean
  waitForVisible?: boolean

  description?: string

  // 条件判断节点属性
  condition?: string
  value?: string

  // 循环节点属性
  loopType?: 'count' | 'condition' | 'elements'
  count?: number

  // 截图节点属性
  screenshotType?: 'fullPage' | 'viewport' | 'element'
  path?: string
  quality?: number
  omitBackground?: boolean

  // 导出相关属性
  exportType?: 'excel' | 'csv' | 'json' | 'docx' | 'pdf' | 'image' | 'txt'
  fileName?: string
  dataSource?: 'variable' | 'extract'
  sheetName?: string
  delimiter?: string
  includeHeaders?: boolean
  encoding?: string
  exportEncoding?: string
  saveMode?: 'auto' | 'select'
  savePath?: string
  title?: string
  pageSize?: 'A4' | 'A3' | 'Letter'
  imageFormat?: 'png' | 'jpeg'

  // 验证码识别节点属性
  provider?: 'baidu' | 'tencent' | 'aliyun' | 'youdao' | 'jfbym' | 'ttshitu' | 'custom'
  apiKey?: string
  secretKey?: string
  apiUrl?: string
  captchaSource?: 'screenshot' | 'element' | 'upload'
  captchaSelector?: string
  captchaType?: string
  resultVariable?: string
  inputSelector?: string
  autoInput?: boolean
  retryCount?: number
  onFailure?: 'stop' | 'continue' | 'manual'
  saveImage?: boolean
  imagePath?: string

  // 电源控制相关属性
  action?: 'lock' | 'sleep' | 'restart' | 'shutdown'
  force?: boolean

  // 文件读取相关属性
  filePath?: string
  fileType?: 'pdf' | 'txt' | 'doc' | 'docx' | 'auto'
  fileEncoding?: 'utf8' | 'gbk' | 'gb2312' | 'auto'
  outputVariable?: string
  includeMetadata?: boolean
  extractImages?: boolean
  extractTables?: boolean

  // 语音合成相关属性
  voiceText?: string
  voice?: string
  speed?: number
  pitch?: number
  volume?: number
  language?: string
  voiceType?: 'system' | 'online' | 'custom'
  outputFile?: string
  playImmediately?: boolean

  // 视频下载相关属性
  downloadDanmaku?: boolean
  downloadSubtitle?: boolean
  downloadThumbnail?: boolean
  cookie?: string
  progress?: number

  // 视频转换相关属性
  inputPath?: string
  outputFormat?: string
  outputDir?: string
  outputPath?: string
  /** video-convert 使用 boolean；download-file 使用 'rename' | 'overwrite' | 'skip' */
  overwrite?: boolean | 'rename' | 'overwrite' | 'skip'

  // 获取图片地址节点属性（collect-images，对齐影刀「获取相似元素列表」）
  /** 图片地址提取属性：auto 自动识别 src/data-src/background-image，其余为指定属性（复用 selector / outputVariable / timeout） */
  attr?: 'auto' | 'src' | 'data-src' | 'background-image'
  /** 相对地址补全基准 URL，留空默认使用当前页 URL */
  baseUrl?: string
  /** 是否对采集到的图片地址去重 */
  dedupe?: boolean

  // 下载文件节点属性（download-file，对齐影刀「下载文件」）
  /** 下载方式：url 直接下载链接，click 点击元素触发浏览器下载（复用 url / selector / fileName / clickTimeout / outputVariable） */
  downloadMode?: 'url' | 'click'
  /** 保存目录（必填） */
  saveDir?: string
  /** 是否等待下载完成 */
  waitComplete?: boolean
  /** 是否复用当前浏览器会话（Cookie/登录态） */
  reuseSession?: boolean

  // 邮件相关属性
  host?: string
  port?: number
  secure?: boolean
  user?: string
  pass?: string
  from?: string
  to?: string
  subject?: string
  html?: string

  // 大模型节点属性（apiUrl / apiKey / outputVariable / outputFormat 复用上方已有字段）
  inputSource?: 'variable' | 'lastExtract' | 'text'
  inputVariable?: string
  inputText?: string
  systemPrompt?: string
  userPrompt?: string
  model?: string
  requestFormat?: 'openai' | 'claude' | 'custom'
  customHeaders?: string
  requestTemplate?: string
  responsePath?: string
  temperature?: number
  maxTokens?: number
  syncLastExtract?: boolean

  [key: string]: any
}

export interface FlowNode {
  id: string
  type: 'start' | 'end' | 'browser' | 'click' | 'input' | 'extract' | 'keyboard' | 'mouse' | 'wait' | 'screenshot' | 'switch' | 'loop' | 'scroll' | 'export' | 'captcha' | 'power' | 'fileReader' | 'voice' | 'video-download' | 'video-convert' | 'email' | 'desktop' | 'llm' | 'collect-images' | 'download-file'
  x: number
  y: number
  text: string
  properties: NodeProperties
}

/** 流程连线（用于按连线拓扑顺序执行节点） */
export interface FlowEdge {
  id?: string
  sourceNodeId: string
  targetNodeId: string
  [key: string]: any
}

export interface NodeConfigProps {
  node: FlowNode
  onUpdate?: (key: string) => void
}

export type NodeConfigComponent = DefineComponent<NodeConfigProps>

export interface LogicFlowEvents {
  'element:click': (data: { data: FlowNode }) => void
  'blank:click': () => void
  'history:change': (data: { undoAble: boolean; redoAble: boolean }) => void
}

export interface LogicFlowApi {
  render: () => void
  destroy: () => void
  dispose: () => void
  on: (event: string, callback: Function) => void
  off: (event: string) => void
  register: (config: any) => void
  setProperties: (id: string, properties: any) => void
  addNode: (config: any) => any
  addEdge: (config: any) => any
  getGraphData: () => any
  extension: {
    miniMap: {
      init: (config: any) => void
    }
  }
}

export interface BaseNodeData {
  id: string
  type: string
  x: number
  y: number
  properties: NodeProperties
}

export interface BaseEdgeData {
  id: string
  type: string
  sourceNodeId: string
  targetNodeId: string
  text?: string
  properties: Record<string, any>
}

export interface EdgeProperties {
  name?: string
  description?: string
  text?: string
}

export class CustomNodeModel extends RectNodeModel {
  getNodeStyle() {
    const style = super.getNodeStyle()
    return {
      ...style,
      strokeWidth: 1
    }
  }
} 
