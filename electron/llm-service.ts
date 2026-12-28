/**
 * 大模型节点服务（主进程）
 * 每个节点独立配置 API 地址、密钥、模型与请求格式，不依赖全局 AI 助手配置
 */

export interface LLMNodeConfig {
  apiUrl?: string
  apiKey?: string
  model?: string
  requestFormat?: 'openai' | 'claude' | 'custom'
  customHeaders?: string
  requestTemplate?: string
  responsePath?: string
  temperature?: number
  maxTokens?: number
  timeout?: number
}

export interface LLMPromptInput {
  systemPrompt?: string
  userPrompt?: string
  input?: string
}

const DEFAULT_TIMEOUT_MS = 300000
const DEFAULT_MAX_TOKENS = 4096

/**
 * 将流程变量转为可嵌入提示词的文本
 * - fileReader 节点保存的是 { content, metadata, ... } 对象，优先取 content
 * - 数组/其他对象转为 JSON 字符串，便于大模型处理提取结果
 */
export function stringifyVariable(value: any): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object' && !Array.isArray(value) && typeof value.content === 'string') {
    return value.content
  }
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

/**
 * 通用变量插值：把 {{变量名}} 替换为流程变量值
 * 兼容语音节点早期对 HTML 实体编码花括号的处理
 */
export function interpolateVariables(
  template: string,
  variables: Record<string, any>,
  extra: Record<string, any> = {}
): string {
  if (typeof template !== 'string' || !template) return template

  const result = template.replace(/&#123;&#123;(\w+)&#125;&#125;/g, '{{$1}}')
  return result.replace(/\{\{(\w+)\}\}/g, (match, varName: string) => {
    if (Object.prototype.hasOwnProperty.call(extra, varName)) {
      return stringifyVariable(extra[varName])
    }
    if (Object.prototype.hasOwnProperty.call(variables, varName)) {
      return stringifyVariable(variables[varName])
    }
    return match
  })
}

/**
 * 规范化接口地址：允许只填域名或 /v1 前缀
 */
function normalizeApiUrl(apiUrl: string, requestFormat: string): string {
  const url = apiUrl.trim().replace(/\/+$/, '')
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

  if (segments.length === 0) return `${url}/v1${suffix}`
  if (/^v\d+$/i.test(segments[segments.length - 1])) return `${url}${suffix}`
  return url
}

/**
 * 解析错误响应中的可读信息
 */
async function readErrorMessage(response: Response): Promise<string> {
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
 * 带超时控制的 fetch
 */
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (error: any) {
    if (error?.name === 'AbortError' || /aborted|timeout/i.test(String(error?.message || ''))) {
      throw new Error(`大模型请求超时（${Math.round(timeoutMs / 1000)} 秒）`)
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 按路径提取响应内容
 */
function extractValueByPath(obj: any, path: string): any {
  const keys = path.split(/[\.\[\]]/).filter(k => k)
  let result = obj
  for (const key of keys) {
    if (result === null || result === undefined) return ''
    result = result[key]
  }
  return result
}

/**
 * 从常见响应格式中提取文本
 */
function extractContent(data: any, config: LLMNodeConfig): string {
  let content: any = ''

  if (config.responsePath) {
    content = extractValueByPath(data, config.responsePath)
  } else if (config.requestFormat === 'claude') {
    const blocks = Array.isArray(data?.content) ? data.content : []
    content = blocks
      .map((block: any) => (typeof block === 'string' ? block : block?.text || ''))
      .join('')
  } else {
    const message = data?.choices?.[0]?.message
    content =
      message?.content ??
      message?.reasoning_content ??
      message?.reasoning ??
      data?.choices?.[0]?.text ??
      data?.response ??
      data?.text ??
      data?.content ??
      data?.output?.text ??
      ''
  }

  if (Array.isArray(content)) {
    content = content
      .map((item: any) => (typeof item === 'string' ? item : item?.text || item?.content || ''))
      .join('')
  }

  if (content !== null && content !== undefined && typeof content !== 'string') {
    content = JSON.stringify(content)
  }

  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('大模型返回内容为空，请检查模型名称、接口格式或响应路径配置')
  }
  return content
}

/**
 * 构建自定义请求模板的 JSON 请求体（对字符串值做 JSON 转义）
 */
function buildCustomRequestBody(
  template: string,
  replacements: Record<string, string>
): any {
  const escapeJsonString = (value: string) => JSON.stringify(value).slice(1, -1)

  const render = (escape: boolean) => {
    let result = template
    for (const [placeholder, value] of Object.entries(replacements)) {
      const pattern = new RegExp(placeholder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')
      result = result.replace(pattern, escape ? escapeJsonString(value) : value)
    }
    return result
  }

  try {
    return JSON.parse(render(true))
  } catch {
    try {
      return JSON.parse(render(false))
    } catch {
      throw new Error('自定义请求体模板不是合法的 JSON，请检查模板配置')
    }
  }
}

/**
 * 构建请求头
 */
function buildHeaders(config: LLMNodeConfig): Record<string, string> {
  let headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }

  if (config.customHeaders) {
    try {
      const parsed = JSON.parse(config.customHeaders)
      if (parsed && typeof parsed === 'object') {
        headers = { ...headers, ...parsed }
      }
    } catch {
      if (config.customHeaders.trim()) {
        headers['Authorization'] = config.customHeaders.trim()
      }
    }
  }

  if (config.requestFormat === 'claude' && config.apiKey && !headers['x-api-key']) {
    headers['x-api-key'] = config.apiKey
    headers['anthropic-version'] = headers['anthropic-version'] || '2023-06-01'
  }

  if (
    config.apiKey &&
    !headers['Authorization'] &&
    !headers['authorization']
  ) {
    headers['Authorization'] = `Bearer ${config.apiKey}`
  }

  return headers
}

/**
 * 调用大模型节点配置的接口
 */
export async function callLLM(config: LLMNodeConfig, prompts: LLMPromptInput): Promise<string> {
  const apiUrl = (config.apiUrl || '').trim()
  if (!apiUrl) throw new Error('大模型节点未配置 API 地址')
  if (!config.model) throw new Error('大模型节点未配置模型名称')

  const requestFormat = config.requestFormat || 'openai'
  const url = normalizeApiUrl(apiUrl, requestFormat)
  const headers = buildHeaders(config)
  const timeoutMs =
    Number(config.timeout) > 0 ? Math.round(Number(config.timeout) * 1000) : DEFAULT_TIMEOUT_MS
  const maxTokens = Number(config.maxTokens) > 0 ? Number(config.maxTokens) : DEFAULT_MAX_TOKENS
  const temperature = config.temperature ?? 0.7

  const systemPrompt = prompts.systemPrompt || ''
  const input = prompts.input || ''
  const userPrompt = prompts.userPrompt ? interpolateVariables(prompts.userPrompt, {}, { input }) : input

  if (requestFormat === 'custom' && config.requestTemplate) {
    const body = buildCustomRequestBody(config.requestTemplate, {
      '{{prompt}}': `${systemPrompt}\n\n${userPrompt}`.trim(),
      '{{system}}': systemPrompt,
      '{{user}}': userPrompt,
      '{{input}}': input,
      '{{model}}': config.model,
    })
    const response = await fetchWithTimeout(
      url,
      { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs
    )
    if (!response.ok) {
      const errorText = await readErrorMessage(response)
      throw new Error(`大模型接口调用失败 (${response.status})${errorText ? `: ${errorText}` : ''}`)
    }
    return extractContent(await response.json(), config)
  }

  if (requestFormat === 'claude') {
    const body = {
      model: config.model,
      messages: [{ role: 'user', content: `${systemPrompt}\n\n${userPrompt}`.trim() }],
      max_tokens: maxTokens,
    }
    const response = await fetchWithTimeout(
      url,
      { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs
    )
    if (!response.ok) {
      const errorText = await readErrorMessage(response)
      throw new Error(`Claude 接口调用失败 (${response.status})${errorText ? `: ${errorText}` : ''}`)
    }
    return extractContent(await response.json(), config)
  }

  // OpenAI 兼容格式
  const baseBody: Record<string, any> = {
    model: config.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    max_tokens: maxTokens,
  }

  const send = (body: Record<string, any>) =>
    fetchWithTimeout(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeoutMs)

  let response = await send({ ...baseBody, enable_thinking: false })
  if (!response.ok) {
    const errorText = await readErrorMessage(response)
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
        const retryError = await readErrorMessage(response)
        throw new Error(
          `大模型接口调用失败 (${response.status})${retryError ? `: ${retryError}` : ''}`
        )
      }
    } else {
      throw new Error(`大模型接口调用失败 (${status})${errorText ? `: ${errorText}` : ''}`)
    }
  }

  return extractContent(await response.json(), config)
}

/**
 * 测试节点内配置的大模型连接
 */
export async function testLLMConnection(config: LLMNodeConfig): Promise<string> {
  return callLLM(config, {
    systemPrompt: '你是一个连通性测试助手。',
    userPrompt: '请只回复 OK 两个字母，不要输出其他内容。',
  })
}
