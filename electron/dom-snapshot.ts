/**
 * DOM 摘要服务
 *
 * 在 AI 生成流程节点前，用 headless Chromium 打开用户提供的 URL，
 * 抓取页面关键元素（输入框 / 按钮 / 链接 / 表单 / 表格）的精简摘要，
 * 并注入到 prompt 中，让 AI 基于真实页面结构生成 CSS 选择器，
 * 而不是凭经验"猜"选择器。
 */

import { ipcMain } from 'electron'
// Playwright 是项目 dependencies（1.41.0），主进程可直接引用
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { chromium } = require('playwright')

export interface DomSnapshotResult {
  /** 实际抓取到的 URL（可能跟随重定向） */
  url: string
  /** 页面标题 */
  title: string
  /** 摘要文本，可直接拼接到 prompt 中 */
  summary: string
  /** 抓取耗时（毫秒） */
  elapsedMs: number
  /** 错误信息（失败时填充） */
  error?: string
}

const DEFAULT_TIMEOUT_MS = 20000
const MAX_ITEMS_PER_KIND = 12

/**
 * 在页面内执行的摘要脚本
 * 返回结构化元素列表，由主进程再格式化为文本
 */
const SNAPSHOT_SCRIPT = () => {
  const trim = (s: string | null | undefined, max = 40) => {
    if (!s) return ''
    const t = String(s).replace(/\s+/g, ' ').trim()
    return t.length > max ? t.slice(0, max) + '…' : t
  }

  // 为元素生成一个稳定的"最短合理选择器"：优先 id，其次 name，再退回 nth 路径
  const cssPath = (el: Element): string => {
    const id = el.getAttribute('id')
    if (id && /^[a-zA-Z][\w-]*$/.test(id)) return `#${id}`

    const name = el.getAttribute('name')
    if (name && el.tagName !== 'A') {
      return `${el.tagName.toLowerCase()}[name="${name}"]`
    }

    const cls = (el.getAttribute('class') || '')
      .split(/\s+/).filter(c => c && !/^(is-|active|selected|hidden|show)/.test(c))
      .slice(0, 2).join('.')
    if (cls) return `${el.tagName.toLowerCase()}.${cls}`

    // 退回 nth-of-type
    const parent = el.parentElement
    if (!parent) return el.tagName.toLowerCase()
    const sameTag = Array.from(parent.children).filter(c => c.tagName === el.tagName)
    const idx = sameTag.indexOf(el) + 1
    return `${el.tagName.toLowerCase()}:nth-of-type(${idx})`
  }

  const collectInputs = () =>
    Array.from(document.querySelectorAll('input, textarea, select')).slice(0, 30).map(el => ({
      kind: el.tagName.toLowerCase(),
      type: (el as HTMLInputElement).type || '',
      name: trim(el.getAttribute('name'), 30),
      id: trim(el.getAttribute('id'), 30),
      placeholder: trim(el.getAttribute('placeholder'), 50),
      ariaLabel: trim(el.getAttribute('aria-label'), 40),
      visible: !!(el as HTMLElement).offsetParent,
      selector: cssPath(el),
    }))

  const collectButtons = () =>
    Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]'))
      .slice(0, 30)
      .map(el => ({
        kind: el.tagName.toLowerCase(),
        text: trim((el.textContent || (el as HTMLInputElement).value || ''), 30),
        ariaLabel: trim(el.getAttribute('aria-label'), 40),
        visible: !!(el as HTMLElement).offsetParent,
        selector: cssPath(el),
      }))

  const collectLinks = () =>
    Array.from(document.querySelectorAll('a[href]'))
      .slice(0, 20)
      .map(el => ({
        text: trim(el.textContent, 30),
        href: trim(el.getAttribute('href'), 80),
        visible: !!(el as HTMLElement).offsetParent,
        selector: cssPath(el),
      }))

  const collectTables = () =>
    Array.from(document.querySelectorAll('table')).slice(0, 5).map((table, i) => ({
        index: i + 1,
        columns: Array.from(table.querySelectorAll('th')).slice(0, 10).map(th => trim(th.textContent, 20)),
        rowCount: table.querySelectorAll('tr').length,
        selector: cssPath(table),
      }))

  return {
    url: location.href,
    title: document.title,
    inputs: collectInputs(),
    buttons: collectButtons(),
    links: collectLinks(),
    tables: collectTables(),
  }
}

/**
 * 抓取指定 URL 的 DOM 摘要
 */
export async function captureDomSnapshot(
  url: string,
  options: { timeoutMs?: number } = {}
): Promise<DomSnapshotResult> {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS
  const start = Date.now()
  let browser: any = null

  try {
    // 校验 URL 格式
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new Error(`URL 格式无效: ${url}`)
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      throw new Error(`仅支持 http/https 协议，当前协议: ${parsed.protocol}`)
    }

    browser = await chromium.launch({
      headless: true,
      args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
    })

    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 800 },
      ignoreHTTPSErrors: true,
    })

    const page = await context.newPage()
    page.setDefaultTimeout(Math.min(timeoutMs, 30000))

    // domcontentloaded 先保证 DOM 可用，再等一小会儿让 SPA 渲染
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 30000) })
    try {
      await page.waitForLoadState('networkidle', { timeout: 3000 })
    } catch {
      // networkidle 等不到也不致命，SPA 常见，继续
    }
    // 给 SPA 一点额外渲染时间
    await page.waitForTimeout(800)

    const data = await page.evaluate(SNAPSHOT_SCRIPT)

    const summary = formatSummary(data)

    return {
      url: data.url,
      title: data.title,
      summary,
      elapsedMs: Date.now() - start,
    }
  } catch (error: any) {
    return {
      url,
      title: '',
      summary: '',
      elapsedMs: Date.now() - start,
      error: error?.message || String(error),
    }
  } finally {
    if (browser) {
      try {
        await browser.close()
      } catch {
        // ignore
      }
    }
  }
}

/**
 * 把结构化数据格式化为 prompt 友好的文本
 */
function formatSummary(data: {
  url: string
  title: string
  inputs: any[]
  buttons: any[]
  links: any[]
  tables: any[]
}): string {
  const lines: string[] = []
  lines.push(`页面标题: ${data.title || '(无)'}`)
  lines.push(`最终 URL: ${data.url}`)

  const visibleInputs = (data.inputs || []).filter(i => i.visible).slice(0, MAX_ITEMS_PER_KIND)
  if (visibleInputs.length) {
    lines.push('')
    lines.push('【可见输入框】(CSS 选择器已验证存在，请优先使用)')
    for (const el of visibleInputs) {
      const label =
        el.placeholder || el.ariaLabel || el.name || el.id || el.type || el.kind
      lines.push(`- ${el.selector}  // ${el.kind}${el.type ? ':' + el.type : ''} 名称=${label}`)
    }
  }

  const visibleButtons = (data.buttons || []).filter(b => b.visible).slice(0, MAX_ITEMS_PER_KIND)
  if (visibleButtons.length) {
    lines.push('')
    lines.push('【可见按钮】')
    for (const el of visibleButtons) {
      lines.push(`- ${el.selector}  // 文本="${el.text || el.ariaLabel || '(无文字)'}"`)
    }
  }

  const visibleLinks = (data.links || []).filter(l => l.visible).slice(0, MAX_ITEMS_PER_KIND)
  if (visibleLinks.length) {
    lines.push('')
    lines.push('【可见链接】')
    for (const el of visibleLinks) {
      lines.push(`- ${el.selector}  // "${el.text}" -> ${el.href}`)
    }
  }

  if (data.tables && data.tables.length) {
    lines.push('')
    lines.push('【表格】')
    for (const t of data.tables) {
      lines.push(`- ${t.selector}  // 行=${t.rowCount} 列=${t.columns.join(' / ')}`)
    }
  }

  if (!visibleInputs.length && !visibleButtons.length) {
    lines.push('')
    lines.push('(页面未发现可见的输入框或按钮，可能需要登录或为 JS 动态渲染页面)')
  }

  return lines.join('\n')
}

/**
 * 注册 IPC handler
 */
export function registerDomSnapshotIpc() {
  ipcMain.handle('dom:snapshot', async (_event, url: string, options?: { timeoutMs?: number }) => {
    return captureDomSnapshot(url, options)
  })
}
