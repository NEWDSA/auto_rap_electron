/**
 * 节点注册服务
 * 动态发现和管理RPA节点类型
 */

import { NodeScannerService } from './node-scanner.service'

export interface NodeTypeInfo {
  type: string
  name: string
  description: string
  category: string
  parameters?: NodeParameter[]
}

export interface NodeParameter {
  name: string
  type: 'string' | 'number' | 'boolean' | 'select' | 'textarea'
  description: string
  required?: boolean
  options?: string[]
  defaultValue?: any
}

export class NodeRegistryService {
  private static instance: NodeRegistryService
  private nodeTypes: Map<string, NodeTypeInfo> = new Map()

  private constructor() {
    this.initializeNodeTypes()
  }

  static getInstance(): NodeRegistryService {
    if (!NodeRegistryService.instance) {
      NodeRegistryService.instance = new NodeRegistryService()
    }
    return NodeRegistryService.instance
  }

  /**
   * 初始化节点类型定义
   */
  private initializeNodeTypes() {
    // 使用节点扫描器获取真实的节点信息
    const scanner = NodeScannerService.getInstance()
    const scannedNodes = scanner.scanAllNodes()

    // 注册所有扫描到的节点
    scannedNodes.forEach(nodeInfo => {
      this.registerNodeType(nodeInfo)
    })
  }

  /**
   * 注册节点类型
   */
  registerNodeType(nodeInfo: NodeTypeInfo) {
    this.nodeTypes.set(nodeInfo.type, nodeInfo)
  }

  /**
   * 获取所有节点类型
   */
  getAllNodeTypes(): NodeTypeInfo[] {
    return Array.from(this.nodeTypes.values())
  }

  /**
   * 获取指定节点类型信息
   */
  getNodeType(type: string): NodeTypeInfo | undefined {
    return this.nodeTypes.get(type)
  }

  /**
   * 生成AI系统提示词
   */
  generateSystemPrompt(): string {
    const nodeTypes = this.getAllNodeTypes()
    console.log('🔍 生成系统提示词，节点数量:', nodeTypes.length)

    if (nodeTypes.length === 0) {
      console.warn('⚠️ 没有找到任何节点类型，使用默认提示词')
      return `你是一个 RPA（机器人流程自动化）流程设计助手。用户会描述他们想要自动化的任务，你需要将其转换为 JSON 格式的流程步骤数组。\n\n只输出 JSON 数组，不要输出任何解释文字。`
    }

    const lines: string[] = []
    lines.push(
      '你是一个 RPA（机器人流程自动化）流程设计助手。用户会用自然语言描述他们想要自动化的任务，你需要将其转换为可直接执行的流程节点。'
    )
    lines.push('')
    lines.push('【输出格式】')
    lines.push('只输出一个 JSON 数组，不要输出 Markdown 代码块、解释文字或其他内容。')
    lines.push('数组中的每个元素代表一个步骤：')
    lines.push(
      '{"type":"节点类型","description":"简短中文操作描述","parameters":{"参数名":参数值}}'
    )
    lines.push('控制流节点通过嵌套字段包含子步骤：')
    lines.push('- loop 节点的循环体放在 "children": [ 步骤对象... ]')
    lines.push('- switch 节点的条件成立分支放在 "trueBranch": [ ... ]，不成立分支放在 "falseBranch": [ ... ]')
    lines.push('')
    lines.push('【可用节点类型及参数】')

    nodeTypes.forEach((nodeType, index) => {
      lines.push(
        `${index + 1}. ${nodeType.type}（${nodeType.name}，分类：${nodeType.category}）：${nodeType.description}`
      )
      if (nodeType.parameters && nodeType.parameters.length > 0) {
        lines.push('   parameters 可用字段：')
        nodeType.parameters.forEach(param => {
          const meta: string[] = [param.type]
          if (param.required) meta.push('必需')
          if (param.options && param.options.length > 0) {
            meta.push(`可选值: ${param.options.join('|')}`)
          }
          if (param.defaultValue !== undefined) {
            meta.push(`默认: ${JSON.stringify(param.defaultValue)}`)
          }
          lines.push(`   - ${param.name}（${meta.join('，')}）：${param.description}`)
        })
      }
      lines.push('')
    })

    lines.push('【规则】')
    lines.push('1. type 必须使用上面列出的英文节点类型；不要输出 start 和 end 节点（系统会自动添加）。')
    lines.push(
      '2. parameters 的字段名必须严格使用上面列出的英文参数名，不要使用中文参数名；值类型必须匹配：number 写数字（不要带单位）、boolean 写 true/false、select 必须从可选值中选择。'
    )
    lines.push(
      '3. 时间单位：除 keyboard.waitTimeout 与 keyboard.typingDelay 为毫秒外，其余 timeout、clickTimeout、waitTimeout（input 节点）、waitTimeout（wait 节点）均为秒；speed 语速范围 0.5-2.0，volume 音量范围 0.1-1.0。'
    )
    lines.push(
      '4. 控制流必须使用嵌套字段：loop 用 "children"，switch 用 "trueBranch" 和 "falseBranch"；switch 的 condition 可选值见参数说明。'
    )
    lines.push(
      '5. 不要编造用户未提供的账号、密码、授权码、API Key、Secret Key、Cookie 等凭据，这些字段留空字符串 ""，由用户在节点配置中填写。'
    )
    lines.push(
      '6. URL 必须完整（包含 https://）；选择器使用合法 CSS 选择器。'
    )
    lines.push(
      '   - 若用户消息末尾附带了【真实页面结构摘要】代码块，selector 必须优先从该摘要中挑选对应的 CSS 选择器，不要自行编造；'
    )
    lines.push(
      '   - 若没有提供摘要，再根据常见命名习惯给出合理的 CSS 选择器并在 description 中说明用途。'
    )
    lines.push(
      '7. 只有用户明确要求循环时才使用 loop；只有需要根据页面条件走不同分支时才使用 switch；普通顺序步骤不要嵌套。'
    )
    lines.push(
      '8. llm 节点的 inputVariable / outputVariable 要与其他节点的变量名保持一致；inputText、systemPrompt、userPrompt 以及 input/email/voice 节点的文本字段支持 {{变量名}} 引用流程变量；outputVariable 默认 llm_result，后续节点可直接引用。'
    )
    lines.push('')
    lines.push('【输出示例】')
    lines.push(
      JSON.stringify(
        [
          {
            type: 'browser',
            description: '打开登录页面',
            parameters: { actionType: 'goto', url: 'https://example.com/login', waitForLoad: true, timeout: 30 },
          },
          {
            type: 'input',
            description: '输入用户名',
            parameters: { selectorType: 'css', selector: '#username', text: 'user@example.com' },
          },
          {
            type: 'click',
            description: '点击登录按钮',
            parameters: { selectorType: 'css', selector: '#login-btn', waitAfterClick: true, clickTimeout: 10 },
          },
          {
            type: 'extract',
            description: '提取新闻标题',
            parameters: { extractType: 'text', selector: '.news-title', variableName: 'news_titles' },
          },
          {
            type: 'export',
            description: '导出到Excel',
            parameters: { exportType: 'excel', fileName: 'news', dataSource: 'variable', variableName: 'news_titles', saveMode: 'auto' },
          },
        ],
        null,
        2
      )
    )
    lines.push('')
    lines.push('请严格按上述 JSON 格式输出完整流程，确保 type、parameters 字段名与取值均合法。')

    const prompt = lines.join('\n')
    console.log('✅ 系统提示词生成完成，长度:', prompt.length)
    return prompt
  }

  /**
   * 按分类获取节点类型
   */
  getNodeTypesByCategory(): Record<string, NodeTypeInfo[]> {
    const categories: Record<string, NodeTypeInfo[]> = {}

    this.nodeTypes.forEach(nodeType => {
      if (!categories[nodeType.category]) {
        categories[nodeType.category] = []
      }
      categories[nodeType.category].push(nodeType)
    })

    return categories
  }
}
