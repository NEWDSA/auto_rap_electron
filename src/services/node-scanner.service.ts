/**
 * 节点扫描服务
 * 自动从Vue组件中提取节点属性信息
 */

import type { NodeTypeInfo, NodeParameter } from './node-registry.service'

/**
 * 节点扫描器
 */
export class NodeScannerService {
  private static instance: NodeScannerService

  private constructor() {}

  static getInstance(): NodeScannerService {
    if (!NodeScannerService.instance) {
      NodeScannerService.instance = new NodeScannerService()
    }
    return NodeScannerService.instance
  }

  /**
   * 扫描所有节点配置并生成详细信息
   */
  scanAllNodes(): NodeTypeInfo[] {
    return [
      this.scanBrowserNode(),
      this.scanClickNode(),
      this.scanInputNode(),
      this.scanExtractNode(),
      this.scanWaitNode(),
      this.scanScreenshotNode(),
      this.scanScrollNode(),
      this.scanKeyboardNode(),
      this.scanMouseNode(),
      this.scanDesktopNode(),
      this.scanConditionNode(),
      this.scanLoopNode(),
      this.scanExportNode(),
      this.scanCaptchaNode(),
      this.scanPowerNode(),
      this.scanFileReaderNode(),
      this.scanVoiceNode(),
      this.scanVideoDownloadNode(),
      this.scanVideoConvertNode(),
      this.scanEmailNode(),
      this.scanLLMNode(),
      this.scanCollectImagesNode(),
      this.scanDownloadFileNode(),
    ]
  }

  /**
   * 扫描浏览器节点
   */
  private scanBrowserNode(): NodeTypeInfo {
    return {
      type: 'browser',
      name: '浏览器操作',
      description: '控制浏览器的各种操作，包括导航、点击元素、刷新、前进/后退和窗口管理',
      category: '浏览器控制',
      parameters: [
        {
          name: 'actionType',
          type: 'select',
          description: '浏览器操作类型',
          required: true,
          options: ['goto', 'click', 'reload', 'back', 'forward', 'close', 'maximize', 'minimize'],
          defaultValue: 'goto',
        },
        {
          name: 'url',
          type: 'string',
          description: '目标URL地址（当操作类型为goto时必需）',
        },
        {
          name: 'clickSelector',
          type: 'string',
          description: '要点击的元素选择器（当操作类型为click时使用）',
        },
        {
          name: 'waitForLoad',
          type: 'boolean',
          description: '是否等待页面加载完成',
          defaultValue: true,
        },
        {
          name: 'timeout',
          type: 'number',
          description: '页面加载超时时间（秒）',
          defaultValue: 30,
        },
        {
          name: 'width',
          type: 'number',
          description: '浏览器窗口宽度（像素）',
          defaultValue: 1280,
        },
        {
          name: 'height',
          type: 'number',
          description: '浏览器窗口高度（像素）',
          defaultValue: 800,
        },
        {
          name: 'headless',
          type: 'boolean',
          description: '是否以无头模式运行浏览器',
          defaultValue: false,
        },
        {
          name: 'incognito',
          type: 'boolean',
          description: '是否使用隐身模式',
          defaultValue: false,
        },
        {
          name: 'userAgent',
          type: 'string',
          description: '自定义User-Agent字符串',
        },
        {
          name: 'sessionName',
          type: 'string',
          description: '保存/复用登录状态的会话名称',
        },
        {
          name: 'waitAfterClick',
          type: 'boolean',
          description: '点击元素后是否等待页面加载',
          defaultValue: true,
        },
        {
          name: 'clickTimeout',
          type: 'number',
          description: '点击后等待超时时间（秒）',
          defaultValue: 5,
        },
      ],
    }
  }

  /**
   * 扫描点击节点
   */
  private scanClickNode(): NodeTypeInfo {
    return {
      type: 'click',
      name: '点击元素',
      description: '点击页面上的指定元素，支持多种选择器和等待设置',
      category: '交互操作',
      parameters: [
        {
          name: 'selectorType',
          type: 'select',
          description: '元素选择器类型',
          required: true,
          options: ['css', 'xpath', 'id', 'class', 'name'],
          defaultValue: 'css',
        },
        {
          name: 'selector',
          type: 'string',
          description: '元素选择器表达式，用于定位要点击的元素',
          required: true,
        },
        {
          name: 'iframeSelector',
          type: 'string',
          description: '元素所在 iframe 的选择器（可选）',
        },
        {
          name: 'waitAfterClick',
          type: 'boolean',
          description: '点击后是否等待页面加载',
          defaultValue: false,
        },
        {
          name: 'clickTimeout',
          type: 'number',
          description: '点击后等待超时时间（秒）',
          defaultValue: 30,
        },
      ],
    }
  }

  /**
   * 扫描输入节点
   */
  private scanInputNode(): NodeTypeInfo {
    return {
      type: 'input',
      name: '输入文本',
      description: '在指定的输入框中输入文本内容，支持多种选择器类型和输入模式',
      category: '交互操作',
      parameters: [
        {
          name: 'selectorType',
          type: 'select',
          description: '元素选择器类型',
          required: true,
          options: ['css', 'xpath', 'id', 'class', 'name'],
          defaultValue: 'css',
        },
        {
          name: 'selector',
          type: 'string',
          description: '元素选择器表达式，用于定位输入框',
          required: true,
        },
        {
          name: 'iframeSelector',
          type: 'string',
          description: '元素所在 iframe 的选择器（可选）',
        },
        {
          name: 'text',
          type: 'textarea',
          description: '要输入的文本内容',
          required: true,
        },
        {
          name: 'clearFirst',
          type: 'boolean',
          description: '输入前是否清除原有内容',
          defaultValue: true,
        },
        {
          name: 'simulateTyping',
          type: 'boolean',
          description: '是否模拟真实的打字过程',
          defaultValue: true,
        },
        {
          name: 'typingDelay',
          type: 'number',
          description: '模拟打字时每个字符的延迟时间（毫秒），范围50-1000',
          defaultValue: 100,
        },
        {
          name: 'waitAfterInput',
          type: 'boolean',
          description: '输入完成后是否等待',
          defaultValue: false,
        },
        {
          name: 'waitTimeout',
          type: 'number',
          description: '输入后等待时间（秒），范围1-60',
          defaultValue: 5,
        },
      ],
    }
  }

  /**
   * 扫描提取节点
   */
  private scanExtractNode(): NodeTypeInfo {
    return {
      type: 'extract',
      name: '提取数据',
      description: '从页面中提取文本、属性、HTML、表格或列表等数据',
      category: '数据操作',
      parameters: [
        {
          name: 'extractType',
          type: 'select',
          description: '提取数据的类型',
          required: true,
          options: ['text', 'attribute', 'html', 'table', 'list'],
          defaultValue: 'text',
        },
        {
          name: 'selectorType',
          type: 'select',
          description: '元素选择器类型',
          options: ['css', 'xpath', 'id', 'class', 'name'],
          defaultValue: 'css',
        },
        {
          name: 'selector',
          type: 'string',
          description: '元素选择器表达式',
          required: true,
        },
        {
          name: 'attributeName',
          type: 'string',
          description: '要提取的属性名称（当提取类型为attribute时），如 href、src、title',
          defaultValue: 'text',
        },
        {
          name: 'customAttributeName',
          type: 'string',
          description: '自定义属性名（可选）',
        },
        {
          name: 'customDataAttribute',
          type: 'string',
          description: '自定义 data-* 属性名（可选）',
        },
        {
          name: 'headerSelector',
          type: 'string',
          description: '表格头部选择器（当提取类型为table时）',
        },
        {
          name: 'rowSelector',
          type: 'string',
          description: '表格行选择器（当提取类型为table时）',
        },
        {
          name: 'cellSelector',
          type: 'string',
          description: '表格单元格选择器（当提取类型为table时）',
        },
        {
          name: 'hasHeader',
          type: 'boolean',
          description: '表格是否包含头部（当提取类型为table时）',
          defaultValue: true,
        },
        {
          name: 'extractInnerHTML',
          type: 'boolean',
          description: '是否提取HTML内容而不是纯文本',
          defaultValue: false,
        },
        {
          name: 'variableName',
          type: 'string',
          description: '存储提取数据的变量名称',
          required: true,
          defaultValue: 'extract_1',
        },
        {
          name: 'trimContent',
          type: 'boolean',
          description: '是否去除内容前后的空白字符',
          defaultValue: true,
        },
        {
          name: 'enableFilter',
          type: 'boolean',
          description: '是否启用数据过滤',
          defaultValue: false,
        },
        {
          name: 'filterType',
          type: 'select',
          description: '过滤类型',
          options: ['regex', 'contains', 'notContains', 'equals', 'notEquals', 'greaterThan', 'lessThan'],
          defaultValue: 'regex',
        },
        {
          name: 'filterValue',
          type: 'string',
          description: '过滤条件值',
        },
        {
          name: 'filterCaseInsensitive',
          type: 'boolean',
          description: '正则过滤是否忽略大小写',
          defaultValue: false,
        },
        {
          name: 'filterNumeric',
          type: 'boolean',
          description: '是否按数值大小比较',
          defaultValue: false,
        },
        {
          name: 'waitForVisible',
          type: 'boolean',
          description: '是否等待元素可见后再提取',
          defaultValue: true,
        },
        {
          name: 'timeout',
          type: 'number',
          description: '等待超时时间（秒）',
          defaultValue: 30,
        },
      ],
    }
  }

  /**
   * 扫描等待节点
   */
  private scanWaitNode(): NodeTypeInfo {
    return {
      type: 'wait',
      name: '等待',
      description: '等待指定时间或等待元素可见、消失、存在、可点击',
      category: '流程控制',
      parameters: [
        {
          name: 'waitType',
          type: 'select',
          description: '等待类型：固定时间timeout / 元素可见visible / 元素消失hidden / 元素存在exists / 元素可点击clickable',
          required: true,
          options: ['timeout', 'visible', 'hidden', 'exists', 'clickable'],
          defaultValue: 'timeout',
        },
        {
          name: 'timeout',
          type: 'number',
          description: '等待时间或超时时间（秒）',
          required: true,
          defaultValue: 3,
        },
        {
          name: 'selector',
          type: 'string',
          description: '等待元素的选择器（当等待类型不是timeout时必需）',
        },
        {
          name: 'selectorType',
          type: 'select',
          description: '选择器类型',
          options: ['css', 'xpath', 'id', 'class', 'name'],
          defaultValue: 'css',
        },
        {
          name: 'reverse',
          type: 'boolean',
          description: '是否反向等待（条件不满足时继续）',
          defaultValue: false,
        },
      ],
    }
  }

  /**
   * 扫描截图节点
   */
  private scanScreenshotNode(): NodeTypeInfo {
    return {
      type: 'screenshot',
      name: '截图',
      description: '对当前页面、可视区域或指定元素进行截图保存',
      category: '工具操作',
      parameters: [
        {
          name: 'screenshotType',
          type: 'select',
          description: '截图类型：整页fullPage / 可视区域viewport / 元素element',
          required: true,
          options: ['fullPage', 'viewport', 'element'],
          defaultValue: 'viewport',
        },
        {
          name: 'selector',
          type: 'string',
          description: '截图元素选择器（当截图类型为element时必需）',
        },
        {
          name: 'path',
          type: 'string',
          description: '截图保存路径（包含文件名和扩展名）',
        },
        {
          name: 'quality',
          type: 'number',
          description: '图片质量（1-100）',
          defaultValue: 90,
        },
        {
          name: 'omitBackground',
          type: 'boolean',
          description: '是否使用透明背景',
          defaultValue: false,
        },
      ],
    }
  }

  /**
   * 扫描滚动节点
   */
  private scanScrollNode(): NodeTypeInfo {
    return {
      type: 'scroll',
      name: '滚动页面',
      description: '滚动页面到指定元素、坐标、顶部或底部',
      category: '交互操作',
      parameters: [
        {
          name: 'actionType',
          type: 'select',
          description: '滚动类型',
          required: true,
          options: ['scrollToElement', 'scrollToPosition', 'scrollToTop', 'scrollToBottom'],
          defaultValue: 'scrollToBottom',
        },
        {
          name: 'selectorType',
          type: 'select',
          description: '选择器类型',
          options: ['css', 'xpath', 'id', 'class', 'name'],
          defaultValue: 'css',
        },
        {
          name: 'selector',
          type: 'string',
          description: '目标元素选择器（当滚动类型为scrollToElement时）',
        },
        {
          name: 'x',
          type: 'number',
          description: 'X坐标位置（当滚动类型为scrollToPosition时）',
          defaultValue: 0,
        },
        {
          name: 'y',
          type: 'number',
          description: 'Y坐标位置（当滚动类型为scrollToPosition时）',
          defaultValue: 0,
        },
        {
          name: 'smooth',
          type: 'boolean',
          description: '是否平滑滚动',
          defaultValue: true,
        },
        {
          name: 'waitForScroll',
          type: 'boolean',
          description: '滚动后是否等待',
          defaultValue: true,
        },
        {
          name: 'timeout',
          type: 'number',
          description: '等待超时时间（秒）',
          defaultValue: 30,
        },
      ],
    }
  }

  /**
   * 扫描键盘节点
   */
  private scanKeyboardNode(): NodeTypeInfo {
    return {
      type: 'keyboard',
      name: '键盘操作',
      description: '模拟键盘按键、组合键和输入文本',
      category: '交互操作',
      parameters: [
        {
          name: 'keyboardActionType',
          type: 'select',
          description: '键盘操作类型：按键press / 组合键combination / 输入文本type',
          required: true,
          options: ['press', 'combination', 'type'],
          defaultValue: 'press',
        },
        {
          name: 'key',
          type: 'string',
          description: '按键名称（如 Enter、Tab、Escape、F5、a 等）',
        },
        {
          name: 'modifiers',
          type: 'string',
          description: '修饰键数组，可选值：Control、Alt、Shift、Meta（组合键使用）',
        },
        {
          name: 'text',
          type: 'textarea',
          description: '要输入的文本（当操作类型为type时）',
        },
        {
          name: 'simulateTyping',
          type: 'boolean',
          description: '是否模拟人工输入',
          defaultValue: true,
        },
        {
          name: 'typingDelay',
          type: 'number',
          description: '每个字符的输入延迟（毫秒）',
          defaultValue: 100,
        },
        {
          name: 'waitAfterInput',
          type: 'boolean',
          description: '输入后是否等待',
          defaultValue: false,
        },
        {
          name: 'waitTimeout',
          type: 'number',
          description: '输入后等待时间（毫秒）',
          defaultValue: 1000,
        },
        {
          name: 'selector',
          type: 'string',
          description: '输入目标元素选择器（可选）',
        },
      ],
    }
  }

  /**
   * 扫描鼠标节点
   */
  private scanMouseNode(): NodeTypeInfo {
    return {
      type: 'mouse',
      name: '鼠标操作',
      description: '模拟鼠标移动到指定元素或坐标位置',
      category: '交互操作',
      parameters: [
        {
          name: 'actionType',
          type: 'select',
          description: '鼠标操作类型：移动到元素moveToElement / 移动到坐标moveToPosition',
          required: true,
          options: ['moveToElement', 'moveToPosition'],
          defaultValue: 'moveToElement',
        },
        {
          name: 'selector',
          type: 'string',
          description: '目标元素选择器（当操作类型为moveToElement时）',
        },
        {
          name: 'x',
          type: 'number',
          description: 'X坐标位置（当操作类型为moveToPosition时）',
          defaultValue: 0,
        },
        {
          name: 'y',
          type: 'number',
          description: 'Y坐标位置（当操作类型为moveToPosition时）',
          defaultValue: 0,
        },
      ],
    }
  }

  /**
   * 扫描桌面操作节点（系统级鼠标/键盘）
   */
  private scanDesktopNode(): NodeTypeInfo {
    return {
      type: 'desktop',
      name: '桌面操作',
      description:
        '操作系统级鼠标和键盘，可点击屏幕坐标、输入文本、按键或滚动滚轮，适用于任意桌面应用',
      category: '交互操作',
      parameters: [
        {
          name: 'actionType',
          type: 'select',
          description: '桌面操作类型',
          required: true,
          options: ['click', 'type', 'key', 'scroll', 'move'],
          defaultValue: 'click',
        },
        {
          name: 'x',
          type: 'number',
          description: '屏幕 X 坐标（click/scroll/move）',
          defaultValue: 0,
        },
        {
          name: 'y',
          type: 'number',
          description: '屏幕 Y 坐标（click/scroll/move）',
          defaultValue: 0,
        },
        {
          name: 'button',
          type: 'select',
          description: '鼠标按键（click）',
          options: ['left', 'right', 'middle'],
          defaultValue: 'left',
        },
        {
          name: 'clickCount',
          type: 'number',
          description: '点击次数（click）',
          defaultValue: 1,
        },
        {
          name: 'text',
          type: 'string',
          description: '要输入的文本（type）',
        },
        {
          name: 'typingDelay',
          type: 'number',
          description: '每个字符输入间隔毫秒（type）',
          defaultValue: 20,
        },
        {
          name: 'key',
          type: 'string',
          description: '按键名称（key），例如 Return、Escape、Tab、A',
        },
        {
          name: 'modifiers',
          type: 'string',
          description: '修饰键列表（key），可为 JSON 数组字符串，例如 ["Control"]',
        },
        {
          name: 'scrollDirection',
          type: 'select',
          description: '滚动方向（scroll）',
          options: ['up', 'down', 'left', 'right'],
          defaultValue: 'down',
        },
        {
          name: 'scrollAmount',
          type: 'number',
          description: '滚动格数（scroll）',
          defaultValue: 3,
        },
        {
          name: 'delay',
          type: 'number',
          description: '执行前等待毫秒',
          defaultValue: 100,
        },
      ],
    }
  }

  /**
   * 扫描条件节点
   */
  private scanConditionNode(): NodeTypeInfo {
    return {
      type: 'switch',
      name: '条件判断',
      description: '根据元素存在性、可见性、可点击性或文本内容进行分支控制，连接 true/false 分支节点',
      category: '流程控制',
      parameters: [
        {
          name: 'selector',
          type: 'string',
          description: '条件判断目标元素选择器',
          required: true,
        },
        {
          name: 'condition',
          type: 'select',
          description: '条件类型',
          required: true,
          options: [
            'exists',
            'notExists',
            'visible',
            'notVisible',
            'clickable',
            'notClickable',
            'textContains',
            'textNotContains',
            'textEquals',
            'textNotEquals',
          ],
          defaultValue: 'exists',
        },
        {
          name: 'value',
          type: 'string',
          description: '要比较的文本值（当条件类型为 textContains 等文本条件时使用）',
        },
        {
          name: 'timeout',
          type: 'number',
          description: '超时时间（秒）',
          defaultValue: 30,
        },
      ],
    }
  }

  /**
   * 扫描循环节点
   */
  private scanLoopNode(): NodeTypeInfo {
    return {
      type: 'loop',
      name: '循环',
      description: '重复执行子节点，支持固定次数循环count、元素列表循环elements和条件循环condition',
      category: '流程控制',
      parameters: [
        {
          name: 'loopType',
          type: 'select',
          description: '循环类型',
          required: true,
          options: ['count', 'elements', 'condition'],
          defaultValue: 'count',
        },
        {
          name: 'count',
          type: 'number',
          description: '循环次数（当循环类型为count时）',
          defaultValue: 3,
        },
        {
          name: 'selector',
          type: 'string',
          description: '元素选择器（元素列表循环或条件循环时必需）',
        },
        {
          name: 'variableName',
          type: 'string',
          description: '循环元素变量名（当循环类型为elements时）',
          defaultValue: 'item',
        },
        {
          name: 'condition',
          type: 'select',
          description: '循环条件（当循环类型为condition时）',
          options: ['exists', 'notExists', 'visible', 'notVisible'],
          defaultValue: 'exists',
        },
        {
          name: 'timeout',
          type: 'number',
          description: '条件等待超时时间（秒）',
          defaultValue: 30,
        },
      ],
    }
  }

  /**
   * 扫描导出节点
   */
  private scanExportNode(): NodeTypeInfo {
    return {
      type: 'export',
      name: '导出数据',
      description: '将提取的数据或变量导出为 Excel、CSV、JSON、Word、PDF、图片或文本文件',
      category: '数据操作',
      parameters: [
        {
          name: 'exportType',
          type: 'select',
          description: '导出格式',
          required: true,
          options: ['excel', 'csv', 'json', 'docx', 'pdf', 'image', 'txt'],
          defaultValue: 'excel',
        },
        {
          name: 'fileName',
          type: 'string',
          description: '文件名（不包含扩展名）',
          required: true,
        },
        {
          name: 'dataSource',
          type: 'select',
          description: '数据源类型：变量variable / 提取结果extract',
          required: true,
          options: ['variable', 'extract'],
          defaultValue: 'extract',
        },
        {
          name: 'variableName',
          type: 'string',
          description: '数据源变量名（当数据源类型为variable时）',
        },
        {
          name: 'sheetName',
          type: 'string',
          description: 'Excel工作表名称（当导出格式为excel时）',
          defaultValue: 'Sheet1',
        },
        {
          name: 'delimiter',
          type: 'string',
          description: 'CSV分隔符（当导出格式为csv时）',
          defaultValue: ',',
        },
        {
          name: 'includeHeaders',
          type: 'boolean',
          description: '是否包含表头',
          defaultValue: true,
        },
        {
          name: 'encoding',
          type: 'select',
          description: '文件编码',
          options: ['utf-8', 'gbk', 'gb2312'],
          defaultValue: 'utf-8',
        },
        {
          name: 'saveMode',
          type: 'select',
          description: '保存模式',
          options: ['auto', 'select'],
          defaultValue: 'auto',
        },
        {
          name: 'savePath',
          type: 'string',
          description: '自动保存时的目标目录路径',
        },
        {
          name: 'title',
          type: 'string',
          description: 'Word/PDF/图片/文本的文档标题',
          defaultValue: '导出数据',
        },
        {
          name: 'pageSize',
          type: 'select',
          description: 'PDF页面大小',
          options: ['A4', 'A3', 'Letter'],
          defaultValue: 'A4',
        },
        {
          name: 'imageFormat',
          type: 'select',
          description: '图片导出格式',
          options: ['png', 'jpeg'],
          defaultValue: 'png',
        },
      ],
    }
  }

  /**
   * 扫描验证码识别节点
   */
  private scanCaptchaNode(): NodeTypeInfo {
    return {
      type: 'captcha',
      name: '验证码识别',
      description: '使用第三方API识别验证码图片，支持多种验证码类型和识别服务商',
      category: 'AI识别',
      parameters: [
        {
          name: 'provider',
          type: 'select',
          description: '验证码识别服务商',
          required: true,
          options: ['baidu', 'tencent', 'aliyun', 'youdao', 'jfbym', 'ttshitu', 'custom'],
          defaultValue: 'baidu',
        },
        {
          name: 'apiKey',
          type: 'string',
          description: 'API密钥',
          required: true,
        },
        {
          name: 'secretKey',
          type: 'string',
          description: 'Secret Key（百度、腾讯、图图等服务商需要）',
        },
        {
          name: 'apiUrl',
          type: 'string',
          description: '自定义API地址（选择custom服务商时必填）',
        },
        {
          name: 'captchaSource',
          type: 'select',
          description: '验证码获取方式',
          required: true,
          options: ['element', 'screenshot', 'upload'],
          defaultValue: 'element',
        },
        {
          name: 'captchaSelector',
          type: 'string',
          description: '验证码元素选择器（元素截图模式必填）',
        },
        {
          name: 'screenshotType',
          type: 'select',
          description: '截图类型（截图模式时使用）',
          options: ['viewport', 'fullpage', 'custom'],
          defaultValue: 'viewport',
        },
        {
          name: 'x',
          type: 'number',
          description: '自定义截图区域X坐标',
          defaultValue: 0,
        },
        {
          name: 'y',
          type: 'number',
          description: '自定义截图区域Y坐标',
          defaultValue: 0,
        },
        {
          name: 'width',
          type: 'number',
          description: '自定义截图区域宽度',
          defaultValue: 300,
        },
        {
          name: 'height',
          type: 'number',
          description: '自定义截图区域高度',
          defaultValue: 100,
        },
        {
          name: 'captchaType',
          type: 'select',
          description: '验证码类型',
          required: true,
          options: ['normal', 'click', 'slide', 'rotate', 'select', 'puzzle', 'math', 'chinese'],
          defaultValue: 'normal',
        },
        {
          name: 'resultVariable',
          type: 'string',
          description: '结果存储变量名',
          defaultValue: 'captcha_result',
        },
        {
          name: 'inputSelector',
          type: 'string',
          description: '验证码输入框选择器（自动输入时使用）',
        },
        {
          name: 'autoInput',
          type: 'boolean',
          description: '是否自动输入识别结果',
          defaultValue: true,
        },
        {
          name: 'timeout',
          type: 'number',
          description: '识别超时时间（秒）',
          defaultValue: 30,
        },
        {
          name: 'retryCount',
          type: 'number',
          description: '识别失败重试次数',
          defaultValue: 2,
        },
        {
          name: 'onFailure',
          type: 'select',
          description: '识别失败时的处理方式',
          options: ['stop', 'continue', 'manual'],
          defaultValue: 'manual',
        },
        {
          name: 'saveImage',
          type: 'boolean',
          description: '是否保存验证码图片',
          defaultValue: false,
        },
        {
          name: 'imagePath',
          type: 'string',
          description: '图片保存路径',
          defaultValue: './captcha_images/',
        },
      ],
    }
  }

  /**
   * 扫描系统电源节点
   */
  private scanPowerNode(): NodeTypeInfo {
    return {
      type: 'power',
      name: '系统电源',
      description: '执行系统电源操作：锁屏、睡眠、重启或关机（Windows）',
      category: '系统操作',
      parameters: [
        {
          name: 'actionType',
          type: 'select',
          description: '电源操作类型',
          required: true,
          options: ['lock', 'sleep', 'restart', 'shutdown'],
          defaultValue: 'lock',
        },
        {
          name: 'force',
          type: 'boolean',
          description: '关机/重启时是否强制执行',
          defaultValue: false,
        },
        {
          name: 'description',
          type: 'textarea',
          description: '操作描述',
        },
      ],
    }
  }

  /**
   * 扫描文件读取节点
   */
  private scanFileReaderNode(): NodeTypeInfo {
    return {
      type: 'fileReader',
      name: '文件读取',
      description: '读取本地 PDF、TXT、DOC、DOCX 文件内容并存入变量',
      category: '数据操作',
      parameters: [
        {
          name: 'filePath',
          type: 'string',
          description: '要读取的文件路径',
          required: true,
        },
        {
          name: 'fileType',
          type: 'select',
          description: '文件类型',
          options: ['auto', 'pdf', 'txt', 'doc', 'docx'],
          defaultValue: 'auto',
        },
        {
          name: 'fileEncoding',
          type: 'select',
          description: '文本文件编码（TXT 使用）',
          options: ['auto', 'utf8', 'gbk', 'gb2312'],
          defaultValue: 'auto',
        },
        {
          name: 'outputVariable',
          type: 'string',
          description: '存储文件内容的变量名',
          required: true,
          defaultValue: 'fileContent',
        },
        {
          name: 'includeMetadata',
          type: 'boolean',
          description: '是否包含文件元数据',
          defaultValue: false,
        },
        {
          name: 'extractImages',
          type: 'boolean',
          description: '是否提取 PDF 中的图片',
          defaultValue: false,
        },
        {
          name: 'extractTables',
          type: 'boolean',
          description: '是否提取 PDF/DOCX 中的表格',
          defaultValue: false,
        },
      ],
    }
  }

  /**
   * 扫描语音合成节点
   */
  private scanVoiceNode(): NodeTypeInfo {
    return {
      type: 'voice',
      name: '语音合成',
      description: '将文本转换为语音播放或保存为音频文件',
      category: '工具操作',
      parameters: [
        {
          name: 'voiceText',
          type: 'textarea',
          description: '要朗读的文本，支持 {{变量名}} 引用变量',
          required: true,
        },
        {
          name: 'voiceType',
          type: 'select',
          description: '语音类型：系统语音system / 在线语音online',
          options: ['system', 'online'],
          defaultValue: 'system',
        },
        {
          name: 'language',
          type: 'select',
          description: '语言',
          options: ['zh-CN', 'zh-TW', 'en-US', 'en-GB', 'ja-JP', 'ko-KR'],
          defaultValue: 'zh-CN',
        },
        {
          name: 'voice',
          type: 'string',
          description: '语音名称，默认 default',
          defaultValue: 'default',
        },
        {
          name: 'speed',
          type: 'number',
          description: '语速，范围 0.5-2.0',
          defaultValue: 1.0,
        },
        {
          name: 'pitch',
          type: 'number',
          description: '音调，范围 0.5-2.0',
          defaultValue: 1.0,
        },
        {
          name: 'volume',
          type: 'number',
          description: '音量，范围 0.1-1.0',
          defaultValue: 0.8,
        },
        {
          name: 'outputFile',
          type: 'string',
          description: '音频输出文件路径（可选）',
        },
        {
          name: 'playImmediately',
          type: 'boolean',
          description: '是否立即播放',
          defaultValue: true,
        },
      ],
    }
  }

  /**
   * 扫描视频下载节点
   */
  private scanVideoDownloadNode(): NodeTypeInfo {
    return {
      type: 'video-download',
      name: '视频下载',
      description: '下载 B 站等视频或列表（支持画质、弹幕、字幕、封面）',
      category: '工具操作',
      parameters: [
        {
          name: 'url',
          type: 'string',
          description: '视频、UP主主页或收藏夹链接',
          required: true,
        },
        {
          name: 'savePath',
          type: 'string',
          description: '保存目录路径',
          defaultValue: 'D:\\Downloads',
        },
        {
          name: 'quality',
          type: 'select',
          description: '画质选择',
          options: ['best', '1080', '720', 'audio'],
          defaultValue: 'best',
        },
        {
          name: 'downloadDanmaku',
          type: 'boolean',
          description: '是否下载弹幕',
          defaultValue: true,
        },
        {
          name: 'downloadSubtitle',
          type: 'boolean',
          description: '是否下载字幕',
          defaultValue: false,
        },
        {
          name: 'downloadThumbnail',
          type: 'boolean',
          description: '是否下载封面',
          defaultValue: true,
        },
        {
          name: 'cookie',
          type: 'string',
          description: '登录 Cookie（可选）',
        },
      ],
    }
  }

  /**
   * 扫描视频转换节点
   */
  private scanVideoConvertNode(): NodeTypeInfo {
    return {
      type: 'video-convert',
      name: '视频转换',
      description: '使用 FFmpeg 转换视频格式或提取音频',
      category: '工具操作',
      parameters: [
        {
          name: 'inputPath',
          type: 'string',
          description: '输入视频文件路径',
          required: true,
        },
        {
          name: 'outputFormat',
          type: 'select',
          description: '输出格式',
          options: ['mp4', 'mkv', 'mov', 'avi', 'mp3', 'wav'],
          defaultValue: 'mp4',
        },
        {
          name: 'outputDir',
          type: 'string',
          description: '输出目录（可选，不填则输出到输入文件同目录）',
        },
        {
          name: 'outputPath',
          type: 'string',
          description: '输出文件完整路径（可选）',
        },
        {
          name: 'overwrite',
          type: 'boolean',
          description: '是否覆盖同名文件',
          defaultValue: true,
        },
      ],
    }
  }

  /**
   * 扫描发送邮件节点
   */
  private scanEmailNode(): NodeTypeInfo {
    return {
      type: 'email',
      name: '发送邮件',
      description: '通过 SMTP 服务器发送邮件',
      category: '工具操作',
      parameters: [
        {
          name: 'host',
          type: 'string',
          description: 'SMTP 服务器地址，如 smtp.qq.com',
          required: true,
        },
        {
          name: 'port',
          type: 'number',
          description: 'SMTP 端口，如 465',
          defaultValue: 465,
        },
        {
          name: 'secure',
          type: 'boolean',
          description: '是否启用 SSL/TLS',
          defaultValue: true,
        },
        {
          name: 'user',
          type: 'string',
          description: '邮箱账号',
          required: true,
        },
        {
          name: 'pass',
          type: 'string',
          description: '邮箱密码或授权码',
          required: true,
        },
        {
          name: 'from',
          type: 'string',
          description: '发件人，格式如 AutoRPA <xxx@qq.com>',
        },
        {
          name: 'to',
          type: 'string',
          description: '收件人邮箱，多个用逗号分隔',
          required: true,
        },
        {
          name: 'subject',
          type: 'string',
          description: '邮件主题',
        },
        {
          name: 'text',
          type: 'textarea',
          description: '邮件正文',
        },
        {
          name: 'html',
          type: 'textarea',
          description: 'HTML 格式邮件内容（可选）',
        },
      ],
    }
  }

  /**
   * 扫描大模型节点
   */
  private scanLLMNode(): NodeTypeInfo {
    return {
      type: 'llm',
      name: '大模型处理',
      description: '调用大模型对流程中的变量或文本进行摘要、清洗、格式转换与结构化提取，结果写回变量供后续节点使用',
      category: '数据处理',
      parameters: [
        {
          name: 'inputSource',
          type: 'select',
          description: '输入来源',
          options: ['variable', 'lastExtract', 'text'],
          defaultValue: 'variable',
        },
        {
          name: 'inputVariable',
          type: 'string',
          description: '输入变量名（inputSource 为 variable 时必需，可用上游 extract/fileReader/captcha 的变量）',
        },
        {
          name: 'inputText',
          type: 'textarea',
          description: '固定输入文本（inputSource 为 text 时使用，支持 {{变量名}} 插值）',
        },
        {
          name: 'systemPrompt',
          type: 'textarea',
          description: '系统提示词，支持 {{变量名}} 插值',
        },
        {
          name: 'userPrompt',
          type: 'textarea',
          description: '用户提示词，支持 {{变量名}} 插值；未填时直接使用输入内容作为用户消息',
        },
        {
          name: 'apiUrl',
          type: 'string',
          description: '大模型接口地址，如 https://api.openai.com/v1/chat/completions（支持只填域名或 /v1）',
          required: true,
        },
        {
          name: 'apiKey',
          type: 'string',
          description: 'API 密钥，留空由用户在节点配置中填写',
        },
        {
          name: 'model',
          type: 'string',
          description: '模型名称，如 gpt-4o-mini、deepseek-chat',
          required: true,
        },
        {
          name: 'requestFormat',
          type: 'select',
          description: '接口请求格式',
          options: ['openai', 'claude', 'custom'],
          defaultValue: 'openai',
        },
        {
          name: 'customHeaders',
          type: 'string',
          description: '自定义请求头（JSON 字符串或 Authorization 头，可选）',
        },
        {
          name: 'requestTemplate',
          type: 'textarea',
          description: '自定义请求体模板（requestFormat 为 custom 时生效，支持 {{system}}/{{user}}/{{model}}/{{input}}）',
        },
        {
          name: 'responsePath',
          type: 'string',
          description: '响应取值路径，如 choices[0].message.content（可选）',
        },
        {
          name: 'temperature',
          type: 'number',
          description: '生成温度',
          defaultValue: 0.7,
        },
        {
          name: 'maxTokens',
          type: 'number',
          description: '最大输出 token 数',
          defaultValue: 4096,
        },
        {
          name: 'timeout',
          type: 'number',
          description: '请求超时时间（秒）',
          defaultValue: 300,
        },
        {
          name: 'outputVariable',
          type: 'string',
          description: '输出变量名，供导出/语音/输入/邮件等后续节点引用',
          defaultValue: 'llm_result',
        },
        {
          name: 'outputFormat',
          type: 'select',
          description: '输出格式',
          options: ['text', 'json'],
          defaultValue: 'text',
        },
        {
          name: 'syncLastExtract',
          type: 'boolean',
          description: '是否同步更新最后提取数据，供导出节点 dataSource=extract 使用',
          defaultValue: true,
        },
      ],
    }
  }

  /**
   * 扫描获取图片地址节点（获取相似元素列表）
   */
  private scanCollectImagesNode(): NodeTypeInfo {
    return {
      type: 'collect-images',
      name: '获取图片地址',
      description: '从页面中获取匹配选择器的相似图片元素列表并提取图片地址，结果写入变量供下载文件等节点使用',
      category: '浏览器控制',
      parameters: [
        {
          name: 'selector',
          type: 'string',
          description: '图片元素 CSS 选择器（获取相似元素列表，必填）',
          required: true,
        },
        {
          name: 'attr',
          type: 'select',
          description: '图片地址提取属性：auto 自动识别 src / data-src / background-image',
          options: ['auto', 'src', 'data-src', 'background-image'],
          defaultValue: 'auto',
        },
        {
          name: 'baseUrl',
          type: 'string',
          description: '相对地址补全基准 URL，留空默认使用当前页 URL',
        },
        {
          name: 'dedupe',
          type: 'boolean',
          description: '是否对采集到的图片地址去重',
          defaultValue: true,
        },
        {
          name: 'outputVariable',
          type: 'string',
          description: '输出变量名，图片地址列表写入该变量（下载文件节点可通过 {{变量名}} 引用）',
          defaultValue: 'imageUrls',
        },
        {
          name: 'timeout',
          type: 'number',
          description: '等待元素出现的超时时间（秒）',
          defaultValue: 30,
        },
      ],
    }
  }

  /**
   * 扫描下载文件节点
   */
  private scanDownloadFileNode(): NodeTypeInfo {
    return {
      type: 'download-file',
      name: '下载文件',
      description: '通过 URL 直接下载或点击页面元素触发浏览器下载，并保存到指定目录（支持同名处理与等待完成）',
      category: '工具操作',
      parameters: [
        {
          name: 'downloadMode',
          type: 'select',
          description: '下载方式：url 直接下载链接，click 点击元素触发浏览器下载',
          options: ['url', 'click'],
          defaultValue: 'url',
        },
        {
          name: 'url',
          type: 'string',
          description: '下载地址（downloadMode 为 url 时必需，支持 {{变量名}} 引用上游图片地址）',
        },
        {
          name: 'selector',
          type: 'string',
          description: '下载按钮/链接的 CSS 选择器（downloadMode 为 click 时必需）',
        },
        {
          name: 'saveDir',
          type: 'string',
          description: '保存目录（必填）',
          required: true,
        },
        {
          name: 'fileName',
          type: 'string',
          description: '自定义文件名（可选，留空使用服务器返回的文件名）',
        },
        {
          name: 'overwrite',
          type: 'select',
          description: '同名文件处理策略：rename 自动重命名，overwrite 覆盖，skip 跳过',
          options: ['rename', 'overwrite', 'skip'],
          defaultValue: 'rename',
        },
        {
          name: 'waitComplete',
          type: 'boolean',
          description: '是否等待文件写入完成后再执行下一步',
          defaultValue: true,
        },
        {
          name: 'timeout',
          type: 'number',
          description: '下载超时时间（秒）',
          defaultValue: 300,
        },
        {
          name: 'clickTimeout',
          type: 'number',
          description: '点击元素等待下载触发的超时时间（秒，仅 click 模式）',
          defaultValue: 30,
        },
        {
          name: 'reuseSession',
          type: 'boolean',
          description: '是否复用当前浏览器会话 Cookie / 登录态',
          defaultValue: true,
        },
        {
          name: 'outputVariable',
          type: 'string',
          description: '输出变量名，下载完成后的本地文件路径写入该变量',
          defaultValue: 'downloadPath',
        },
      ],
    }
  }
}

export type { NodeParameter }
