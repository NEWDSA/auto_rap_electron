/**
 * 流程生成器
 * 将 AI 生成的描述转换为流程节点
 */

import type { FlowNode } from '@/types/node-config'
import { NodeRegistryService, type NodeParameter } from '@/services/node-registry.service'

interface ParsedStep {
  index: number
  nodeType: FlowNode['type']
  description: string
  parameters: Record<string, any>
  children?: ParsedStep[]
  trueBranch?: ParsedStep[]
  falseBranch?: ParsedStep[]
}

const NODE_TYPE_ALIASES: Record<string, FlowNode['type']> = {
  // 基础
  browser: 'browser',
  navigate: 'browser',
  goto: 'browser',
  open: 'browser',
  'open-browser': 'browser',
  浏览器: 'browser',
  浏览器操作: 'browser',
  打开浏览器: 'browser',
  打开网页: 'browser',
  click: 'click',
  tap: 'click',
  点击: 'click',
  点击元素: 'click',
  input: 'input',
  fill: 'input',
  type: 'input',
  'input-text': 'input',
  输入: 'input',
  输入文本: 'input',
  填写: 'input',
  extract: 'extract',
  scrape: 'extract',
  'extract-data': 'extract',
  提取: 'extract',
  提取数据: 'extract',
  数据提取: 'extract',
  wait: 'wait',
  sleep: 'wait',
  delay: 'wait',
  等待: 'wait',
  screenshot: 'screenshot',
  capture: 'screenshot',
  截图: 'screenshot',
  scroll: 'scroll',
  滚动: 'scroll',
  滚动页面: 'scroll',
  keyboard: 'keyboard',
  key: 'keyboard',
  press: 'keyboard',
  'key-press': 'keyboard',
  键盘: 'keyboard',
  键盘操作: 'keyboard',
  按键: 'keyboard',
  mouse: 'mouse',
  hover: 'mouse',
  鼠标: 'mouse',
  鼠标操作: 'mouse',
  desktop: 'desktop',
  'desktop-action': 'desktop',
  'desktop-click': 'desktop',
  'desktop-type': 'desktop',
  'desktop-key': 'desktop',
  'desktop-scroll': 'desktop',
  桌面: 'desktop',
  桌面操作: 'desktop',
  桌面点击: 'desktop',
  桌面输入: 'desktop',
  桌面按键: 'desktop',
  桌面滚动: 'desktop',
  系统级点击: 'desktop',
  系统级输入: 'desktop',
  switch: 'switch',
  condition: 'switch',
  if: 'switch',
  条件: 'switch',
  条件判断: 'switch',
  loop: 'loop',
  循环: 'loop',
  export: 'export',
  'export-data': 'export',
  导出: 'export',
  导出数据: 'export',
  captcha: 'captcha',
  ocr: 'captcha',
  验证码: 'captcha',
  验证码识别: 'captcha',
  识别验证码: 'captcha',
  识别: 'captcha',
  power: 'power',
  'system-power': 'power',
  系统电源: 'power',
  电源: 'power',
  电源控制: 'power',
  filereader: 'fileReader',
  'file-reader': 'fileReader',
  'read-file': 'fileReader',
  file: 'fileReader',
  文件读取: 'fileReader',
  读取文件: 'fileReader',
  voice: 'voice',
  tts: 'voice',
  speech: 'voice',
  'speech-synthesis': 'voice',
  语音: 'voice',
  语音合成: 'voice',
  朗读: 'voice',
  'collect-images': 'collect-images',
  collectimages: 'collect-images',
  'collect-image-urls': 'collect-images',
  'get-image-urls': 'collect-images',
  'get-similar-elements': 'collect-images',
  获取图片地址: 'collect-images',
  获取图片链接: 'collect-images',
  获取相似元素列表: 'collect-images',
  提取图片地址: 'collect-images',
  'download-file': 'download-file',
  downloadfile: 'download-file',
  'http-download': 'download-file',
  'download-url': 'download-file',
  下载文件: 'download-file',
  http下载: 'download-file',
  url下载: 'download-file',
  'video-download': 'video-download',
  videodownload: 'video-download',
  'download-video': 'video-download',
  视频下载: 'video-download',
  下载视频: 'video-download',
  'video-convert': 'video-convert',
  videoconvert: 'video-convert',
  'convert-video': 'video-convert',
  视频转换: 'video-convert',
  转换视频: 'video-convert',
  email: 'email',
  mail: 'email',
  'send-email': 'email',
  邮件: 'email',
  发送邮件: 'email',
  llm: 'llm',
  'large-model': 'llm',
  'ai-processing': 'llm',
  大模型: 'llm',
  大模型处理: 'llm',
  AI处理: 'llm',
  start: 'start',
  开始: 'start',
  end: 'end',
  结束: 'end',
}

export class FlowGenerator {
  private nodeSpacing = 120
  private startX = 400
  private startY = 100

  /**
   * 从描述生成流程节点
   */
  async generateFromDescription(description: string): Promise<FlowNode[]> {
    if (!description || !description.trim()) {
      throw new Error('AI 返回内容为空，无法生成流程步骤，请重试或调整描述')
    }

    // 解析步骤
    const steps = this.parseSteps(description)

    if (steps.length === 0) {
      throw new Error(
        '未能从 AI 返回内容中解析出有效的流程步骤，请重试；如仍失败，请检查 AI 是否按 JSON 数组格式返回步骤'
      )
    }

    // 转换为节点
    const nodes = this.convertToNodes(steps)

    return nodes
  }

  /**
   * 解析 AI 生成的步骤描述
   * 兼容 Markdown 加粗/代码块、中文序号、全角括号/方括号、带参数续行等格式
   */
  private parseSteps(description: string): ParsedStep[] {
    const jsonSteps = this.tryParseJsonSteps(description)
    if (jsonSteps !== null) {
      return jsonSteps
    }

    const steps: ParsedStep[] = []
    const lines = description.replace(/\r\n?/g, '\n').split('\n')

    let pending: {
      index: number
      typeRaw: string
      descParts: string[]
    } | null = null

    const flushPending = () => {
      if (!pending) return
      const nodeType = this.resolveNodeType(pending.typeRaw)
      const current = pending
      pending = null

      if (!nodeType) {
        console.warn(`⚠️ 忽略未知节点类型: ${current.typeRaw}`)
        return
      }
      // 流程首尾由生成器自动补齐，避免 AI 重复输出
      if (nodeType === 'start' || nodeType === 'end') {
        return
      }

      const stepDescription = current.descParts.filter(Boolean).join('，') || nodeType
      steps.push({
        index: current.index || steps.length + 1,
        nodeType,
        description: stepDescription,
        parameters: this.extractParameters(nodeType, stepDescription),
      })
    }

    for (const rawLine of lines) {
      const trimmed = rawLine.trim()
      if (!trimmed) continue
      if (/^```/.test(trimmed)) continue

      // 去掉 Markdown 粗体/行内代码标记
      const normalized = trimmed.replace(/`/g, '').replace(/\*\*/g, '').trim()
      const withoutBullet = normalized.replace(/^[-*•]\s+/, '').trim()
      if (!withoutBullet) continue

      const matchedStep = this.matchStepLine(withoutBullet)
      if (matchedStep) {
        flushPending()
        pending = {
          index: matchedStep.index,
          typeRaw: matchedStep.typeRaw,
          descParts: matchedStep.desc ? [matchedStep.desc] : [],
        }
        continue
      }

      // 续行：例如 Markdown 列表里的 "- 选择器: #kw" 或多行参数
      if (pending) {
        const isBullet = /^[-*•]\s+/.test(normalized)
        const isParamLine =
          /^(?:元素选择器|选择器类型|选择器|验证码选择器|输入框选择器|iframe选择器|输入内容|输入文本|输入值|文本内容|文本|内容|值|变量名?|输出变量名?|超时时间?|等待时间?|重试次数?|保存路径|保存目录|文件路径|文件名|文件类型|文件编码|编码|格式|画质|质量|路径|属性名称?|URL|地址|按键|修饰键|朗读文本|主题|收件人|发件人|SMTP服务器|端口|账号|密码|坐标|X坐标|Y坐标|X|Y|宽度|高度|iframeSelector|selectorType|selector|value|text|url|variableName|outputVariable|fileName|filePath|path|savePath|timeout|quality|speed|pitch|volume|modifiers|key)(?:\s*(?:[:：=]|为|是))/i.test(
            withoutBullet
          )
        if (isBullet || isParamLine) {
          pending.descParts.push(withoutBullet)
        }
      }
    }

    flushPending()
    return steps
  }

  /**
   * 尝试把 AI 返回的 JSON 结构转换为步骤（支持 loop.children 与 switch.trueBranch/falseBranch 嵌套）
   * 兼容 Markdown 代码块以及 JSON 前后带有少量说明文字的情况
   */
  private tryParseJsonSteps(description: string): ParsedStep[] | null {
    let text = description.trim()
    const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
    if (fenceMatch && fenceMatch[1]) {
      text = fenceMatch[1].trim()
    } else {
      text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim()
    }

    let jsonText: string | null = null
    if (text.startsWith('[') || text.startsWith('{')) {
      jsonText = text
    } else {
      const arrayStart = text.indexOf('[')
      const arrayEnd = text.lastIndexOf(']')
      const objectStart = text.indexOf('{')
      const objectEnd = text.lastIndexOf('}')
      if (arrayStart !== -1 && arrayEnd > arrayStart) {
        jsonText = text.slice(arrayStart, arrayEnd + 1)
      } else if (objectStart !== -1 && objectEnd > objectStart) {
        jsonText = text.slice(objectStart, objectEnd + 1)
      }
    }
    if (!jsonText) return null

    try {
      const parsed = JSON.parse(jsonText)
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.steps)
          ? parsed.steps
          : Array.isArray(parsed?.nodes)
            ? parsed.nodes
            : null
      if (!list) return null

      return this.parseJsonStepList(list, 0)
    } catch {
      return null
    }
  }

  /**
   * 递归解析 JSON 步骤列表
   */
  private parseJsonStepList(items: any[], depth: number): ParsedStep[] {
    const steps: ParsedStep[] = []
    if (!Array.isArray(items) || depth > 6) return steps

    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const nodeType = this.resolveNodeType(
        String((item as any).type ?? (item as any).nodeType ?? (item as any).node_type ?? '')
      )
      if (!nodeType || nodeType === 'start' || nodeType === 'end') continue

      const desc = String(
        (item as any).description ??
          (item as any).desc ??
          (item as any).action ??
          (item as any).text ??
          ''
      )
      const explicitRaw = (item as any).parameters ?? (item as any).properties ?? {}
      const explicitParams = this.normalizeExplicitParameters(
        nodeType,
        explicitRaw && typeof explicitRaw === 'object' && !Array.isArray(explicitRaw)
          ? (explicitRaw as Record<string, any>)
          : {}
      )

      const step: ParsedStep = {
        index: 0,
        nodeType,
        description: desc || nodeType,
        parameters: {
          ...this.extractParameters(nodeType, desc || nodeType),
          ...explicitParams,
        },
      }

      const childrenRaw =
        (item as any).children ?? (item as any).body ?? (item as any).nodes ?? (item as any).steps

      if (nodeType === 'switch') {
        const trueRaw =
          (item as any).trueBranch ??
          (item as any).onTrue ??
          (item as any).true ??
          (item as any).branches?.true ??
          (item as any).branches?.trueBranch
        const falseRaw =
          (item as any).falseBranch ??
          (item as any).onFalse ??
          (item as any).false ??
          (item as any).branches?.false ??
          (item as any).branches?.falseBranch
        if (Array.isArray(trueRaw)) {
          step.trueBranch = this.parseJsonStepList(trueRaw, depth + 1)
        }
        if (Array.isArray(falseRaw)) {
          step.falseBranch = this.parseJsonStepList(falseRaw, depth + 1)
        }
        // 兼容 children 中通过 branchType 标记分支的写法
        if (!step.trueBranch && !step.falseBranch && Array.isArray(childrenRaw)) {
          const flatChildren = Array.isArray(childrenRaw) ? childrenRaw : []
          const trueItems = flatChildren.filter((child: any) => this.isTrueBranch(child))
          const falseItems = flatChildren.filter((child: any) => this.isFalseBranch(child))
          if (trueItems.length > 0 || falseItems.length > 0) {
            step.trueBranch = this.parseJsonStepList(trueItems, depth + 1)
            step.falseBranch = this.parseJsonStepList(falseItems, depth + 1)
          } else {
            step.trueBranch = this.parseJsonStepList(flatChildren, depth + 1)
          }
        }
      } else if (Array.isArray(childrenRaw)) {
        step.children = this.parseJsonStepList(childrenRaw, depth + 1)
      }

      steps.push(step)
    }

    steps.forEach((step, index) => {
      step.index = index + 1
    })
    return steps
  }

  private isTrueBranch(item: any): boolean {
    const value = String(item?.branchType ?? item?.branch ?? '').toLowerCase()
    return value === 'true' || value === 'yes' || value === 'ontrue' || value === '成立'
  }

  private isFalseBranch(item: any): boolean {
    const value = String(item?.branchType ?? item?.branch ?? '').toLowerCase()
    return value === 'false' || value === 'no' || value === 'onfalse' || value === '不成立'
  }

  /**
   * 匹配单行步骤，支持 "1. [browser] xxx"、"1、[browser] xxx"、
   * "(1)【browser】xxx"、"1. browser: xxx" 等格式
   */
  private matchStepLine(
    line: string
  ): { index: number; typeRaw: string; desc: string } | null {
    let index: number | null = null
    let rest = line

    const numMatch = rest.match(
      /^(?:步骤\s*)?(?:[\(（]\s*)?(\d+)\s*[\)）\.、．:：]\s*(.*)$/
    )
    if (numMatch) {
      index = parseInt(numMatch[1], 10)
      rest = numMatch[2].trim()
    }
    if (!rest) return null

    // [browser] / 【browser】 / (browser) / （browser）
    const bracketMatch = rest.match(/^[\[【]\s*([^\]】]+?)\s*[\]】]\s*(.*)$/)
    if (bracketMatch) {
      return {
        index: index ?? 0,
        typeRaw: bracketMatch[1],
        desc: bracketMatch[2].trim(),
      }
    }

    const parenMatch = rest.match(/^[\(（]\s*([^\)）]+?)\s*[\)）]\s*(.*)$/)
    if (parenMatch && this.resolveNodeType(parenMatch[1])) {
      return {
        index: index ?? 0,
        typeRaw: parenMatch[1],
        desc: parenMatch[2].trim(),
      }
    }

    // 有编号时允许 "1. browser: xxx" 或 "1. browser xxx"
    if (index !== null) {
      const colonMatch = rest.match(
        /^([A-Za-z][A-Za-z0-9_-]*|[\u4e00-\u9fa5]{1,10})\s*[:：]\s*(.*)$/
      )
      if (colonMatch && this.resolveNodeType(colonMatch[1])) {
        return {
          index,
          typeRaw: colonMatch[1],
          desc: colonMatch[2].trim(),
        }
      }

      const spaceMatch = rest.match(/^([A-Za-z][A-Za-z0-9_-]*)\s+(.+)$/)
      if (spaceMatch && this.resolveNodeType(spaceMatch[1])) {
        return {
          index,
          typeRaw: spaceMatch[1],
          desc: spaceMatch[2].trim(),
        }
      }
    }

    return null
  }

  /**
   * 规范化节点类型（未知类型返回 null，不再静默回退为 browser）
   */
  private resolveNodeType(type: string): FlowNode['type'] | null {
    if (!type) return null
    const raw = String(type).trim().replace(/^[\[【\(（]+|[\]】\)）]+$/g, '')
    const key = raw.toLowerCase().replace(/[\s_]+/g, '-')
    return NODE_TYPE_ALIASES[key] || NODE_TYPE_ALIASES[raw.toLowerCase()] || null
  }

  /**
   * 从描述中提取参数
   */
  private extractParameters(nodeType: string, description: string): Record<string, any> {
    const params: Record<string, any> = {}

    switch (nodeType) {
      case 'browser': {
        const url = this.extractUrl(description)
        let actionType = 'goto'
        if (url) {
          actionType = 'goto'
        } else if (/关闭|close/i.test(description)) {
          actionType = 'close'
        } else if (/刷新|重新加载|reload|refresh/i.test(description)) {
          actionType = 'reload'
        } else if (/后退|返回|back/i.test(description)) {
          actionType = 'back'
        } else if (/前进|forward/i.test(description)) {
          actionType = 'forward'
        } else if (/最大化|maximize/i.test(description)) {
          actionType = 'maximize'
        } else if (/最小化|minimize/i.test(description)) {
          actionType = 'minimize'
        } else if (/点击|click/i.test(description)) {
          actionType = 'click'
        } else if (/打开|访问|跳转|goto|navigate|open/i.test(description)) {
          actionType = 'goto'
        }

        params.actionType = actionType
        if (url) params.url = url
        if (actionType === 'click') {
          params.clickSelector =
            this.extractLabeled(description, ['点击选择器', '元素选择器', '选择器', 'clickSelector', 'selector']) || ''
          params.waitAfterClick = !/不等待|无需等待/.test(description)
          params.clickTimeout =
            this.extractSeconds(description, ['超时时间', '等待时间', '超时']) ??
            this.extractSeconds(description) ??
            5
        } else {
          params.waitAfterClick = true
          params.clickTimeout = 5
        }
        params.waitForLoad = !/不等待|无需等待/.test(description)
        params.timeout =
          this.extractSeconds(description, ['超时时间', '加载超时', '超时']) ?? 30
        params.width = this.extractLabeledNumber(description, ['宽度', 'width']) ?? 1280
        params.height = this.extractLabeledNumber(description, ['高度', 'height']) ?? 800
        params.userAgent =
          this.extractLabeled(description, ['用户代理', 'User-Agent', 'userAgent']) || ''
        break
      }

      case 'click': {
        params.selectorType = this.extractSelectorType(description) || 'css'
        params.selector = this.extractSelector(description) || ''
        params.iframeSelector =
          this.extractLabeled(description, ['iframe选择器', 'iframeSelector', 'iframe']) || ''
        params.waitAfterClick = /点击后等待|等待页面|等待加载|waitAfterClick/i.test(description)
          ? true
          : /无需等待|不等待/.test(description)
            ? false
            : false
        params.clickTimeout =
          this.extractSeconds(description, ['点击后等待时间', '超时时间', '等待时间', '超时']) ??
          this.extractSeconds(description) ??
          30
        break
      }

      case 'input': {
        params.selectorType = this.extractSelectorType(description) || 'css'
        params.selector = this.extractSelector(description) || ''
        params.iframeSelector =
          this.extractLabeled(description, ['iframe选择器', 'iframeSelector', 'iframe']) || ''

        let text = this.extractLabeled(description, [
          '输入内容',
          '输入文本',
          '输入值',
          '文本内容',
          '要输入的内容',
          '内容',
          '值',
          '文本',
          'text',
          'value',
        ])
        if (!text) {
          text = this.extractQuoted(description)
        }
        if (!text) {
          const fallback = description.match(
            /(?:输入|填写|键入)(?:关键词|内容|文本|文字|邮箱|用户名|密码)?\s*[:：]\s*([^，,；;（(]+)/
          )
          if (fallback) {
            text = this.cleanValue(fallback[1])
          }
        }
        params.text = text || ''
        params.clearFirst = !/不清空|保留原/.test(description)
        params.simulateTyping = !/不模拟|瞬间输入|直接填充/.test(description)
        params.typingDelay =
          this.extractLabeledNumber(description, ['输入延迟', '打字延迟', '延迟', 'typingDelay']) ??
          10
        params.waitAfterInput = /输入后等待|waitAfterInput/i.test(description)
        params.waitTimeout =
          this.extractSeconds(description, ['输入后等待时间', '等待时间', '超时']) ?? 5
        break
      }

      case 'extract': {
        params.selectorType = this.extractSelectorType(description) || 'css'
        params.selector = this.extractSelector(description) || ''

        let extractType = 'text'
        if (/表格|table/i.test(description)) {
          extractType = 'table'
        } else if (/列表|list/i.test(description)) {
          extractType = 'list'
        } else if (/html|HTML|源码|网页源码/.test(description)) {
          extractType = 'html'
        } else if (/属性|attribute/i.test(description)) {
          extractType = 'attribute'
        }

        params.extractType = extractType
        let attributeName = this.extractLabeled(description, [
          '属性名称',
          '属性名',
          '属性',
          'attributeName',
          'attribute',
        ])
        if (!attributeName && extractType === 'attribute') {
          if (/链接|href/i.test(description)) attributeName = 'href'
          else if (/图片|src/i.test(description)) attributeName = 'src'
          else if (/标题|title/i.test(description)) attributeName = 'title'
          else if (/值|value/i.test(description)) attributeName = 'value'
          else attributeName = 'href'
        }
        params.attributeName = attributeName || 'text'
        params.customAttributeName =
          this.extractLabeled(description, ['自定义属性名', 'customAttributeName']) || ''
        params.customDataAttribute =
          this.extractLabeled(description, ['数据属性名', 'customDataAttribute']) || ''
        params.headerSelector =
          this.extractLabeled(description, ['表头选择器', 'headerSelector']) || ''
        params.rowSelector =
          this.extractLabeled(description, ['数据行选择器', '行选择器', 'rowSelector']) || ''
        params.cellSelector =
          this.extractLabeled(description, ['单元格选择器', 'cellSelector']) || ''
        params.hasHeader = !/无表头|不包含表头|没有表头/.test(description)
        params.extractInnerHTML = /提取HTML|innerHTML/i.test(description)
        params.variableName =
          this.extractLabeled(description, [
            '存储变量名',
            '结果变量名',
            '输出变量名',
            '变量名称',
            '变量名',
            'variableName',
          ]) || `extract_${Date.now()}`
        params.trimContent = !/不去除|保留空白/.test(description)
        params.enableFilter = /过滤|filter/i.test(description)
        params.filterType = this.extractLabeled(description, ['过滤类型', 'filterType']) || 'regex'
        params.filterValue =
          this.extractLabeled(description, ['过滤条件', '过滤值', 'filterValue']) || ''
        params.filterCaseInsensitive = /忽略大小写/i.test(description)
        params.filterNumeric = /数值比较/i.test(description)
        params.waitForVisible = !/不等待可见|无需等待可见/.test(description)
        params.timeout =
          this.extractSeconds(description, ['超时时间', '超时']) ??
          this.extractSeconds(description) ??
          30
        break
      }

      case 'wait': {
        let waitType = 'timeout'
        if (/不可见|隐藏|消失|hidden/i.test(description)) waitType = 'hidden'
        else if (/可点击|clickable/i.test(description)) waitType = 'clickable'
        else if (/可见|显示|出现|visible/i.test(description)) waitType = 'visible'
        else if (/存在|exists/i.test(description)) waitType = 'exists'
        else if (/\d+\s*(?:秒|s\b|毫秒|ms)/i.test(description)) waitType = 'timeout'

        params.waitType = waitType
        params.selectorType = this.extractSelectorType(description) || 'css'
        params.selector = this.extractSelector(description) || ''
        params.reverse = /反向等待|reverse/i.test(description)
        const seconds =
          this.extractSeconds(description, ['超时时间', '等待时间', '超时']) ??
          this.extractSeconds(description)
        params.timeout = seconds ?? (waitType === 'timeout' ? 3 : 30)
        break
      }

      case 'keyboard': {
        let keyboardActionType = 'press'
        const isCombination =
          /组合键|快捷键|combination/i.test(description) ||
          /(?:ctrl|control|alt|shift|meta|win)\s*\+/i.test(description)
        if (isCombination) keyboardActionType = 'combination'
        else if (/输入文本|输入文字|键入文本|模拟输入|type/i.test(description)) {
          keyboardActionType = 'type'
        }
        params.keyboardActionType = keyboardActionType

        let key = this.extractLabeled(description, ['主按键', '按键', '键', 'key']) || ''
        let modifiers: string[] = []
        const combo = description.match(
          /((?:ctrl|control|alt|shift|meta|win|cmd)(?:\s*\+\s*[A-Za-z0-9]+)+)/i
        )
        if (combo) {
          const parts = combo[1].split('+').map(part => part.trim()).filter(Boolean)
          if (parts.length > 1) {
            key = parts[parts.length - 1]
            modifiers = parts.slice(0, -1).map(part => this.normalizeModifier(part))
          }
        }
        const modifierText = this.extractLabeled(description, ['修饰键', 'modifiers'])
        if (modifierText) {
          modifiers = modifierText
            .split(/[+，,\s]+/)
            .map(part => part.trim())
            .filter(Boolean)
            .map(part => this.normalizeModifier(part))
        }
        params.key = key
        params.modifiers = Array.from(new Set(modifiers))
        params.text =
          this.extractLabeled(description, ['输入文本', '输入内容', '文本内容', '内容', '文本', 'text']) ||
          this.extractQuoted(description) ||
          ''
        params.simulateTyping = !/不模拟|直接输入/.test(description)
        params.typingDelay =
          this.extractLabeledNumber(description, ['输入延迟', '打字延迟', '延迟', 'typingDelay']) ??
          10
        params.waitAfterInput = /输入后等待|等待输入完成|waitAfterInput/i.test(description)
        const waitMs = this.extractLabeled(description, ['输入后等待时间', '等待时间', 'waitTimeout'])
        params.waitTimeout = waitMs
          ? this.parseMilliseconds(waitMs) ?? 1000
          : this.extractMilliseconds(description) ?? 1000
        params.selector = this.extractSelector(description) || ''
        break
      }

      case 'mouse': {
        const x = this.extractCoordinate(description, 'x')
        const y = this.extractCoordinate(description, 'y')
        const positionMatch = description.match(/坐标[（(]\s*(-?\d+)\s*[,，]\s*(-?\d+)\s*[）)]/)
        params.actionType =
          /移动到坐标|坐标|moveToPosition/i.test(description) || x !== undefined || y !== undefined
            ? 'moveToPosition'
            : 'moveToElement'
        params.selector = this.extractSelector(description) || ''
        params.x = x ?? (positionMatch ? parseInt(positionMatch[1], 10) : 0)
        params.y = y ?? (positionMatch ? parseInt(positionMatch[2], 10) : 0)
        break
      }

      case 'desktop': {
        const x = this.extractCoordinate(description, 'x')
        const y = this.extractCoordinate(description, 'y')
        const posMatch = description.match(/[（(]\s*(-?\d+)\s*[,，]\s*(-?\d+)\s*[）)]/)
        params.x = x ?? (posMatch ? parseInt(posMatch[1], 10) : 0)
        params.y = y ?? (posMatch ? parseInt(posMatch[2], 10) : 0)
        if (/滚轮|滚动|scroll/i.test(description)) {
          params.actionType = 'scroll'
          params.scrollDirection = /向左|左滚/i.test(description)
            ? 'left'
            : /向右|右滚/i.test(description)
              ? 'right'
              : /向上|上滚/i.test(description)
                ? 'up'
                : 'down'
          params.scrollAmount =
            this.extractLabeledNumber(description, ['格数', '滚动格数', 'scrollAmount']) ?? 3
        } else if (/按键|快捷键|按下|key/i.test(description) && !/输入/.test(description)) {
          params.actionType = 'key'
          const keyMatch = description.match(/(?:按键|按下|快捷键)[:：\s]*([A-Za-z0-9+_]+)/)
          params.key = keyMatch ? keyMatch[1].split('+').pop() || '' : ''
          params.modifiers = []
        } else if (/移动鼠标|move/i.test(description)) {
          params.actionType = 'move'
        } else if (/输入|type/i.test(description) && !/点击/.test(description)) {
          params.actionType = 'type'
          params.text = this.extractQuoted(description) || ''
          params.typingDelay =
            this.extractLabeledNumber(description, ['输入延迟', '打字延迟', 'typingDelay']) ?? 20
        } else {
          params.actionType = 'click'
          params.button = /右键|right/i.test(description)
            ? 'right'
            : /中键|middle/i.test(description)
              ? 'middle'
              : 'left'
          params.clickCount =
            this.extractLabeledNumber(description, ['点击次数', 'clickCount']) ??
            (/双击/.test(description) ? 2 : 1)
        }
        params.delay =
          this.extractLabeledNumber(description, ['执行前等待', '延迟', 'delay']) ?? 0
        break
      }

      case 'scroll': {
        let actionType = 'scrollToBottom'
        if (/顶部|回到顶|scrollToTop/i.test(description)) actionType = 'scrollToTop'
        else if (/元素|选择器|scrollToElement/i.test(description)) actionType = 'scrollToElement'
        else if (/坐标|scrollToPosition/i.test(description)) actionType = 'scrollToPosition'
        else if (/底部|到底|向下|下滑|下滚|scrollToBottom/i.test(description)) {
          actionType = 'scrollToBottom'
        }
        params.actionType = actionType
        params.selectorType = this.extractSelectorType(description) || 'css'
        params.selector = this.extractSelector(description) || ''
        params.x = this.extractCoordinate(description, 'x') ?? 0
        params.y = this.extractCoordinate(description, 'y') ?? 0
        params.smooth = /平滑|smooth/i.test(description) && !/不平滑|瞬间滚动/.test(description)
        params.waitForScroll = !/不等待滚动/.test(description)
        params.timeout =
          this.extractSeconds(description, ['超时时间', '等待时间', '超时']) ??
          this.extractSeconds(description) ??
          30
        break
      }

      case 'screenshot': {
        let screenshotType = 'viewport'
        if (/全页|整页|fullPage|full-page/i.test(description)) screenshotType = 'fullPage'
        else if (/元素|element|选择器/i.test(description)) screenshotType = 'element'
        params.screenshotType = screenshotType
        params.selector = this.extractSelector(description) || ''
        let path = this.extractLabeled(description, ['保存路径', '文件路径', '路径', 'path'])
        if (!path) {
          const fileName = this.extractLabeled(description, ['文件名', 'fileName'])
          if (fileName) {
            path = /\.(png|jpe?g)$/i.test(fileName) ? fileName : `${fileName}.png`
          }
        }
        if (!path) path = this.extractPath(description)
        if (path && !/\.(png|jpe?g)$/i.test(path)) path = `${path}.png`
        params.path = path || `screenshot_${Date.now()}.png`
        params.quality =
          this.extractLabeledNumber(description, ['图片质量', '质量', 'quality']) ?? 90
        params.omitBackground = /透明背景|omitBackground|omit background/i.test(description)
        break
      }

      case 'export': {
        let exportType = 'excel'
        if (/csv/i.test(description)) exportType = 'csv'
        else if (/json/i.test(description)) exportType = 'json'
        else if (/pdf/i.test(description)) exportType = 'pdf'
        else if (/docx|word|文档/i.test(description)) exportType = 'docx'
        else if (/图片|image|png|jpe?g/i.test(description)) exportType = 'image'
        else if (/txt|纯文本|文本文件/i.test(description)) exportType = 'txt'
        else if (/excel|xlsx|表格/i.test(description)) exportType = 'excel'

        params.exportType = exportType
        params.fileName =
          this.extractLabeled(description, ['文件名', '文件名称', '名称', 'fileName']) ||
          `export_${Date.now()}`
        const variableName = this.extractLabeled(description, [
          '变量名',
          '数据源变量',
          'variableName',
        ])
        params.dataSource = variableName || /变量|variable/i.test(description) ? 'variable' : 'extract'
        params.variableName = variableName || ''
        params.sheetName =
          this.extractLabeled(description, ['工作表名', '工作表', 'sheetName']) || 'Sheet1'
        params.delimiter = this.extractLabeled(description, ['分隔符', 'delimiter']) || ','
        params.includeHeaders = !/不包含表头|无表头/.test(description)
        const encoding = this.extractLabeled(description, ['编码', 'encoding'])
        params.encoding = encoding
          ? encoding.toLowerCase().replace('utf8', 'utf-8')
          : 'utf-8'
        params.saveMode = /手动选择|select/i.test(description) ? 'select' : 'auto'
        params.savePath =
          this.extractLabeled(description, ['保存目录', '保存路径', '保存位置', 'savePath']) || ''
        params.title = this.extractLabeled(description, ['文档标题', '标题', 'title']) || '导出数据'
        params.pageSize = this.extractLabeled(description, ['页面大小', 'pageSize']) || 'A4'
        params.imageFormat = /jpe?g/i.test(description) ? 'jpeg' : 'png'
        break
      }

      case 'switch': {
        params.selector = this.extractSelector(description) || ''
        params.condition = this.detectCondition(description)
        params.value =
          this.extractLabeled(description, ['文本值', '期望值', '比较值', '值', '文本', 'value']) || ''
        params.timeout =
          this.extractSeconds(description, ['超时时间', '超时']) ??
          this.extractSeconds(description) ??
          30
        break
      }

      case 'loop': {
        let loopType = 'count'
        if (/元素|列表|每个|遍历|elements/i.test(description)) loopType = 'elements'
        else if (/条件|当.*时|直到|while|condition/i.test(description)) loopType = 'condition'
        else if (/\d+\s*次/.test(description)) loopType = 'count'
        params.loopType = loopType
        const countMatch = description.match(/(\d+)\s*次/)
        params.count = countMatch
          ? parseInt(countMatch[1], 10)
          : this.extractLabeledNumber(description, ['循环次数', '次数', 'count']) ?? 3
        params.selector = this.extractSelector(description) || ''
        params.variableName =
          this.extractLabeled(description, ['变量名', '循环变量', 'variableName']) || 'item'
        params.condition = this.detectCondition(description, true)
        params.timeout =
          this.extractSeconds(description, ['超时时间', '超时']) ??
          this.extractSeconds(description) ??
          30
        break
      }

      case 'captcha': {
        if (/百度|baidu/i.test(description)) params.provider = 'baidu'
        else if (/腾讯|tencent/i.test(description)) params.provider = 'tencent'
        else if (/阿里|aliyun/i.test(description)) params.provider = 'aliyun'
        else if (/有道|youdao/i.test(description)) params.provider = 'youdao'
        else if (/京峰|jfbym/i.test(description)) params.provider = 'jfbym'
        else if (/图图|ttshitu/i.test(description)) params.provider = 'ttshitu'
        else if (/自定义|custom/i.test(description)) params.provider = 'custom'
        else params.provider = 'baidu'

        if (/点击|click/i.test(description)) params.captchaType = 'click'
        else if (/滑动|滑块|slide/i.test(description)) params.captchaType = 'slide'
        else if (/旋转|rotate/i.test(description)) params.captchaType = 'rotate'
        else if (/选择|select/i.test(description)) params.captchaType = 'select'
        else if (/拼图|puzzle/i.test(description)) params.captchaType = 'puzzle'
        else if (/数学|math/i.test(description)) params.captchaType = 'math'
        else if (/中文|chinese/i.test(description)) params.captchaType = 'chinese'
        else params.captchaType = 'normal'

        if (/截图|screenshot/i.test(description)) params.captchaSource = 'screenshot'
        else if (/上传|upload/i.test(description)) params.captchaSource = 'upload'
        else params.captchaSource = 'element'

        params.captchaSelector =
          this.extractLabeled(description, ['验证码选择器', 'captchaSelector', '选择器']) || ''
        params.inputSelector =
          this.extractLabeled(description, ['输入框选择器', '自动输入选择器', 'inputSelector']) || ''
        params.resultVariable =
          this.extractLabeled(description, ['结果变量名', '结果变量', '变量名', '变量', 'resultVariable']) ||
          'captcha_result'
        params.autoInput = !/不自动输入|手动输入/.test(description)
        params.timeout =
          this.extractSeconds(description, ['超时时间', '识别超时', '超时']) ??
          this.extractSeconds(description) ??
          30
        const retryMatch = description.match(/重试\s*(\d+)\s*次/)
        params.retryCount = retryMatch
          ? parseInt(retryMatch[1], 10)
          : this.extractLabeledNumber(description, ['重试次数', 'retryCount']) ?? 2
        if (/停止|stop/i.test(description)) params.onFailure = 'stop'
        else if (/继续|continue/i.test(description)) params.onFailure = 'continue'
        else params.onFailure = 'manual'
        params.saveImage = /保存图片|saveImage/i.test(description)
        params.imagePath =
          this.extractLabeled(description, ['图片路径', '保存路径', 'imagePath']) ||
          './captcha_images/'
        params.screenshotType = /全页|整页|fullpage/i.test(description)
          ? 'fullpage'
          : 'viewport'
        params.x = this.extractCoordinate(description, 'x') ?? 0
        params.y = this.extractCoordinate(description, 'y') ?? 0
        params.width = this.extractLabeledNumber(description, ['宽度', 'width']) ?? 300
        params.height = this.extractLabeledNumber(description, ['高度', 'height']) ?? 100
        // apiKey / secretKey / apiUrl 由显式参数或用户后续在节点配置中填写，不强制清空
        break
      }

      case 'power': {
        if (/锁屏|锁定|lock/i.test(description)) params.actionType = 'lock'
        else if (/睡眠|休眠|sleep/i.test(description)) params.actionType = 'sleep'
        else if (/重启|重新启动|restart|reboot/i.test(description)) params.actionType = 'restart'
        else if (/关机|关闭电脑|shutdown|poweroff/i.test(description)) params.actionType = 'shutdown'
        else params.actionType = 'lock'
        params.force = /强制|force/i.test(description)
        params.description = description
        break
      }

      case 'filereader': {
        params.filePath =
          this.extractLabeled(description, [
            '文件路径',
            '文件地址',
            '路径',
            'filePath',
            'file',
          ]) || this.extractPath(description) || ''

        let fileType = 'auto'
        if (/pdf/i.test(description)) fileType = 'pdf'
        else if (/docx/i.test(description)) fileType = 'docx'
        else if (/\bdoc\b/i.test(description)) fileType = 'doc'
        else if (/txt|纯文本|文本文件/i.test(description)) fileType = 'txt'
        else {
          const labeledType = this.extractLabeled(description, ['文件类型', 'fileType'])
          if (labeledType) fileType = labeledType.toLowerCase()
        }
        params.fileType = fileType

        let fileEncoding = 'auto'
        if (/gb2312/i.test(description)) fileEncoding = 'gb2312'
        else if (/gbk/i.test(description)) fileEncoding = 'gbk'
        else if (/utf-?8/i.test(description)) fileEncoding = 'utf8'
        params.fileEncoding = fileEncoding

        params.outputVariable =
          this.extractLabeled(description, [
            '输出变量名',
            '输出变量',
            '结果变量名',
            '变量名',
            'outputVariable',
          ]) || 'fileContent'
        params.includeMetadata = /元数据|metadata/i.test(description)
        params.extractImages = /提取图片|图片/i.test(description)
        params.extractTables = /提取表格|表格/i.test(description)
        break
      }

      case 'voice': {
        let voiceText =
          this.extractLabeled(description, [
            '朗读文本',
            '语音文本',
            '文本内容',
            '要朗读的文本',
            '文本',
            '内容',
            'voiceText',
            'text',
          ]) || this.extractQuoted(description)
        if (!voiceText) {
          const fallback = description.match(
            /(?:朗读|播报|说出|语音合成|合成语音|speak|say)(?:文本|内容)?\s*[:：]?\s*([^（(，,；;]+)/i
          )
          if (fallback) {
            const candidate = this.cleanValue(fallback[1])
            if (candidate && !/^(?:出来|一下|语音|文本)$/.test(candidate)) {
              voiceText = candidate
            }
          }
        }
        params.voiceText = voiceText || ''
        // 默认走本地 Kokoro 引擎；仅当描述明确指定在线/系统语音时才切换
        params.voiceType = /在线|online/i.test(description)
          ? 'online'
          : /系统|system/i.test(description)
            ? 'system'
            : 'kokoro'

        let language = 'zh-CN'
        if (/繁体|zh-TW/i.test(description)) language = 'zh-TW'
        else if (/英语.*(英|UK)|en-GB|英式/i.test(description)) language = 'en-GB'
        else if (/英文|英语|en-US/i.test(description)) language = 'en-US'
        else if (/日语|ja-JP|japanese/i.test(description)) language = 'ja-JP'
        else if (/韩语|ko-KR|korean/i.test(description)) language = 'ko-KR'
        else if (/中文|普通话|zh-CN/i.test(description)) language = 'zh-CN'
        params.language = language
        // Kokoro 默认音色 zf_001；系统语音仍为 default
        params.voice =
          this.extractLabeled(description, ['语音', '发音人', 'voice']) ||
          (params.voiceType === 'kokoro' ? 'zf_001' : 'default')

        params.speed =
          this.extractLabeledNumber(description, ['语速', 'speed']) ?? 1.0
        params.pitch =
          this.extractLabeledNumber(description, ['音调', 'pitch']) ?? 1.0
        let volume = this.extractLabeledNumber(description, ['音量', 'volume'])
        if (volume === undefined) {
          const volumePercent = description.match(/音量\s*[:：]?\s*(\d+)\s*%/)
          if (volumePercent) volume = parseInt(volumePercent[1], 10) / 100
        } else if (volume > 1) {
          volume = volume / 100
        }
        params.volume = volume ?? 0.8
        params.outputFile =
          this.extractLabeled(description, ['输出文件', '输出路径', '保存路径', 'outputFile']) || ''
        params.playImmediately = !/不播放|仅保存|不要播放|save only/i.test(description)
        break
      }

      case 'collect-images': {
        params.selector =
          this.extractSelector(description) ||
          this.extractLabeled(description, ['元素选择器', '图片选择器', '相似元素选择器', 'selector']) ||
          ''
        const attr = (
          this.extractLabeled(description, ['提取属性', '图片属性', 'attr']) || ''
        ).toLowerCase()
        params.attr = ['auto', 'src', 'data-src', 'background-image'].includes(attr) ? attr : 'auto'
        params.baseUrl =
          this.extractLabeled(description, ['基准URL', '基准地址', 'baseUrl']) || ''
        params.dedupe = !/不去重|保留重复|no\s*dedupe/i.test(description)
        params.outputVariable =
          this.extractLabeled(description, ['输出变量名', '输出变量', 'outputVariable']) ||
          'imageUrls'
        params.timeout =
          this.extractSeconds(description, ['超时时间', '超时']) ??
          this.extractSeconds(description) ??
          30
        break
      }

      case 'download-file': {
        params.downloadMode =
          /点击|click/i.test(description) && !/url\s*下载|链接\s*下载/i.test(description)
            ? 'click'
            : 'url'
        params.url =
          this.extractUrl(description) ||
          this.extractLabeled(description, ['下载地址', '文件链接', '下载链接', 'url']) ||
          ''
        params.selector = this.extractSelector(description) || ''
        params.saveDir =
          this.extractLabeled(description, [
            '保存目录',
            '保存文件夹',
            '下载目录',
            '保存到',
            'saveDir',
          ]) ||
          this.extractPath(description) ||
          ''
        params.fileName = this.extractLabeled(description, ['文件名', 'fileName']) || ''
        const overwrite = (
          this.extractLabeled(description, ['同名处理', '覆盖策略', 'overwrite']) || ''
        ).toLowerCase()
        params.overwrite = ['rename', 'overwrite', 'skip'].includes(overwrite)
          ? overwrite
          : /覆盖|overwrite/i.test(description)
            ? 'overwrite'
            : /跳过|skip/i.test(description)
              ? 'skip'
              : 'rename'
        params.waitComplete = !/不等待完成|无需等待完成|后台下载/.test(description)
        params.timeout =
          this.extractSeconds(description, ['下载超时', '超时时间', '超时']) ?? 300
        params.clickTimeout =
          this.extractSeconds(description, ['点击超时', '点击等待超时', '点击等待时间']) ?? 30
        params.reuseSession = !/不复用|新会话|独立会话/.test(description)
        params.outputVariable =
          this.extractLabeled(description, ['输出变量名', '输出变量', 'outputVariable']) ||
          'downloadPath'
        break
      }

      case 'video-download': {
        params.url =
          this.extractUrl(description) ||
          this.extractLabeled(description, ['视频链接', '链接', 'url']) ||
          ''
        params.savePath =
          this.extractLabeled(description, [
            '保存路径',
            '保存目录',
            '下载目录',
            '保存到',
            '路径',
            'savePath',
          ]) || this.extractPath(description) || 'D:\\Downloads'
        if (/音频|audio|mp3/i.test(description)) params.quality = 'audio'
        else if (/1080/i.test(description)) params.quality = '1080'
        else if (/720/i.test(description)) params.quality = '720'
        else params.quality = 'best'
        params.downloadDanmaku = !/不下载弹幕|不要弹幕/.test(description)
        params.downloadSubtitle = /字幕|subtitle/i.test(description)
        params.downloadThumbnail = !/不下载封面|不要封面/.test(description)
        params.cookie = this.extractLabeled(description, ['cookie', 'Cookie']) || ''
        break
      }

      case 'video-convert': {
        params.inputPath =
          this.extractLabeled(description, [
            '输入文件',
            '输入视频',
            '输入路径',
            '源文件',
            '文件路径',
            'inputPath',
          ]) || this.extractPath(description) || ''
        let outputFormat = 'mp4'
        if (/mkv/i.test(description)) outputFormat = 'mkv'
        else if (/mov/i.test(description)) outputFormat = 'mov'
        else if (/avi/i.test(description)) outputFormat = 'avi'
        else if (/mp3/i.test(description)) outputFormat = 'mp3'
        else if (/wav/i.test(description)) outputFormat = 'wav'
        else if (/mp4/i.test(description)) outputFormat = 'mp4'
        else {
          const labeledFormat = this.extractLabeled(description, ['输出格式', '格式', 'outputFormat'])
          if (labeledFormat) outputFormat = labeledFormat.toLowerCase()
        }
        params.outputFormat = outputFormat
        params.outputDir =
          this.extractLabeled(description, ['输出目录', '输出文件夹', 'outputDir']) || ''
        params.outputPath =
          this.extractLabeled(description, ['输出路径', '输出文件', 'outputPath']) || ''
        params.overwrite = !/不覆盖|跳过已存在/.test(description)
        break
      }

      case 'email': {
        const hostMatch = description.match(/\b(?:smtp\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|cn|net|org)\b/i)
        params.host =
          this.extractLabeled(description, ['SMTP服务器', 'SMTP', '服务器', 'host']) ||
          (hostMatch && /smtp/i.test(description) ? hostMatch[0] : '')
        params.port =
          this.extractLabeledNumber(description, ['端口', 'port']) ??
          (params.host ? (/\b465\b/.test(description) ? 465 : 465) : 465)
        params.secure = !/不加密|非SSL|secure\s*[:：]\s*false/i.test(description)
        params.user =
          this.extractLabeled(description, ['邮箱账号', '账号', '用户名', 'user']) || ''
        params.pass =
          this.extractLabeled(description, ['授权码', '密码', 'pass', 'password']) || ''
        params.from = this.extractLabeled(description, ['发件人', 'from']) || ''
        params.to = this.extractLabeled(description, ['收件人', '收件邮箱', 'to']) || ''
        params.subject = this.extractLabeled(description, ['邮件主题', '主题', '标题', 'subject']) || ''
        params.text = this.extractLabeled(description, ['正文', '邮件内容', '内容', 'text']) || ''
        params.html = this.extractLabeled(description, ['HTML内容', 'html']) || ''
        break
      }

      case 'llm': {
        const source = this.extractLabeled(description, ['输入来源', 'inputSource'])
        params.inputSource =
          source === 'text' || /固定文本/.test(String(source || ''))
            ? 'text'
            : source === 'lastExtract' || /最近.*提取/.test(String(source || ''))
              ? 'lastExtract'
              : 'variable'
        params.inputVariable =
          this.extractLabeled(description, ['输入变量', 'inputVariable']) || ''
        params.inputText = this.extractLabeled(description, ['输入文本', 'inputText']) || ''
        params.systemPrompt =
          this.extractLabeled(description, ['系统提示词', 'systemPrompt']) || ''
        params.userPrompt =
          this.extractLabeled(description, ['用户提示词', 'userPrompt', '提示词']) || ''
        params.apiUrl = this.extractUrl(description) || ''
        params.apiKey = '' // 凭据始终留空，由用户在节点配置中填写
        params.model =
          this.extractLabeled(description, ['模型名称', '模型', 'model']) || ''
        params.requestFormat =
          this.extractLabeled(description, ['请求格式', 'requestFormat']) || 'openai'
        params.responsePath =
          this.extractLabeled(description, ['响应路径', 'responsePath']) || ''
        params.outputVariable =
          this.extractLabeled(description, ['输出变量', 'outputVariable']) || 'llm_result'
        params.outputFormat =
          this.extractLabeled(description, ['输出格式', 'outputFormat']) || 'text'
        break
      }
    }

    // 文本模式下也识别 parameters 中列出的英文参数名（如 timeout: 10、waitAfterClick: true）
    const explicitParams = this.extractExplicitKeyValues(nodeType, description)
    return { ...params, ...explicitParams }
  }

  /**
   * 获取节点在注册表中的参数定义
   */
  private getNodeParamDefinitions(nodeType: string): NodeParameter[] {
    try {
      const info = NodeRegistryService.getInstance().getNodeType(nodeType)
      return info?.parameters || []
    } catch {
      return []
    }
  }

  /**
   * 规范化 JSON parameters：只保留注册表声明过的字段，并按类型转换
   */
  private normalizeExplicitParameters(
    nodeType: string,
    rawParams: Record<string, any>
  ): Record<string, any> {
    const definitions = this.getNodeParamDefinitions(nodeType)
    if (!definitions.length) return {}
    const result: Record<string, any> = {}

    for (const definition of definitions) {
      if (!(definition.name in rawParams)) continue
      const normalized = this.coerceParameterValue(definition, rawParams[definition.name])
      if (normalized !== undefined) {
        result[definition.name] = normalized
      }
    }
    return result
  }

  /**
   * 按参数类型转换参数值
   */
  private coerceParameterValue(definition: NodeParameter, value: any): any {
    if (value === undefined || value === null) return undefined

    if (definition.name === 'modifiers') {
      if (Array.isArray(value)) {
        return value.map(item => this.normalizeModifier(String(item))).filter(Boolean)
      }
      const text = String(value).trim()
      if (!text) return []
      return text
        .split(/[+，,\s]+/)
        .map(item => item.trim())
        .filter(Boolean)
        .map(item => this.normalizeModifier(item))
    }

    switch (definition.type) {
      case 'number': {
        if (typeof value === 'number') {
          return Number.isFinite(value) ? value : undefined
        }
        const match = String(value).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
        return match ? parseFloat(match[0]) : undefined
      }
      case 'boolean': {
        if (typeof value === 'boolean') return value
        if (typeof value === 'number') return value !== 0
        const text = String(value).trim().toLowerCase()
        if (['true', '1', 'yes', 'y', '是', '开启', '启用'].includes(text)) return true
        if (['false', '0', 'no', 'n', '否', '关闭', '禁用'].includes(text)) return false
        return undefined
      }
      case 'select': {
        const text = String(value).trim()
        if (!definition.options || definition.options.length === 0) return text
        const normalized = text.toLowerCase().replace(/[\s_-]/g, '')
        const matched = definition.options.find(
          option => option.toLowerCase().replace(/[\s_-]/g, '') === normalized
        )
        return matched
      }
      default: {
        const text = Array.isArray(value)
          ? value.join(', ')
          : typeof value === 'object'
            ? JSON.stringify(value)
            : String(value)
        const stripped = text.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
        return stripped
      }
    }
  }

  /**
   * 从文本描述中提取 "英文参数名: 值" 形式的显式参数（兼容旧版文本输出和 AI 混用参数名的情况）
   */
  private extractExplicitKeyValues(nodeType: string, description: string): Record<string, any> {
    const definitions = this.getNodeParamDefinitions(nodeType)
    if (!definitions.length || !description) return {}

    const names = definitions
      .map(definition => definition.name)
      .sort((a, b) => b.length - a.length)
    const namePattern = names.map(name => this.escapeRegExp(name)).join('|')
    const pattern = new RegExp(`(?<![A-Za-z0-9_])(?:${namePattern})\\s*[:：=]\\s*`, 'gi')

    const matches: Array<{ name: string; start: number; valueStart: number }> = []
    let match: RegExpExecArray | null
    while ((match = pattern.exec(description)) !== null) {
      const rawName = match[0].replace(/\s*[:：=]\s*$/, '').trim()
      const canonical = names.find(name => name.toLowerCase() === rawName.toLowerCase())
      if (!canonical) continue
      matches.push({ name: canonical, start: match.index, valueStart: pattern.lastIndex })
    }
    if (matches.length === 0) return {}

    const spaceDelimitedFields = new Set([
      'url', 'selector', 'selectorType', 'attributeName', 'customAttributeName',
      'customDataAttribute', 'headerSelector', 'rowSelector', 'cellSelector',
      'clickSelector', 'iframeSelector', 'captchaSelector', 'inputSelector',
      'variableName', 'outputVariable', 'resultVariable', 'fileName', 'filePath',
      'savePath', 'path', 'outputFile', 'imagePath', 'outputDir', 'outputPath',
      'inputPath', 'saveDir', 'baseUrl', 'host', 'user', 'pass', 'to', 'from', 'subject', 'cookie',
      'voice', 'key', 'apiKey', 'secretKey', 'apiUrl', 'title',
      'encoding', 'sheetName', 'delimiter'
    ])

    const result: Record<string, any> = {}
    for (let i = 0; i < matches.length; i++) {
      const current = matches[i]
      const nextStart = i + 1 < matches.length ? matches[i + 1].start : description.length
      const definition = definitions.find(def => def.name === current.name)
      if (!definition) continue

      let rawValue = description.slice(current.valueStart, nextStart).trim()
      rawValue = rawValue.replace(/[\r\n]+/g, ' ').trim()
      rawValue = rawValue.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim()

      if (definition.type === 'number' || definition.type === 'boolean' || definition.type === 'select') {
        rawValue = rawValue.replace(/[，,；;。].*$/, '').trim()
        rawValue = rawValue.split(/\s+/)[0] || ''
      } else if (spaceDelimitedFields.has(current.name)) {
        rawValue = rawValue.split(/\s+/)[0] || ''
      }

      if (!rawValue) continue
      const coerced = this.coerceParameterValue(definition, rawValue)
      if (coerced !== undefined) {
        result[current.name] = coerced
      }
    }
    return result
  }

  /**
   * 转换为流程节点
   */
  private convertToNodes(steps: ParsedStep[]): FlowNode[] {
    const nodes: FlowNode[] = []
    const timestamp = Date.now()
    let idCounter = 0
    const nextNodeId = () => `node_${timestamp}_${idCounter++}`

    // 添加开始节点
    nodes.push({
      id: `node_${timestamp}_start`,
      type: 'start',
      x: this.startX,
      y: this.startY,
      text: '开始',
      properties: {
        name: '开始',
        nodeType: 'start',
      },
    })

    const createStepNodes = (
      step: ParsedStep,
      x: number,
      y: number,
      parentId?: string,
      branchType?: 'true' | 'false'
    ): FlowNode[] => {
      const nodeId = nextNodeId()
      const nodeText = this.getNodeText(step)
      const properties: Record<string, any> = {
        name: nodeText,
        nodeType: step.nodeType,
        ...this.getNodeProperties(step.nodeType, step.parameters),
      }
      if (parentId) properties.parentId = parentId
      if (branchType) properties.branchType = branchType

      const result: FlowNode[] = [
        {
          id: nodeId,
          type: step.nodeType,
          x,
          y,
          text: nodeText,
          properties: properties as FlowNode['properties'],
        },
      ]

      const placeChildren = (
        list: ParsedStep[] | undefined,
        childX: number,
        childBranchType?: 'true' | 'false'
      ) => {
        if (!list || list.length === 0) return
        let childY = y
        for (const child of list) {
          result.push(...createStepNodes(child, childX, childY, nodeId, childBranchType))
          const hasNested = Boolean(
            child.children?.length || child.trueBranch?.length || child.falseBranch?.length
          )
          childY += this.nodeSpacing * (hasNested ? 2 : 1)
        }
      }

      if (step.children?.length) {
        placeChildren(step.children, x + 260)
      }
      if (step.trueBranch?.length) {
        placeChildren(step.trueBranch, x + 260, 'true')
      }
      if (step.falseBranch?.length) {
        placeChildren(step.falseBranch, x + 520, 'false')
      }

      return result
    }

    // 添加步骤节点（顶层链式排列，控制流子步骤以 parentId 挂在父节点上）
    let cursorY = this.startY + this.nodeSpacing
    for (const step of steps) {
      nodes.push(...createStepNodes(step, this.startX, cursorY))
      cursorY += this.nodeSpacing
    }

    // 添加结束节点
    nodes.push({
      id: `node_${timestamp}_end`,
      type: 'end',
      x: this.startX,
      y: cursorY,
      text: '结束',
      properties: {
        name: '结束',
        nodeType: 'end',
      },
    })

    return nodes
  }

  /**
   * 获取节点文本
   */
  private getNodeText(step: ParsedStep): string {
    const maxLength = 20
    if (step.description.length > maxLength) {
      return step.description.substring(0, maxLength) + '...'
    }
    return step.description
  }

  /**
   * 获取节点属性（与节点配置组件和执行器保持一致）
   */
  private getNodeProperties(nodeType: string, params: Record<string, any>): Record<string, any> {
    switch (nodeType) {
      case 'browser':
        return {
          actionType: params.actionType || 'goto',
          url: params.url || '',
          clickSelector: params.clickSelector || '',
          waitForLoad: params.waitForLoad !== false,
          timeout: params.timeout ?? 30,
          width: params.width ?? 1280,
          height: params.height ?? 800,
          headless: params.headless === true,
          incognito: params.incognito === true,
          userAgent: params.userAgent || '',
          sessionName: params.sessionName || '',
          waitAfterClick: params.waitAfterClick ?? true,
          clickTimeout: params.clickTimeout ?? 5,
        }

      case 'click':
        return {
          selectorType: params.selectorType || 'css',
          selector: params.selector || '',
          iframeSelector: params.iframeSelector || '',
          waitAfterClick: params.waitAfterClick ?? false,
          clickTimeout: params.clickTimeout ?? 30,
        }

      case 'input':
        return {
          selectorType: params.selectorType || 'css',
          selector: params.selector || '',
          iframeSelector: params.iframeSelector || '',
          text: params.text || '',
          clearFirst: params.clearFirst !== false,
          simulateTyping: params.simulateTyping !== false,
          typingDelay: params.typingDelay ?? 10,
          waitAfterInput: params.waitAfterInput === true,
          waitTimeout: params.waitTimeout ?? 5,
        }

      case 'extract':
        return {
          extractType: params.extractType || 'text',
          selectorType: params.selectorType || 'css',
          selector: params.selector || '',
          attributeName:
            params.attributeName || (params.extractType === 'attribute' ? 'href' : 'text'),
          customAttributeName: params.customAttributeName || '',
          customDataAttribute: params.customDataAttribute || '',
          headerSelector: params.headerSelector || '',
          rowSelector: params.rowSelector || '',
          cellSelector: params.cellSelector || '',
          hasHeader: params.hasHeader !== false,
          extractInnerHTML: params.extractInnerHTML === true,
          variableName: params.variableName || `extract_${Date.now()}`,
          trimContent: params.trimContent !== false,
          enableFilter: params.enableFilter === true,
          filterType: params.filterType || 'regex',
          filterValue: params.filterValue || '',
          filterCaseInsensitive: params.filterCaseInsensitive === true,
          filterNumeric: params.filterNumeric === true,
          waitForVisible: params.waitForVisible !== false,
          timeout: params.timeout ?? 30,
        }

      case 'wait':
        return {
          waitType: params.waitType || 'timeout',
          timeout: params.timeout ?? 3,
          selector: params.selector || '',
          selectorType: params.selectorType || 'css',
          reverse: params.reverse === true,
        }

      case 'screenshot':
        return {
          screenshotType: params.screenshotType || 'viewport',
          selector: params.selector || '',
          path: params.path || `screenshot_${Date.now()}.png`,
          quality: params.quality ?? 90,
          omitBackground: params.omitBackground === true,
        }

      case 'scroll':
        return {
          actionType: params.actionType || 'scrollToBottom',
          selector: params.selector || '',
          selectorType: params.selectorType || 'css',
          x: params.x ?? 0,
          y: params.y ?? 0,
          smooth: params.smooth === true,
          waitForScroll: params.waitForScroll !== false,
          timeout: params.timeout ?? 30,
        }

      case 'keyboard':
        return {
          keyboardActionType: params.keyboardActionType || 'press',
          key: params.key || '',
          modifiers: Array.isArray(params.modifiers) ? params.modifiers : [],
          text: params.text || '',
          simulateTyping: params.simulateTyping !== false,
          typingDelay: params.typingDelay ?? 10,
          waitAfterInput: params.waitAfterInput === true,
          waitTimeout: params.waitTimeout ?? 1000,
          selector: params.selector || '',
        }

      case 'desktop':
        return {
          actionType: params.actionType || 'click',
          x: params.x ?? 0,
          y: params.y ?? 0,
          button: params.button || 'left',
          clickCount: params.clickCount ?? 1,
          text: params.text || '',
          typingDelay: params.typingDelay ?? 20,
          key: params.key || '',
          modifiers: Array.isArray(params.modifiers) ? params.modifiers : [],
          scrollDirection: params.scrollDirection || 'down',
          scrollAmount: params.scrollAmount ?? 3,
          delay: params.delay ?? 0,
        }

      case 'mouse':
        return {
          actionType: params.actionType || 'moveToElement',
          selector: params.selector || '',
          x: params.x ?? 0,
          y: params.y ?? 0,
        }

      case 'export':
        return {
          exportType: params.exportType || 'excel',
          fileName: params.fileName || `export_${Date.now()}`,
          dataSource: params.dataSource || 'extract',
          variableName: params.variableName || '',
          sheetName: params.sheetName || 'Sheet1',
          delimiter: params.delimiter || ',',
          includeHeaders: params.includeHeaders !== false,
          encoding: params.encoding || 'utf-8',
          saveMode: params.saveMode || 'auto',
          savePath: params.savePath || '',
          title: params.title || '导出数据',
          pageSize: params.pageSize || 'A4',
          imageFormat: params.imageFormat || 'png',
        }

      case 'loop':
        return {
          loopType: params.loopType || 'count',
          count: params.count ?? 3,
          selector: params.selector || '',
          variableName: params.variableName || 'item',
          condition: params.condition || 'exists',
          timeout: params.timeout ?? 30,
        }

      case 'switch':
        return {
          selector: params.selector || '',
          condition: params.condition || 'exists',
          value: params.value || '',
          timeout: params.timeout ?? 30,
        }

      case 'captcha':
        return {
          provider: params.provider || 'baidu',
          apiKey: params.apiKey || '',
          secretKey: params.secretKey || '',
          apiUrl: params.apiUrl || '',
          captchaSource: params.captchaSource || 'element',
          captchaSelector: params.captchaSelector || '',
          screenshotType: params.screenshotType || 'viewport',
          x: params.x ?? 0,
          y: params.y ?? 0,
          width: params.width ?? 300,
          height: params.height ?? 100,
          captchaType: params.captchaType || 'normal',
          resultVariable: params.resultVariable || 'captcha_result',
          inputSelector: params.inputSelector || '',
          autoInput: params.autoInput !== false,
          timeout: params.timeout ?? 30,
          retryCount: params.retryCount ?? 2,
          onFailure: params.onFailure || 'manual',
          saveImage: params.saveImage === true,
          imagePath: params.imagePath || './captcha_images/',
        }

      case 'power':
        return {
          actionType: params.actionType || 'lock',
          force: params.force === true,
          description: params.description || '',
        }

      case 'fileReader':
        return {
          filePath: params.filePath || '',
          fileType: params.fileType || 'auto',
          fileEncoding: params.fileEncoding || 'auto',
          outputVariable: params.outputVariable || 'fileContent',
          includeMetadata: params.includeMetadata === true,
          extractImages: params.extractImages === true,
          extractTables: params.extractTables === true,
        }

      case 'voice': {
        const voiceType = params.voiceType || 'kokoro'
        return {
          voiceText: params.voiceText || '',
          voiceType,
          language: params.language || 'zh-CN',
          // kokoro 模式默认音色 zf_001，其它模式 default
          voice: params.voice || (voiceType === 'kokoro' ? 'zf_001' : 'default'),
          speed: params.speed ?? 1.0,
          pitch: params.pitch ?? 1.0,
          volume: params.volume ?? 0.8,
          outputFile: params.outputFile || '',
          playImmediately: params.playImmediately !== false,
        }
      }

      case 'collect-images': {
        const attr = String(params.attr || 'auto').toLowerCase()
        return {
          selector: params.selector || '',
          attr: ['auto', 'src', 'data-src', 'background-image'].includes(attr) ? attr : 'auto',
          baseUrl: params.baseUrl || '',
          dedupe: params.dedupe !== false,
          outputVariable: params.outputVariable || 'imageUrls',
          timeout: params.timeout ?? 30,
        }
      }

      case 'download-file': {
        const overwrite = String(params.overwrite || 'rename').toLowerCase()
        return {
          downloadMode: params.downloadMode === 'click' ? 'click' : 'url',
          url: params.url || '',
          selector: params.selector || '',
          saveDir: params.saveDir || '',
          fileName: params.fileName || '',
          overwrite: ['rename', 'overwrite', 'skip'].includes(overwrite) ? overwrite : 'rename',
          waitComplete: params.waitComplete !== false,
          timeout: params.timeout ?? 300,
          clickTimeout: params.clickTimeout ?? 30,
          reuseSession: params.reuseSession !== false,
          outputVariable: params.outputVariable || 'downloadPath',
        }
      }

      case 'video-download':
        return {
          url: params.url || '',
          savePath: params.savePath || 'D:\\Downloads',
          quality: params.quality || 'best',
          downloadDanmaku: params.downloadDanmaku !== false,
          downloadSubtitle: params.downloadSubtitle === true,
          downloadThumbnail: params.downloadThumbnail !== false,
          cookie: params.cookie || '',
        }

      case 'video-convert':
        return {
          inputPath: params.inputPath || '',
          outputFormat: params.outputFormat || 'mp4',
          outputDir: params.outputDir || '',
          outputPath: params.outputPath || '',
          overwrite: params.overwrite !== false,
        }

      case 'email':
        return {
          host: params.host || '',
          port: params.port ?? 465,
          secure: params.secure !== false,
          user: params.user || '',
          pass: params.pass || '',
          from: params.from || '',
          to: params.to || '',
          subject: params.subject || '',
          text: params.text || '',
          html: params.html || '',
        }

      case 'llm':
        return {
          inputSource: params.inputSource || 'variable',
          inputVariable: params.inputVariable || '',
          inputText: params.inputText || '',
          systemPrompt: params.systemPrompt || '',
          userPrompt: params.userPrompt || '',
          apiUrl: params.apiUrl || '',
          apiKey: '', // 不生成或回填任何密钥
          model: params.model || '',
          requestFormat: params.requestFormat || 'openai',
          customHeaders: params.customHeaders || '',
          requestTemplate: params.requestTemplate || '',
          responsePath: params.responsePath || '',
          temperature: params.temperature ?? 0.7,
          maxTokens: params.maxTokens ?? 4096,
          timeout: params.timeout ?? 300,
          outputVariable: params.outputVariable || 'llm_result',
          outputFormat: params.outputFormat || 'text',
          syncLastExtract: params.syncLastExtract !== false,
        }

      default:
        return {}
    }
  }

  // ==================== 文本提取工具 ====================

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  /**
   * 清理参数值尾部的中文标点、右括号、Markdown 标记等
   */
  private cleanValue(raw?: unknown): string {
    if (raw === undefined || raw === null) return ''
    let value = String(raw).trim()
    if (!value) return ''

    value = value.replace(/^\*+|\*+$/g, '').replace(/^`+|`+$/g, '').trim()
    value = value.replace(/^[`"'“”‘’]+/, '').replace(/[`"'“”‘’]+$/, '').trim()

    let previous = ''
    while (previous !== value) {
      previous = value
      value = value.replace(/[）】」』》〉，,。；;、\s]+$/g, '')
      while (value.endsWith(')') && this.countChar(value, ')') > this.countChar(value, '(')) {
        value = value.slice(0, -1).trim()
      }
      while (value.endsWith(']') && this.countChar(value, ']') > this.countChar(value, '[')) {
        value = value.slice(0, -1).trim()
      }
      value = value.replace(/[`*]+$/g, '').trim()
    }
    return value
  }

  private countChar(value: string, char: string): number {
    return value.split(char).length - 1
  }

  /**
   * 提取 "标签：值" 形式参数；遇到下一个参数标签会截断
   */
  private extractLabeled(description: string, labels: string[]): string | undefined {
    if (!labels.length) return undefined
    const sorted = [...labels].sort((a, b) => b.length - a.length)
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_\\u4e00-\\u9fff])(?:${sorted.map(label => this.escapeRegExp(label)).join('|')})\\s*(?:[:：=]|为|是)\\s*([^，,；;\\n|]+)`,
      'i'
    )
    const match = description.match(pattern)
    if (!match) return undefined

    let value = match[1]
    const nextLabelPattern =
      /\s+(?=(?:(?:元素选择器|选择器类型|选择器|验证码选择器|输入框选择器|iframe选择器|输入内容|输入文本|输入值|文本内容|文本|内容|值|变量名称?|输出变量名?|输出变量|超时时间?|等待时间?|重试次数?|保存路径|保存目录|文件路径|文件名|文件类型|文件编码|编码|格式|画质|质量|路径|属性名称?|URL|地址|按键|主按键|修饰键|朗读文本|主题|收件人|发件人|SMTP服务器|端口|账号|密码|坐标|X坐标|Y坐标|X|Y|宽度|高度|语音|语速|音调|音量|selectorType|selector|value|text|url|variableName|outputVariable|fileName|filePath|path|savePath|timeout|quality|speed|pitch|volume|modifiers|key)\s*(?:[:：=]|为|是)|[A-Za-z][A-Za-z0-9_]*\s*[:：=](?!\/\/)))/i
    const nextLabelIndex = value.search(nextLabelPattern)
    if (nextLabelIndex >= 0) {
      value = value.slice(0, nextLabelIndex)
    }

    const cleaned = this.cleanValue(value)
    return cleaned || undefined
  }

  private extractSelector(description: string): string | undefined {
    const labeled = this.extractLabeled(description, [
      '元素选择器',
      '验证码选择器',
      '输入框选择器',
      '选择器',
      'selector',
    ])
    if (labeled) return labeled

    const bare = description.match(
      /(?:选择器|selector)\s*(?:为|是|=)?\s*([#.\/\[][^\s，,；;）)】"']+)/i
    )
    if (bare) return this.cleanValue(bare[1])

    const quoted = description.match(
      /(?:选择器|selector)[^"'“”‘’]*["'“”‘’]([^"'“”‘’]+)["'“”‘’]/i
    )
    if (quoted) return this.cleanValue(quoted[1])

    return undefined
  }

  private extractSelectorType(description: string): string | undefined {
    const labeled = this.extractLabeled(description, ['选择器类型', 'selectorType'])
    if (labeled) {
      const lower = labeled.toLowerCase()
      if (['css', 'xpath', 'id', 'class', 'name'].includes(lower)) return lower
    }
    const match = description.match(/\b(css|xpath|id|class|name)\s*选择器/i)
    if (match) return match[1].toLowerCase()
    return undefined
  }

  private extractUrl(description: string): string | undefined {
    const direct = description.match(/https?:\/\/[^\s，,。；;）)】\]"'<>]+/i)
    if (direct) return this.cleanValue(direct[0])

    const www = description.match(/(?:^|[\s（(])(www\.[^\s，,。；;）)】"'<>]+)/i)
    if (www) return `https://${this.cleanValue(www[1])}`

    const domain = description.match(
      /(?:访问|打开|跳转(?:到|至)?|goto|navigate(?:\s+to)?|open)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:\/[^\s，,。；;）)】"'<>]*)?)/i
    )
    if (domain) return `https://${this.cleanValue(domain[1])}`

    const labeled = this.extractLabeled(description, ['URL', '网址', '地址'])
    if (labeled) {
      return /^https?:\/\//i.test(labeled) ? labeled : `https://${labeled}`
    }
    return undefined
  }

  private extractQuoted(description: string): string | undefined {
    const match = description.match(/[“"「『']([^”"」』']+)[”"」』']/)
    if (match) return this.cleanValue(match[1])
    return undefined
  }

  private extractLabeledNumber(description: string, labels: string[]): number | undefined {
    const value = this.extractLabeled(description, labels)
    if (!value) return undefined
    const match = value.match(/-?\d+(?:\.\d+)?/)
    return match ? parseFloat(match[0]) : undefined
  }

  private extractCoordinate(description: string, axis: 'x' | 'y'): number | undefined {
    const labels =
      axis === 'x' ? ['X坐标', 'x坐标', 'x', 'X'] : ['Y坐标', 'y坐标', 'y', 'Y']
    return this.extractLabeledNumber(description, labels)
  }

  private parseDurationToSeconds(value: string): number | undefined {
    if (!value) return undefined
    const msMatch = value.match(/(\d+(?:\.\d+)?)\s*(毫秒|ms)/i)
    if (msMatch) return parseFloat(msMatch[1]) / 1000
    const secMatch = value.match(/(\d+(?:\.\d+)?)\s*(秒钟?|s)?/i)
    if (secMatch) return parseFloat(secMatch[1])
    return undefined
  }

  private extractSeconds(description: string, labels: string[] = []): number | undefined {
    if (labels.length) {
      const labeled = this.extractLabeled(description, labels)
      if (labeled) {
        const sec = this.parseDurationToSeconds(labeled)
        if (sec !== undefined) return sec
      }
    }
    const matches = Array.from(description.matchAll(/(\d+(?:\.\d+)?)\s*(毫秒|ms|秒钟?|s\b)/gi))
    if (!matches.length) return undefined
    const match = matches[0]
    const num = parseFloat(match[1])
    const unit = match[2].toLowerCase()
    if (unit === '毫秒' || unit === 'ms') return num / 1000
    return num
  }

  private parseMilliseconds(value: string): number | undefined {
    if (!value) return undefined
    const msMatch = value.match(/(\d+(?:\.\d+)?)\s*(毫秒|ms)/i)
    if (msMatch) return parseFloat(msMatch[1])
    const secMatch = value.match(/(\d+(?:\.\d+)?)\s*(秒钟?|s)/i)
    if (secMatch) return parseFloat(secMatch[1]) * 1000
    const plain = value.match(/(\d+(?:\.\d+)?)/)
    return plain ? parseFloat(plain[1]) : undefined
  }

  private extractMilliseconds(description: string): number | undefined {
    const match = description.match(/(\d+(?:\.\d+)?)\s*(毫秒|ms)\b/i)
    return match ? parseFloat(match[1]) : undefined
  }

  private extractPath(description: string): string | undefined {
    const labeled = this.extractLabeled(description, [
      '保存路径',
      '保存目录',
      '文件路径',
      '输出路径',
      '输出目录',
      '输入路径',
      '路径',
      'filePath',
      'savePath',
      'outputDir',
      'outputPath',
      'inputPath',
      'path',
    ])
    if (labeled) return labeled

    const winPath = description.match(/[A-Za-z]:[\\/][^\s，,；;）)】"']+/)
    if (winPath) return this.cleanValue(winPath[0])

    const unixPath = description.match(/(?:^|[\s（(])((?:\/|\.\/)[^\s，,；;）)】"']+)/)
    if (unixPath) return this.cleanValue(unixPath[1])
    return undefined
  }

  private normalizeModifier(modifier: string): string {
    const lower = modifier.trim().toLowerCase()
    if (lower === 'ctrl' || lower === 'control') return 'Control'
    if (lower === 'alt') return 'Alt'
    if (lower === 'shift') return 'Shift'
    if (lower === 'meta' || lower === 'win' || lower === 'cmd' || lower === 'command') {
      return 'Meta'
    }
    return modifier.trim()
  }

  private detectCondition(description: string, forLoop = false): string {
    if (!forLoop) {
      if (/不存在|notExists/i.test(description)) return 'notExists'
      if (/不可见|notVisible/i.test(description)) return 'notVisible'
      if (/不可点击|notClickable/i.test(description)) return 'notClickable'
      if (/不包含|notContains/i.test(description)) return 'textNotContains'
      if (/不等于|notEquals/i.test(description)) return 'textNotEquals'
      if (/可点击|clickable/i.test(description)) return 'clickable'
      if (/包含|contains/i.test(description)) return 'textContains'
      if (/等于|equals/i.test(description)) return 'textEquals'
      if (/存在|exists/i.test(description)) return 'exists'
      if (/可见|visible/i.test(description)) return 'visible'
      return 'exists'
    }

    // 循环条件只支持 exists / notExists / visible / notVisible
    if (/不存在|notExists/i.test(description)) return 'notExists'
    if (/不可见|notVisible/i.test(description)) return 'notVisible'
    if (/可见|visible/i.test(description)) return 'visible'
    if (/存在|exists/i.test(description)) return 'exists'
    return 'exists'
  }
}
