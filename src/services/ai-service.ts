/**
 * AI 服务接口
 * 支持多种 AI 提供商
 */

import { NodeRegistryService } from './node-registry.service'

export interface AIConfig {
  provider: string
  apiKey?: string
  model?: string
  apiUrl?: string
  /** 请求超时时间（秒），缺省时走 DEFAULT_TIMEOUT_MS */
  requestTimeoutSec?: number
  // 自定义模型配置（旧版嵌套结构）
  customModel?: {
    id: string
    name: string
    requestFormat: 'openai' | 'claude' | 'custom'
    temperature?: number
    maxTokens?: number
    customHeaders?: string
    requestTemplate?: string
    responsePath?: string
  }
  // AI 助手保存的扁平自定义字段
  customName?: string
  customHeaders?: string
  requestFormat?: 'openai' | 'claude' | 'custom'
  responseFormat?: string
  customRequestTemplate?: string
  customResponsePath?: string
  maxTokens?: number
  temperature?: number
}

interface CompatibleRequestOptions {
  providerName: string
  url: string
  headers: Record<string, string>
  model: string
  systemPrompt: string
  userPrompt: string
  temperature?: number
  maxTokens?: number
}

const DEFAULT_TIMEOUT_MS = 300000
const DEFAULT_MAX_TOKENS = 4096

// 抓取 DOM 摘要的本地超时（独立于 AI 接口超时）
const DOM_SNAPSHOT_TIMEOUT_MS = 25000

/**
 * 从用户 prompt 中提取第一个 http/https URL
 */
function extractFirstUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s"'<>）)】\]]+/i)
  return m ? m[0] : null
}

/**
 * 通过主进程 IPC 抓取目标页面的 DOM 摘要
 * 失败时静默返回 null，不阻断 AI 生成流程
 */
async function fetchDomSummary(url: string): Promise<string | null> {
  try {
    // 仅在 Electron 渲染进程中可用
    const api = (window as any)?.electronAPI
    if (!api || typeof api.invoke !== 'function') return null

    const result = await api.invoke('dom:snapshot', url, { timeoutMs: DOM_SNAPSHOT_TIMEOUT_MS })
    if (!result || result.error || !result.summary) {
      console.warn('[AIService] DOM 摘要抓取失败:', result?.error || '空摘要')
      return null
    }
    console.log(`[AIService] DOM 摘要已注入，长度 ${result.summary.length} 字，耗时 ${result.elapsedMs}ms`)
    return result.summary
  } catch (error: any) {
    console.warn('[AIService] 调用 dom:snapshot 异常:', error?.message || error)
    return null
  }
}

export class AIService {
  private config: AIConfig
  private requestTimeoutMs = DEFAULT_TIMEOUT_MS

  constructor(config: AIConfig) {
    this.config = config
    // 允许配置自定义超时（秒），本地模型可能较慢
    const sec = Number(config.requestTimeoutSec)
    if (sec && sec > 0) {
      this.requestTimeoutMs = Math.round(sec * 1000)
    }
  }

  /**
   * 生成流程描述
   *
   * 若用户 prompt 中包含 http/https URL，会先通过主进程 headless Chromium
   * 抓取该页面的真实 DOM 摘要（输入框/按钮/链接/表格），拼接到 userPrompt 中，
   * 让 AI 基于真实页面结构生成 selector，而不是凭空猜测。
   */
  async generateFlowDescription(userPrompt: string): Promise<string> {
    const systemPrompt = this.getSystemPrompt()

    // === 新增：抓取目标页面 DOM 摘要并注入 prompt ===
    const url = extractFirstUrl(userPrompt)
    let finalUserPrompt = userPrompt
    if (url) {
      const summary = await fetchDomSummary(url)
      if (summary) {
        finalUserPrompt =
          `${userPrompt}\n\n` +
          `【真实页面结构摘要】（已通过浏览器实际打开 ${url} 抓取，请优先使用下列 CSS 选择器作为 selector，不要自行编造）\n` +
          '```\n' + summary + '\n```'
      }
    }
    // ==============================================

    switch (this.config.provider) {
      case 'openai':
        return this.callOpenAI(systemPrompt, finalUserPrompt)
      case 'claude':
        return this.callClaude(systemPrompt, finalUserPrompt)
      case 'qwen':
        return this.callQwen(systemPrompt, finalUserPrompt)
      case 'wenxin':
        return this.callWenxin(systemPrompt, finalUserPrompt)
      case 'deepseek':
        return this.callDeepSeek(systemPrompt, finalUserPrompt)
      case 'zhipu':
        return this.callZhipu(systemPrompt, finalUserPrompt)
      case 'custom':
        return this.callCustomModel(systemPrompt, finalUserPrompt)
      default:
        throw new Error('不支持的 AI 提供商')
    }
  }

  /**
   * 获取系统提示词
   */
  private getSystemPrompt(): string {
    // 使用动态节点注册服务生成系统提示词
    const nodeRegistry = NodeRegistryService.getInstance()
    return nodeRegistry.generateSystemPrompt()
  }

  /**
   * 带超时控制的 fetch
   */
  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs = this.requestTimeoutMs
  ): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetch(url, { ...init, signal: controller.signal })
    } catch (error: any) {
      if (error?.name === 'AbortError' || /aborted|timeout/i.test(String(error?.message || ''))) {
        throw new Error(
          `AI 请求超时（${Math.round(timeoutMs / 1000)} 秒），请检查网络连接、API 地址或稍后重试`
        )
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * 从错误响应中提取可读信息
   */
  private async readErrorMessage(response: Response): Promise<string> {
    try {
      const text = await response.text()
      if (!text) return ''
      try {
        const data = JSON.parse(text)
        return (
          data?.error?.message ||
          data?.error ||
          data?.message ||
          data?.msg ||
          (typeof data === 'string' ? data : text)
        )
      } catch {
        return text.slice(0, 500)
      }
    } catch {
      return ''
    }
  }

  /**
   * 解析 OpenAI 兼容响应中的文本，兼容 content 为空而只有 reasoning_content 的情况
   */
  private extractOpenAIContent(data: any): string {
    const message = data?.choices?.[0]?.message
    let content: any = message?.content ?? data?.choices?.[0]?.text

    if (Array.isArray(content)) {
      content = content
        .map((item: any) => (typeof item === 'string' ? item : item?.text || item?.content || ''))
        .join('')
    }

    if (typeof content !== 'string' || !content.trim()) {
      const reasoning = message?.reasoning_content ?? message?.reasoning
      if (typeof reasoning === 'string' && reasoning.trim()) {
        content = reasoning
      }
    }

    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('AI 返回内容为空，请重试或检查模型是否支持对话输出')
    }
    return content
  }

  /**
   * 调用 OpenAI 兼容接口，优先关闭深度思考；若服务端不支持该参数则自动重试兼容请求
   */
  private async callOpenAICompatible(options: CompatibleRequestOptions): Promise<string> {
    const {
      providerName,
      url,
      headers,
      model,
      systemPrompt,
      userPrompt,
      temperature = 0.7,
      maxTokens = DEFAULT_MAX_TOKENS,
    } = options

    const baseBody: Record<string, any> = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature,
      max_tokens: maxTokens,
    }

    const send = async (body: Record<string, any>) => {
      return this.fetchWithTimeout(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })
    }

    // 优先尝试关闭思考模式，避免模型长时间只输出思考过程
    let response = await send({ ...baseBody, enable_thinking: false })
    if (!response.ok) {
      const errorText = await this.readErrorMessage(response)
      const status = response.status
      const rejectedThinkingParam =
        status === 400 ||
        status === 422 ||
        /enable_thinking|unknown|unrecognized|unexpected|extra|invalid.*(param|field|argument)/i.test(
          errorText
        )

      if (rejectedThinkingParam) {
        response = await send(baseBody)
        if (!response.ok) {
          const retryError = await this.readErrorMessage(response)
          throw new Error(
            `调用 ${providerName} API 失败 (${response.status})${retryError ? `: ${retryError}` : ''}`
          )
        }
      } else {
        throw new Error(
          `调用 ${providerName} API 失败 (${status})${errorText ? `: ${errorText}` : ''}`
        )
      }
    }

    let data: any
    try {
      data = await response.json()
    } catch {
      throw new Error(`${providerName} 返回了无法解析的响应`)
    }
    return this.extractOpenAIContent(data)
  }

  /**
   * 调用 OpenAI API
   */
  private async callOpenAI(systemPrompt: string, userPrompt: string): Promise<string> {
    const apiUrl = this.normalizeApiUrl(
      this.config.apiUrl || 'https://api.openai.com/v1/chat/completions',
      'openai'
    )

    try {
      return await this.callOpenAICompatible({
        providerName: 'OpenAI',
        url: apiUrl,
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
        model: this.config.model || 'gpt-4o-mini',
        systemPrompt,
        userPrompt,
        maxTokens: this.config.maxTokens || DEFAULT_MAX_TOKENS,
      })
    } catch (error: any) {
      console.error('OpenAI API 错误:', error)
      throw new Error(`OpenAI 服务错误: ${error.message}`)
    }
  }

  /**
   * 调用 Claude API
   */
  private async callClaude(systemPrompt: string, userPrompt: string): Promise<string> {
    const apiUrl = this.config.apiUrl || 'https://api.anthropic.com/v1/messages'

    try {
      const response = await this.fetchWithTimeout(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.config.apiKey || '',
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.config.model || 'claude-3-5-haiku-latest',
          messages: [{ role: 'user', content: `${systemPrompt}\n\n${userPrompt}` }],
          max_tokens: this.config.maxTokens || DEFAULT_MAX_TOKENS,
        }),
      })

      if (!response.ok) {
        const errorText = await this.readErrorMessage(response)
        throw new Error(`调用 Claude API 失败 (${response.status})${errorText ? `: ${errorText}` : ''}`)
      }

      const data = await response.json()
      const blocks = Array.isArray(data?.content) ? data.content : []
      const content = blocks
        .map((block: any) => (typeof block === 'string' ? block : block?.text || ''))
        .join('')
      if (!content.trim()) {
        throw new Error('Claude 返回内容为空，请重试')
      }
      return content
    } catch (error: any) {
      console.error('Claude API 错误:', error)
      throw new Error(`Claude 服务错误: ${error.message}`)
    }
  }

  /**
   * 调用通义千问 API
   */
  private async callQwen(systemPrompt: string, userPrompt: string): Promise<string> {
    const apiUrl =
      this.config.apiUrl ||
      'https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation'

    try {
      const response = await this.fetchWithTimeout(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.config.model || 'qwen-turbo',
          input: {
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          },
          parameters: {
            result_format: 'message',
          },
        }),
      })

      if (!response.ok) {
        const errorText = await this.readErrorMessage(response)
        throw new Error(
          `调用通义千问 API 失败 (${response.status})${errorText ? `: ${errorText}` : ''}`
        )
      }

      const data = await response.json()
      const content =
        data?.output?.choices?.[0]?.message?.content ??
        data?.output?.text ??
        data?.output?.message?.content ??
        ''
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('通义千问返回内容为空，请重试')
      }
      return content
    } catch (error: any) {
      console.error('通义千问 API 错误:', error)
      throw new Error(`通义千问服务错误: ${error.message}`)
    }
  }

  /**
   * 调用文心一言 API
   */
  private async callWenxin(_systemPrompt: string, _userPrompt: string): Promise<string> {
    // 文心一言 API 实现
    // 需要先获取 access_token
    throw new Error('文心一言 API 暂未实现，请使用其他提供商')
  }

  /**
   * 调用 DeepSeek API
   */
  private async callDeepSeek(systemPrompt: string, userPrompt: string): Promise<string> {
    const apiUrl = this.config.apiUrl || 'https://api.deepseek.com/v1/chat/completions'

    try {
      return await this.callOpenAICompatible({
        providerName: 'DeepSeek',
        url: apiUrl,
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
        model: this.config.model || 'deepseek-chat',
        systemPrompt,
        userPrompt,
        maxTokens: this.config.maxTokens || DEFAULT_MAX_TOKENS,
      })
    } catch (error: any) {
      console.error('DeepSeek API 错误:', error)
      throw new Error(`DeepSeek 服务错误: ${error.message}`)
    }
  }

  /**
   * 调用智谱 API
   */
  private async callZhipu(systemPrompt: string, userPrompt: string): Promise<string> {
    const apiUrl = this.config.apiUrl || 'https://open.bigmodel.cn/api/paas/v4/chat/completions'

    try {
      return await this.callOpenAICompatible({
        providerName: '智谱',
        url: apiUrl,
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
        },
        model: this.config.model || 'glm-4',
        systemPrompt,
        userPrompt,
        maxTokens: this.config.maxTokens || DEFAULT_MAX_TOKENS,
      })
    } catch (error: any) {
      console.error('智谱 API 错误:', error)
      throw new Error(`智谱服务错误: ${error.message}`)
    }
  }

  /**
   * 获取规范化后的自定义模型配置（兼容嵌套与扁平两种存储格式）
   */
  private getCustomModelConfig() {
    const nested = this.config.customModel
    const requestFormat =
      nested?.requestFormat || this.config.requestFormat || ('openai' as const)
    return {
      id: nested?.id || 'custom',
      name: nested?.name || this.config.customName || 'custom',
      requestFormat,
      temperature: nested?.temperature ?? this.config.temperature ?? 0.7,
      maxTokens: nested?.maxTokens ?? this.config.maxTokens ?? DEFAULT_MAX_TOKENS,
      customHeaders: nested?.customHeaders || this.config.customHeaders || '',
      requestTemplate:
        nested?.requestTemplate || this.config.customRequestTemplate || '',
      responsePath: nested?.responsePath || this.config.customResponsePath || '',
    }
  }

  /**
   * 调用自定义模型
   */
  private async callCustomModel(systemPrompt: string, userPrompt: string): Promise<string> {
    const customModel = this.getCustomModelConfig()
    const apiUrl = this.config.apiUrl

    if (!apiUrl) {
      throw new Error('请先配置自定义 API 地址')
    }

    // 允许只填写域名或 /v1 前缀，自动补全对话接口路径
    const requestUrl = this.normalizeApiUrl(apiUrl, customModel.requestFormat)

    try {
      let headers: Record<string, string> = {
        'Content-Type': 'application/json',
      }

      // 添加自定义头部
      if (customModel.customHeaders) {
        try {
          const parsedHeaders = JSON.parse(customModel.customHeaders)
          if (parsedHeaders && typeof parsedHeaders === 'object') {
            headers = { ...headers, ...parsedHeaders }
          }
        } catch {
          // 如果不是 JSON，尝试作为 Authorization 头
          if (customModel.customHeaders.trim()) {
            headers['Authorization'] = customModel.customHeaders
          }
        }
      }

      // 添加 API Key（如果有且未自定义 Authorization）
      if (this.config.apiKey && !headers['Authorization'] && !headers['authorization']) {
        headers['Authorization'] = `Bearer ${this.config.apiKey}`
      }

      const model = this.config.model || 'default'

      if (
        customModel.requestFormat === 'openai' ||
        (customModel.requestFormat === 'custom' && !customModel.requestTemplate)
      ) {
        return await this.callOpenAICompatible({
          providerName: '自定义模型',
          url: requestUrl,
          headers,
          model,
          systemPrompt,
          userPrompt,
          temperature: customModel.temperature,
          maxTokens: customModel.maxTokens,
        })
      }

      let requestBody: any
      if (customModel.requestFormat === 'claude') {
        requestBody = {
          model,
          messages: [{ role: 'user', content: `${systemPrompt}\n\n${userPrompt}` }],
          max_tokens: customModel.maxTokens,
        }
      } else if (customModel.requestFormat === 'custom' && customModel.requestTemplate) {
        requestBody = this.buildCustomRequestBody(
          customModel.requestTemplate,
          systemPrompt,
          userPrompt,
          model
        )
      } else {
        // 默认 OpenAI 格式
        requestBody = {
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: customModel.temperature,
          max_tokens: customModel.maxTokens,
          enable_thinking: false,
        }
      }

      // 发送请求
      const response = await this.fetchWithTimeout(requestUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
      })

      if (!response.ok) {
        const error = await this.readErrorMessage(response)
        if (response.status === 404 || response.status === 405) {
          throw new Error(
            `API 调用失败: ${response.status} - 地址可能不是对话接口，当前请求 ${requestUrl}。请确认 API URL，OpenAI 兼容格式一般为 https://域名/v1/chat/completions`
          )
        }
        throw new Error(
          `API 调用失败: ${response.status}${error ? ` - ${error}` : ''}`
        )
      }

      let data: any
      try {
        data = await response.json()
      } catch {
        throw new Error('自定义模型返回了无法解析的响应')
      }

      // 解析响应
      let content: any = ''
      if (customModel.responsePath) {
        // 使用自定义路径提取响应
        content = this.extractValueByPath(data, customModel.responsePath)
      } else if (customModel.requestFormat === 'claude') {
        const blocks = Array.isArray(data.content) ? data.content : []
        content = blocks
          .map((block: any) => (typeof block === 'string' ? block : block?.text || ''))
          .join('')
      } else {
        // 尝试常见的响应格式，兼容 content 为空但 reasoning_content 有内容的情况
        const message = data?.choices?.[0]?.message
        content =
          message?.content ||
          message?.reasoning_content ||
          message?.reasoning ||
          data.response ||
          data.text ||
          data.content ||
          data.output?.text ||
          ''
      }

      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('模型返回内容为空，请检查模型名称、接口格式或响应路径配置')
      }

      return content
    } catch (error: any) {
      console.error('自定义模型 API 错误:', error)
      throw new Error(`自定义模型调用失败: ${error.message}`)
    }
  }

  /**
   * 根据自定义请求模板构建请求体，正确转义 JSON 字符串内容
   */
  private buildCustomRequestBody(
    template: string,
    systemPrompt: string,
    userPrompt: string,
    model: string
  ): any {
    const escapeJsonString = (value: string) => JSON.stringify(value).slice(1, -1)
    const replacements: Record<string, string> = {
      '{{prompt}}': `${systemPrompt}\n\n${userPrompt}`,
      '{{system}}': systemPrompt,
      '{{user}}': userPrompt,
      '{{model}}': model,
    }

    const render = (escape: boolean) => {
      let result = template
      for (const [placeholder, value] of Object.entries(replacements)) {
        result = result.replace(
          new RegExp(placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'),
          escape ? escapeJsonString(value) : value
        )
      }
      return result
    }

    try {
      return JSON.parse(render(true))
    } catch {
      try {
        return JSON.parse(render(false))
      } catch {
        throw new Error('自定义请求模板不是合法的 JSON，请检查模板配置')
      }
    }
  }

  /**
   * 规范化 API 地址：允许用户只填写域名或 /v1 前缀，自动补全对话接口路径
   * 例：https://api.deepseek.com → https://api.deepseek.com/v1/chat/completions
   *     https://api.deepseek.com/v1 → https://api.deepseek.com/v1/chat/completions
   */
  private normalizeApiUrl(apiUrl: string, requestFormat: string): string {
    const url = apiUrl.trim().replace(/\/+$/, '')

    // 已经是具体接口，直接使用
    if (/\/(chat\/completions|completions|messages|responses)$/i.test(url)) {
      return url
    }

    let path = ''
    try {
      path = new URL(url).pathname
    } catch {
      return url
    }

    const segments = path.split('/').filter(Boolean)
    const suffix = requestFormat === 'claude' ? '/messages' : '/chat/completions'

    // 只有域名：补全 /v1 + 接口路径
    if (segments.length === 0) {
      return `${url}/v1${suffix}`
    }

    // 以版本号结尾（/v1、/v2...）：仅补全接口路径
    if (/^v\d+$/i.test(segments[segments.length - 1])) {
      return `${url}${suffix}`
    }

    // 其他自定义路径视为完整端点，不做改动
    return url
  }

  /**
   * 根据路径提取对象中的值
   * @param obj 对象
   * @param path 路径，如 "data.response.text" 或 "choices[0].message.content"
   */
  private extractValueByPath(obj: any, path: string): string {
    try {
      const keys = path.split(/[\.\[\]]/).filter(k => k)
      let result = obj

      for (const key of keys) {
        if (result === null || result === undefined) {
          return ''
        }
        result = result[key]
      }

      if (result === null || result === undefined) return ''
      return typeof result === 'string' ? result : String(result)
    } catch {
      return ''
    }
  }
}
