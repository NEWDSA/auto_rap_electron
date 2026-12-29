import { BrowserWindow, WebContents, Notification, session, Session, DownloadItem } from 'electron'
import type { FlowEdge, FlowNode, NodeProperties } from '../src/types/node-config'
import { EmailService } from './email-service'
import { executeDesktopNode } from './desktop-automation'
import { callLLM, interpolateVariables, stringifyVariable } from './llm-service'
import path from 'path'
import fs from 'fs'
import { app } from 'electron'

// Session 持久化分区名称（Cookie/localStorage 自动存到磁盘）
const PERSIST_PARTITION = 'persist:automation'

/** 需要自动化浏览器窗口的节点类型（collect-images 加入；download-file 仅 click 模式需要，见 nodeNeedsBrowser） */
const BROWSER_NODE_TYPES: string[] = [
  'browser', 'click', 'extract', 'keyboard', 'mouse', 'scroll', 'screenshot', 'input', 'captcha', 'collect-images'
]

/** click 模式等待 will-download 的 FIFO 队列项 */
interface PendingDownload {
  nodeId: string
  target: string
  saveDirRaw: string
  overwrite: 'rename' | 'overwrite' | 'skip'
  useSuggestedName: boolean
  skipped: boolean
  waitComplete: boolean
  timeoutMs: number
  startTimer: NodeJS.Timeout | null
  completeTimer: NodeJS.Timeout | null
  resolve: (path: string) => void
  reject: (error: Error) => void
}

/** 任务被人工中断（停止任务 / 人工打开编辑浏览器抢占）时抛出的专用错误 */
export class TaskStoppedError extends Error {
  constructor(message = '任务已被人工停止') {
    super(message)
    this.name = 'TaskStoppedError'
  }
}

export class AutomationController {
  private browserWindow: BrowserWindow | null = null
  private currentTaskId: number | null = null

  constructor() {
    // 设置 UTF-8 编码
    process.env.LANG = 'zh_CN.UTF-8';
    process.env.LC_ALL = 'zh_CN.UTF-8';
  }
  private webContents: WebContents | null = null
  private variables: Record<string, any> = {}
  private isRunning: boolean = false
  private stoppedManually: boolean = false
  private isPickingElement: boolean = false
  private pickerLock: boolean = false
  private pickerPromiseState: 'pending' | 'resolved' | 'rejected' | null = null
  private lastExtractedData: any = null

  // 下载节点状态：will-download 监听唯一注册、FIFO 匹配、可中断
  private downloadListenerRegistered: boolean = false
  private downloadListenerSession: Session | null = null
  private downloadListener: ((event: any, item: DownloadItem) => void) | null = null
  private pendingDownloads: PendingDownload[] = []
  private activeDownloadItems: Set<DownloadItem> = new Set()
  private activeUrlDownload: { controller: AbortController; reason: string } | null = null

  // ==================== Session 管理 ====================

  /** 获取 Session 存储目录 */
  private getSessionsDir(): string {
    const dir = path.join(app.getPath('userData'), 'sessions')
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    return dir
  }

  /** 获取自动化用的持久化 Session 对象 */
  getAutomationSession() {
    return session.fromPartition(PERSIST_PARTITION)
  }

  /** 保存当前 Session 的 Cookie 到指定名称的文件 */
  async saveSession(name: string): Promise<string> {
    const ses = this.getAutomationSession()
    const cookies = await ses.cookies.get({})
    const filePath = path.join(this.getSessionsDir(), `${name}.json`)
    fs.writeFileSync(filePath, JSON.stringify(cookies, null, 2), 'utf-8')
    return filePath
  }

  /** 列出所有已保存的 Session */
  listSessions(): Array<{ name: string; size: number; updatedAt: string }> {
    const dir = this.getSessionsDir()
    const result: Array<{ name: string; size: number; updatedAt: string }> = []
    if (!fs.existsSync(dir)) return result
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.json')) continue
      const fp = path.join(dir, file)
      const stat = fs.statSync(fp)
      result.push({ name: file.replace('.json', ''), size: stat.size, updatedAt: stat.mtime.toISOString() })
    }
    return result.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
  }

  /** 删除指定 Session 文件 */
  deleteSession(name: string): void {
    const fp = path.join(this.getSessionsDir(), `${name}.json`)
    if (fs.existsSync(fp)) fs.unlinkSync(fp)
  }

  /** 从文件加载 Cookie 到当前 Session */
  async loadSession(name: string): Promise<number> {
    const fp = path.join(this.getSessionsDir(), `${name}.json`)
    if (!fs.existsSync(fp)) throw new Error(`Session "${name}" 不存在`)
    const cookies = JSON.parse(fs.readFileSync(fp, 'utf-8'))
    const ses = this.getAutomationSession()
    let count = 0
    for (const cookie of cookies) {
      try {
        const url = cookie.secure ? `https://${cookie.domain.replace(/^\./, '')}` : `http://${cookie.domain.replace(/^\./, '')}`
        await ses.cookies.set({ url, ...cookie })
        count++
      } catch {}
    }
    return count
  }

  // 获取当前页面内容
  getCurrentWebContents() {
    return this.webContents
  }

  // 获取当前浏览器窗口
  getCurrentBrowserWindow() {
    return this.browserWindow
  }

  // 获取当前浏览器实例（为了兼容性）
  getCurrentBrowser() {
    return this.browserWindow
  }

  // 获取当前页面（为了兼容性）
  getCurrentPage() {
    return this.webContents
  }

  // 设置当前页面内容
  async setCurrentWebContents(webContents: WebContents) {
    // 如果正在选择元素，不允许更改页面
    if (this.pickerLock) {
      throw new Error('正在选择元素，不能更改页面')
    }
    this.webContents = webContents
  }

  // 检查浏览器是否已打开
  isBrowserOpen() {
    return this.browserWindow !== null && this.webContents !== null && !this.browserWindow.isDestroyed()
  }

  // 检查是否正在选择元素
  isElementPickerActive(): boolean {
    return this.isPickingElement || this.pickerLock
  }

  // 检查是否有流程正在执行
  isRunningTask(): boolean {
    return this.isRunning
  }

  // 强制释放残留的元素拾取锁（例如拾取未完成时人工重新打开浏览器）
  resetPickerState(): void {
    this.isPickingElement = false
    this.pickerLock = false
    this.pickerPromiseState = null
  }

  async initBrowser(options: {
    url?: string
    width?: number
    height?: number
    headless?: boolean
    incognito?: boolean
    userAgent?: string
    forElementPicker?: boolean
  }) {
    // 人工打开编辑浏览器时，若流程仍在执行，先安全停止，避免抢占/误关任务窗口
    if (this.isRunning) {
      await this.stop()
    }

    // 人工打开浏览器时清理残留的拾取锁，避免一直报「正在选择元素」
    if (!options.forElementPicker && this.isElementPickerActive()) {
      this.resetPickerState()
    }

    // 如果正在选择元素，不允许初始化新的浏览器
    if (this.isPickingElement || this.pickerLock) {
      throw new Error('正在选择元素，请稍后再试')
    }

    // 如果已有浏览器实例且不是元素选择器调用，则关闭现有实例
    if (this.browserWindow && !options.forElementPicker) {
      try {
        this.browserWindow.close()
      } catch (e) {
        // 忽略关闭错误
      }
      this.browserWindow = null
      this.webContents = null
    }

    // 如果浏览器已存在且是元素选择器调用，直接返回
    if (this.browserWindow && !this.browserWindow.isDestroyed() && options.forElementPicker) {
      return
    }

    try {
      // 创建新的浏览器窗口
      this.browserWindow = new BrowserWindow({
        width: options.width || 1280,
        height: options.height || 800,
        show: !options.headless,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          webSecurity: false,
          allowRunningInsecureContent: true,
          session: session.fromPartition(PERSIST_PARTITION),  // ← Cookie 自动持久化
        }
      })

      this.webContents = this.browserWindow.webContents

      // 元素拾取场景下，自动打开被控浏览器 DevTools，方便查看真正的 renderer console 报错
      if (options.forElementPicker) {
        try {
          this.webContents.openDevTools({ mode: 'detach' })
        } catch (e) {
          // 忽略打开 devtools 的错误
        }
      }

      // 设置用户代理
      if (options.userAgent) {
        this.webContents.setUserAgent(options.userAgent)
      }

      // 添加窗口关闭的监听（闭包捕获当前窗口，避免旧窗口异步关闭误清新窗口引用）
      const curWin = this.browserWindow
      curWin.on('closed', () => {
        // 只有在非选择器模式下且确实是自己时才重置状态
        if (!this.pickerLock && this.browserWindow === curWin) {
          this.browserWindow = null
          this.webContents = null
        }
      })

      // 拦截 window.open()，将新页面加载到同一个 BrowserWindow 中
      this.browserWindow.webContents.setWindowOpenHandler(({ url }) => {
        console.log('[Window] 拦截到 window.open, 重定向 URL:', url)
        // 异步导航到新URL
        setImmediate(() => {
          if (this.browserWindow && !this.browserWindow.isDestroyed()) {
            this.browserWindow.loadURL(url).catch(e => {
              console.error('[Window] 重定向加载失败:', e)
            })
          }
        })
        return { action: 'deny' }
      })

      // 如果提供了URL，则导航到该页面；否则至少加载一个有 document.body 的页面
      if (options.url) {
        await this.browserWindow.loadURL(options.url)
      } else {
        // 空的 data: URL 确保 document.body 存在，避免 executeJavaScript 注入失败
        await this.browserWindow.loadURL('data:text/html,<html><body></body></html>')
        await this.waitForWebContentsReady(this.browserWindow.webContents)
      }
    } catch (error) {
      console.error('初始化浏览器失败:', error)
      throw error
    }
  }

  private async waitForWebContentsReady(wc: WebContents, timeoutMs = 15000): Promise<void> {
    if (!wc || wc.isDestroyed()) throw new Error('页面已关闭')

    // 短页面（如 data: URL）事件可能在注册监听器前就已触发，
    // 用短轮询兜底：只要不再处于加载状态且 DOM 可用即视为就绪
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (wc.isDestroyed()) return
      if (!wc.isLoading()) {
        // 再补一个极小的事件循环空转，确保 did-finish-load 类事件已被派发
        await new Promise<void>(resolve => setImmediate(() => resolve()))
        if (!wc.isLoading()) return
      }
      await new Promise<void>(resolve => setTimeout(resolve, 50))
    }
    throw new Error('等待页面加载超时')
  }

  /**
   * 执行动作并按需等待随之触发的页面导航。
   *
   * 与旧的「无条件等 did-finish-load / 固定超时」不同：
   * - 监听器在动作执行前就已注册，避免页面加载很快时错过事件；
   * - 动作完成后若在 idleMs 内没有任何导航开始，立即返回（不再空等到超时）；
   * - 一旦导航开始，最多等待 timeoutMs，直到 did-finish-load / did-fail-load / did-stop-loading。
   */
  private async runWithNavigationWait(
    webContents: WebContents,
    action: () => void | Promise<void>,
    timeoutMs: number,
    idleMs = 300
  ): Promise<void> {
    let navigated = false
    let finished = false
    let resolveDone: () => void = () => {}
    const done = new Promise<void>(resolve => {
      resolveDone = resolve
    })
    let idleTimer: NodeJS.Timeout | null = null
    let maxTimer: NodeJS.Timeout | null = null

    const cleanup = () => {
      if (finished) return
      finished = true
      if (idleTimer) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
      if (maxTimer) {
        clearTimeout(maxTimer)
        maxTimer = null
      }
      try {
        if (!webContents.isDestroyed()) {
          webContents.removeListener('did-start-loading', onStart)
          webContents.removeListener('did-navigate', onStart)
          webContents.removeListener('did-navigate-in-page', onInPage)
          webContents.removeListener('did-finish-load', onLoadEnd)
          webContents.removeListener('did-fail-load', onLoadEnd)
          webContents.removeListener('did-stop-loading', onLoadEnd)
        }
      } catch {}
      resolveDone()
    }

    const armMax = () => {
      if (maxTimer) return
      maxTimer = setTimeout(cleanup, Math.max(1, timeoutMs))
    }
    const onStart = () => {
      navigated = true
      if (idleTimer) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
      armMax()
    }
    const onInPage = () => {
      navigated = true
      if (idleTimer) clearTimeout(idleTimer)
      armMax()
      // 同页路由变化没有完整的 did-finish-load，短暂停顿后收尾
      idleTimer = setTimeout(cleanup, 100)
    }
    const onLoadEnd = () => {
      if (navigated) cleanup()
    }

    try {
      if (!webContents.isDestroyed()) {
        webContents.on('did-start-loading', onStart)
        webContents.on('did-navigate', onStart)
        webContents.on('did-navigate-in-page', onInPage)
        webContents.on('did-finish-load', onLoadEnd)
        webContents.on('did-fail-load', onLoadEnd)
        webContents.on('did-stop-loading', onLoadEnd)
      }
      await action()
    } catch (error) {
      cleanup()
      throw error
    }

    if (!finished) {
      if (!navigated) {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = setTimeout(cleanup, Math.max(1, idleMs))
      }
      await done
    }
  }

  /** 节点是否启用：旧流程缺少 enabled 字段时默认启用 */
  private isNodeEnabled(node: FlowNode): boolean {
    return node?.properties?.enabled !== false
  }

  /**
   * 按连线顺序对顶层可执行节点做稳定拓扑排序
   * - nodes 数组顺序可能与连线不一致（如后插入的节点被追加到数组末尾）
   * - 同层/无依赖节点保持原数组顺序；缺少 edges 或存在环时安全退化，不中断执行
   */
  private sortNodesByEdges(nodes: FlowNode[], edges?: FlowEdge[]): FlowNode[] {
    if (!Array.isArray(edges) || edges.length === 0 || nodes.length <= 1) return nodes

    const inDegree = new Map<string, number>()
    const adjacency = new Map<string, Set<string>>()
    for (const node of nodes) {
      inDegree.set(node.id, 0)
      adjacency.set(node.id, new Set())
    }

    for (const edge of edges) {
      const source = edge?.sourceNodeId
      const target = edge?.targetNodeId
      if (!source || !target || source === target) continue
      if (!inDegree.has(source) || !inDegree.has(target)) continue
      const targets = adjacency.get(source)!
      if (targets.has(target)) continue
      targets.add(target)
      inDegree.set(target, (inDegree.get(target) || 0) + 1)
    }

    const sorted: FlowNode[] = []
    const visited = new Set<string>()
    while (sorted.length < nodes.length) {
      const ready = nodes.filter(n => !visited.has(n.id) && (inDegree.get(n.id) ?? 0) === 0)
      if (ready.length === 0) break
      for (const node of ready) {
        sorted.push(node)
        visited.add(node.id)
        for (const nextId of adjacency.get(node.id) || []) {
          inDegree.set(nextId, (inDegree.get(nextId) || 0) - 1)
        }
      }
    }

    if (sorted.length < nodes.length) {
      const remaining = nodes.filter(n => !visited.has(n.id))
      console.warn(
        '流程连线存在环或无法解析的依赖，以下节点按原顺序执行:',
        remaining.map(n => `${n.type}(${n.id})`)
      )
      sorted.push(...remaining)
    }

    if (nodes.map(n => n.id).join(',') !== sorted.map(n => n.id).join(',')) {
      console.log('已按连线顺序调整节点执行顺序:', sorted.map(n => `${n.type}(${n.id})`))
    }
    return sorted
  }

  async start(nodes: FlowNode[], taskId?: number, edges?: FlowEdge[]) {
    if (this.isRunning) return
    this.isRunning = true
    this.stoppedManually = false
    this.currentTaskId = taskId || null

    try {
      // 始终关闭现有的浏览器实例，确保每次从干净状态开始
      if (this.browserWindow) {
        const oldWin = this.browserWindow;
        try {
          console.log('关闭现有浏览器窗口，准备重新启动...');
          // 先解绑旧窗口的 closed 回调，避免旧窗口异步关闭时误清新窗口的引用
          oldWin.removeAllListeners('closed');
          if (!oldWin.isDestroyed()) {
            // 等待旧窗口真正关闭，避免与新窗口创建产生竞态
            await new Promise<void>((resolve) => {
              const done = () => resolve();
              oldWin.once('closed', done);
              try { oldWin.close(); } catch (e) {}
              setTimeout(done, 2000); // 兜底超时，避免旧窗口卡死阻塞
            });
          }
        } catch (error: unknown) {
          console.warn('关闭浏览器窗口时出错:', error);
          // 忽略关闭错误
        }
        this.browserWindow = null;
        this.webContents = null;
      }

      // 检查是否需要浏览器窗口（只有启用的浏览器相关节点才需要）
      const needsBrowser = nodes.some(node =>
        this.isNodeEnabled(node) && this.nodeNeedsBrowser(node)
      )

      if (needsBrowser) {
        // 创建新的浏览器窗口
        console.log('创建新的浏览器窗口...');
        this.browserWindow = new BrowserWindow({
          width: 1280,
          height: 800,
          show: true,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            webSecurity: false,
            allowRunningInsecureContent: true,
            session: session.fromPartition(PERSIST_PARTITION),  // ← Cookie 自动持久化
          }
        });

        this.webContents = this.browserWindow.webContents;
        // 在持久化 session 上唯一注册 will-download（供 click 模式按 FIFO 匹配 DownloadItem）
        this.ensureWillDownloadListener();
        console.log('浏览器窗口创建成功');

        // 被控窗口先加载空白页，避免被主窗口 dev 页面（设计器）污染
        // 之前加载主窗口页面是为了「语音合成功能可用」，但会导致后续 goto 导航异常、
        // 注入脚本时把 dev 页面当作目标页（如在 localhost:3000 上找百度的 #kw 元素）
        await this.browserWindow.loadURL('data:text/html,<html><body></body></html>');
        await this.waitForWebContentsReady(this.webContents);

        // 设置浏览器窗口关闭事件处理：闭包捕获当前窗口实例，只在窗口确实是自己时才清理引用，
        // 避免上一个窗口的 closed 事件误清掉新窗口的引用
        const curWin = this.browserWindow;
        curWin.on('closed', () => {
          console.log('浏览器窗口已关闭');
          if (this.browserWindow === curWin) {
            this.browserWindow = null;
            this.webContents = null;
          }
          this.isRunning = false;
          this.stoppedManually = true;
        });

        // 拦截 window.open()，将新页面加载到同一个 BrowserWindow 中
        this.browserWindow.webContents.setWindowOpenHandler(({ url }) => {
          console.log('[Window] 拦截到 window.open, 重定向 URL:', url)
          setImmediate(() => {
            if (this.browserWindow && !this.browserWindow.isDestroyed()) {
              this.browserWindow.loadURL(url).catch(e => {
                console.error('[Window] 重定向加载失败:', e)
              })
            }
          })
          return { action: 'deny' }
        })
      } else {
        console.log('当前流程不需要浏览器窗口，直接执行节点');
      }

      // 执行所有顶层启用节点（排除控制节点、挂载在 switch/loop 下的子节点与已禁用节点）
      console.log('开始执行流程节点...');
      const disabledNodes = nodes.filter(node => !this.isNodeEnabled(node))
      if (disabledNodes.length > 0) {
        console.log(`跳过 ${disabledNodes.length} 个已禁用节点:`, disabledNodes.map(n => `${n.type}(${n.id})`))
      }
      const executableNodes = nodes.filter(node => {
        const parentId = (node.properties as any)?.parentId
        const branchType = (node.properties as any)?.branchType
        return this.isNodeEnabled(node) &&
          node.type !== 'start' && node.type !== 'end' && !parentId && !branchType
      })
      const orderedNodes = this.sortNodesByEdges(executableNodes, edges)

      console.log(`找到 ${orderedNodes.length} 个可执行节点:`, orderedNodes.map(n => `${n.type}(${n.id})`))
      
      for (const node of orderedNodes) {
        if (!this.isRunning) break
        console.log(`执行节点: ${node.type} (${node.id})`)
        await this.executeNode(node, nodes)
      }

      // 若被人工中断（停止任务 / 抢占编辑浏览器），抛出专用错误，避免误报「执行完成」
      if (this.stoppedManually) {
        throw new TaskStoppedError('任务已被人工停止')
      }

      // 执行完成后设置状态并关闭被控窗口
      this.isRunning = false
      this.closeBrowserWindow()
      console.log('流程执行完成');
    } catch (error) {
      if (error instanceof TaskStoppedError || this.stoppedManually) {
        console.log('流程已被人工停止')
        throw error instanceof TaskStoppedError ? error : new TaskStoppedError('任务已被人工停止')
      }
      console.error('执行流程出错:', error)
      // 出错时关闭浏览器
      await this.stop()
      throw error
    }
  }

  /**
   * 关闭自动化被控浏览器窗口
   * - 先解绑 closed 监听，避免异步 closed 回调误清新任务的 isRunning/stoppedManually
   * - 不修改 stoppedManually，供任务成功收尾与 stop() 共用
   */
  private closeBrowserWindow(): void {
    // 关闭窗口 / stop() 时取消所有进行中的下载，避免残留 Promise 与 .part 文件
    this.cancelAllDownloads('任务已被人工停止')
    const win = this.browserWindow
    if (!win) return
    this.browserWindow = null
    this.webContents = null
    if (win.isDestroyed()) return
    win.removeAllListeners('closed')
    try {
      win.close()
    } catch (error) {
      console.warn('关闭自动化浏览器窗口失败:', error)
    }
  }

  async stop() {
    this.isRunning = false
    this.stoppedManually = true
    this.closeBrowserWindow()
  }

  // ==================== 图片采集与文件下载（P0 节点） ====================

  /** 节点是否需要自动化浏览器窗口（download-file 仅 click 模式需要） */
  private nodeNeedsBrowser(node: FlowNode): boolean {
    const props = node.properties as any
    return BROWSER_NODE_TYPES.includes(node.type) ||
      ((node.type as string) === 'download-file' && props?.downloadMode === 'click')
  }

  /** 复用视频下载节点的主窗口查找逻辑，上报 node:progress */
  private emitNodeProgress(nodeId: string, progress: number, status: string): void {
    try {
      const windows = BrowserWindow.getAllWindows()
      const mainWindow = windows.find(w =>
        (w.webContents.getURL().includes('localhost') || w.webContents.getURL().includes('file://')) &&
        w !== this.browserWindow
      )
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('node:progress', {
          taskId: this.currentTaskId,
          nodeId,
          progress,
          status
        })
      }
    } catch (e) {
      console.warn('发送节点进度失败:', e)
    }
  }

  /** 清洗文件名：去除非法字符、控制字符、前导点、Windows 保留名 */
  private sanitizeFileName(raw: string): string {
    let name = String(raw || '')
      .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_')
      .replace(/^\.+/, '')
      .replace(/\s+$/g, '')
      .trim()
    if (!name) name = 'download'
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) name = `_${name}`
    return name.slice(0, 180)
  }

  /** 解析 Content-Disposition（优先 filename* RFC5987，其次 filename），只取 basename */
  private parseContentDispositionFileName(header?: string | string[]): string {
    const cd = Array.isArray(header) ? header.join('; ') : (header || '')
    if (!cd) return ''
    const extMatch = cd.match(/filename\*\s*=\s*[^']*'[^']*'([^;]+)/i) ||
      cd.match(/filename\*\s*=\s*([^;]+)/i)
    if (extMatch) {
      const raw = extMatch[1].trim().replace(/^["']|["']$/g, '')
      try { return decodeURIComponent(raw) } catch { return raw }
    }
    const match = cd.match(/filename\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;\s]+))/i)
    if (match) {
      const raw = match[1] ?? match[2] ?? match[3] ?? ''
      try { return decodeURIComponent(raw) } catch { return raw }
    }
    return ''
  }

  /** 路径安全校验 + 目录创建 + rename/overwrite/skip 冲突处理 */
  private resolveSafeDownloadPath(
    saveDirRaw: string,
    desiredFileName: string | undefined,
    overwrite: 'rename' | 'overwrite' | 'skip'
  ): { target: string; skipped: boolean } {
    const saveDir = path.resolve(interpolateVariables(saveDirRaw, this.variables))
    const name = this.sanitizeFileName(desiredFileName || 'download')
    const ensureInside = (candidate: string): string => {
      const rel = path.relative(saveDir, candidate)
      if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
        throw new Error(`下载路径越界: ${candidate} 不在保存目录 ${saveDir} 内`)
      }
      return candidate
    }
    ensureInside(path.resolve(saveDir, name))
    fs.mkdirSync(saveDir, { recursive: true })
    const initialTarget = ensureInside(path.resolve(saveDir, name))
    if (!fs.existsSync(initialTarget)) return { target: initialTarget, skipped: false }
    if (overwrite === 'overwrite') return { target: initialTarget, skipped: false }
    if (overwrite === 'skip') return { target: initialTarget, skipped: true }
    const ext = path.extname(name)
    const stem = name.slice(0, name.length - ext.length)
    for (let i = 1; i < 10000; i++) {
      const candidate = ensureInside(path.resolve(saveDir, `${stem}_${i}${ext}`))
      if (!fs.existsSync(candidate)) return { target: candidate, skipped: false }
    }
    throw new Error(`同目录下重名文件过多，无法生成唯一文件名: ${name}`)
  }

  /** 成功下载后写入 outputVariable、lastDownloadPath 及批量累加 downloadPaths */
  private recordDownloadResult(outputVariable: string, finalPath: string): void {
    const varName = (outputVariable || 'downloadPath').trim()
    this.variables[varName] = finalPath
    this.variables['lastDownloadPath'] = finalPath
    const prev = Array.isArray(this.variables['downloadPaths'])
      ? this.variables['downloadPaths'].filter((p: any) => typeof p === 'string')
      : []
    this.variables['downloadPaths'] = [...prev, finalPath]
    console.log(`下载路径已写入变量: ${varName} / lastDownloadPath / downloadPaths -> ${finalPath}`)
  }

  /** 在持久化 session 上唯一注册一次 will-download，FIFO 匹配 DownloadItem */
  private ensureWillDownloadListener(): void {
    const ses = this.webContents?.session || this.getAutomationSession()
    if (this.downloadListenerRegistered && this.downloadListenerSession === ses) return
    if (this.downloadListenerRegistered) this.teardownWillDownloadListener()

    const handler = (event: any, item: DownloadItem) => {
      const pending = this.pendingDownloads.shift()
      // 非 download-file(click) 触发的下载不干预，避免污染其它下载行为
      if (!pending) return
      if (pending.startTimer) { clearTimeout(pending.startTimer); pending.startTimer = null }
      // 未指定 fileName 时沿用服务端/URL 建议名（item.getFilename()），同步完成路径安全校验
      let target = pending.target
      if (pending.useSuggestedName) {
        try {
          const resolved = this.resolveSafeDownloadPath(
            pending.saveDirRaw, item.getFilename() || undefined, pending.overwrite
          )
          if (resolved.skipped) {
            pending.skipped = true
            try { item.cancel() } catch {}
            pending.resolve(resolved.target)
            return
          }
          target = resolved.target
          pending.target = target
        } catch (e: any) {
          try { item.cancel() } catch {}
          pending.reject(new Error(`解析下载路径失败: ${e?.message || e}`))
          return
        }
      }
      // Electron 要求 setSavePath 在 will-download 回调内同步调用
      try {
        item.setSavePath(target)
      } catch (e: any) {
        try { item.cancel() } catch {}
        pending.reject(new Error(`设置下载保存路径失败: ${e?.message || e}`))
        return
      }
      this.activeDownloadItems.add(item)
      if (!pending.waitComplete) {
        item.once('done', () => this.activeDownloadItems.delete(item))
        pending.resolve(target)
        return
      }
      let settled = false
      let onDone: ((e: any, state: string) => void) | null = null
      let onUpdated: ((e: any, state: string) => void) | null = null
      const settle = (err?: Error) => {
        if (settled) return
        settled = true
        if (pending.completeTimer) { clearTimeout(pending.completeTimer); pending.completeTimer = null }
        if (onDone) item.removeListener('done', onDone)
        if (onUpdated) item.removeListener('updated', onUpdated)
        this.activeDownloadItems.delete(item)
        if (err) {
          pending.reject(err)
        } else {
          pending.resolve(pending.target)
        }
      }
      onUpdated = (_e: any, _state: string) => {
        if (settled) return
        const total = item.getTotalBytes()
        const received = item.getReceivedBytes()
        if (total > 0) {
          const pct = Math.min(99, Math.floor(received / total * 100))
          this.emitNodeProgress(pending.nodeId, pct, `下载中 ${pct}%`)
        } else {
          this.emitNodeProgress(pending.nodeId, 0, `下载中 ${received} 字节`)
        }
      }
      onDone = (_e: any, state: string) => {
        settle(state === 'completed' ? undefined : new Error(`下载未完成: ${state}`))
      }
      item.on('updated', onUpdated)
      item.once('done', onDone)
      pending.completeTimer = setTimeout(() => {
        if (settled) return
        try { item.cancel() } catch {}
        settle(new Error(`下载超时（${Math.round(pending.timeoutMs / 1000)} 秒）`))
      }, pending.timeoutMs)
    }

    ses.on('will-download', handler)
    this.downloadListenerRegistered = true
    this.downloadListenerSession = ses
    this.downloadListener = handler
  }

  /** 解绑 will-download，避免重复监听与跨任务残留 */
  private teardownWillDownloadListener(): void {
    if (this.downloadListenerRegistered && this.downloadListenerSession && this.downloadListener) {
      try {
        this.downloadListenerSession.removeListener('will-download', this.downloadListener)
      } catch {}
    }
    this.downloadListenerRegistered = false
    this.downloadListenerSession = null
    this.downloadListener = null
  }

  private removePendingDownload(pending: PendingDownload): void {
    const idx = this.pendingDownloads.indexOf(pending)
    if (idx >= 0) this.pendingDownloads.splice(idx, 1)
    if (pending.startTimer) { clearTimeout(pending.startTimer); pending.startTimer = null }
    if (pending.completeTimer) { clearTimeout(pending.completeTimer); pending.completeTimer = null }
  }

  /** stop()/closeBrowserWindow() 时中断 URL 下载与 click 下载，reject 所有 pending */
  private cancelAllDownloads(reason: string): void {
    if (this.activeUrlDownload) {
      this.activeUrlDownload.reason = reason
      this.activeUrlDownload.controller.abort()
      this.activeUrlDownload = null
    }
    const pending = this.pendingDownloads.splice(0)
    for (const p of pending) {
      if (p.startTimer) clearTimeout(p.startTimer)
      if (p.completeTimer) clearTimeout(p.completeTimer)
      p.reject(this.stoppedManually ? new TaskStoppedError(reason) : new Error(reason))
    }
    for (const item of Array.from(this.activeDownloadItems)) {
      try { item.cancel() } catch {}
    }
    this.activeDownloadItems.clear()
    this.teardownWillDownloadListener()
  }

  /** 采集页面图片地址：selector 批量取值、URL 补全、去重、写变量 */
  private async executeCollectImagesNode(node: FlowNode): Promise<void> {
    const props = (node.properties || {}) as any
    const selectorRaw = typeof props.selector === 'string' ? props.selector.trim() : ''
    if (!selectorRaw) throw new Error('采集图片节点未配置 selector')
    const selector = interpolateVariables(selectorRaw, this.variables)
    const attr = ['auto', 'src', 'data-src', 'background-image'].includes(props.attr)
      ? props.attr as 'auto' | 'src' | 'data-src' | 'background-image'
      : 'auto'
    const baseUrl = interpolateVariables(props.baseUrl || '', this.variables) || this.webContents!.getURL()
    const dedupe = props.dedupe !== false
    const timeout = Math.max(1, Number(props.timeout) || 30)
    const varName = ((props.outputVariable as string) || 'imageUrls').trim()

    this.emitNodeProgress(node.id, 0, '开始采集图片')
    const deadline = Date.now() + timeout * 1000
    let found = false
    while (!found) {
      if (!this.isRunning || this.stoppedManually) throw new TaskStoppedError('任务已被人工停止')
      found = await this.webContents!.executeJavaScript(`!!document.querySelector(${JSON.stringify(selector)})`)
      if (!found) {
        if (Date.now() >= deadline) {
          throw new Error(`采集图片超时：${timeout} 秒内未找到元素 ${selector}`)
        }
        await new Promise(r => setTimeout(r, 100))
      }
    }

    const extractScript = `
      (function (selector, attr, baseUrl) {
        const out = [];
        const nodes = Array.from(document.querySelectorAll(selector));
        const toUrl = (raw) => {
          if (!raw) return null;
          let s = String(raw).trim();
          if (!s || /^(none|transparent|inherit|initial)$/i.test(s)) return null;
          const bg = s.match(/url\\(\\s*(['"]?)(.*?)\\1\\s*\\)/i);
          if (bg) s = (bg[2] || '').trim();
          if (!s || /^(none|transparent|inherit|initial)$/i.test(s)) return null;
          if (/^javascript:/i.test(s)) return null;
          // 缺协议头的域名：example.com/a.png -> https://example.com/a.png
          const hasScheme = /^[a-z][a-z0-9+.-]*:\\/\\//i.test(s) || /^(data|blob):/i.test(s);
          if (!hasScheme && !s.startsWith('//') && /^[a-z0-9.-]+\\.[a-z]{2,}(?:[:\\/?#]|$)/i.test(s)) {
            const proto = String(baseUrl || location.href).match(/^(https?:)/i);
            s = (proto ? proto[1] : 'https:') + '//' + s;
          }
          try { return new URL(s, baseUrl || location.href).href; } catch (e) { return null; }
        };
        for (const el of nodes) {
          let raw = null;
          if (attr === 'src') raw = el.getAttribute('src');
          else if (attr === 'data-src') raw = el.getAttribute('data-src');
          else if (attr === 'background-image') raw = window.getComputedStyle(el).backgroundImage;
          else {
            raw = el.getAttribute('src') || el.getAttribute('data-src');
            if (!raw) {
              const bg = window.getComputedStyle(el).backgroundImage;
              if (bg && !/^none$/i.test(bg.trim())) raw = bg;
            }
          }
          const url = toUrl(raw);
          if (url) out.push(url);
        }
        return out;
      })(${JSON.stringify(selector)}, ${JSON.stringify(attr)}, ${JSON.stringify(baseUrl)})
    `
    let urls: any = await this.webContents!.executeJavaScript(extractScript)
    if (!Array.isArray(urls)) urls = []
    urls = (urls as string[]).filter((u: any) => typeof u === 'string' && u.trim().length > 0)
    if (dedupe) urls = Array.from(new Set(urls))

    this.variables[varName] = urls
    this.lastExtractedData = urls
    this.emitNodeProgress(node.id, 100, `采集完成 (${urls.length} 张)`)
    console.log(`采集图片完成，结果已写入变量: ${varName} (${urls.length} 个地址)`)
  }

  private async executeDownloadFileNode(node: FlowNode): Promise<void> {
    const props = (node.properties || {}) as any
    const saveDirRaw = typeof props.saveDir === 'string' ? props.saveDir : ''
    if (!saveDirRaw.trim()) throw new Error('下载文件节点未配置 saveDir')
    const mode = props.downloadMode === 'click' ? 'click' : 'url'
    const overwrite = (['rename', 'overwrite', 'skip'].includes(props.overwrite)
      ? props.overwrite : 'rename') as 'rename' | 'overwrite' | 'skip'
    const waitComplete = props.waitComplete !== false
    const timeout = Math.max(1, Number(props.timeout) || 300)
    const clickTimeout = Math.max(1, Number(props.clickTimeout) || 30)
    const reuseSession = props.reuseSession !== false
    const outputVariable = ((props.outputVariable as string) || 'downloadPath').trim()
    const fileName = props.fileName
      ? interpolateVariables(String(props.fileName), this.variables)
      : undefined

    if (mode === 'click') {
      const selector = interpolateVariables(String(props.selector || ''), this.variables)
      await this.downloadFileByClick(
        node, selector, saveDirRaw, fileName, overwrite, waitComplete, timeout, clickTimeout, outputVariable
      )
    } else {
      const url = interpolateVariables(String(props.url || ''), this.variables)
      await this.downloadFileByUrl(
        node, url, saveDirRaw, fileName, overwrite, reuseSession, timeout, outputVariable
      )
    }
  }

  /** url 模式：axios stream + 复用 session Cookie，.part 落盘后 rename */
  private async downloadFileByUrl(
    node: FlowNode,
    url: string,
    saveDirRaw: string,
    fileName: string | undefined,
    overwrite: 'rename' | 'overwrite' | 'skip',
    reuseSession: boolean,
    timeout: number,
    outputVariable: string
  ): Promise<void> {
    if (!url) throw new Error('下载文件(url 模式)未配置 url')
    let parsedUrl: URL
    try { parsedUrl = new URL(url) } catch { throw new Error(`下载链接无效: ${url}`) }
    if (!/^https?:$/i.test(parsedUrl.protocol)) {
      throw new Error(`不支持的下载协议: ${parsedUrl.protocol}`)
    }

    const headers: Record<string, string> = {}
    if (reuseSession) {
      try {
        const cookies = await this.getAutomationSession().cookies.get({ url: parsedUrl.href })
        if (cookies.length) headers['Cookie'] = cookies.map(c => `${c.name}=${c.value}`).join('; ')
      } catch (e) {
        console.warn('读取自动化 Session Cookie 失败:', e)
      }
    }
    const referer = this.webContents?.getURL?.() || ''
    if (/^https?:\/\//i.test(referer)) headers['Referer'] = referer
    const ua = this.webContents?.getUserAgent?.()
    if (ua) headers['User-Agent'] = ua

    const axios = (await import('axios')).default
    const state = { controller: new AbortController(), reason: '' }
    this.activeUrlDownload = state
    const timer = setTimeout(() => {
      state.reason = `下载超时（${timeout} 秒）`
      state.controller.abort()
    }, timeout * 1000)

    this.emitNodeProgress(node.id, 0, '开始下载')
    try {
      const response = await axios.get<any>(parsedUrl.href, {
        responseType: 'stream',
        headers,
        signal: state.controller.signal,
        maxRedirects: 10,
        validateStatus: () => true
      })
      if (response.status < 200 || response.status >= 300) {
        try { response.data?.destroy?.() } catch {}
        throw new Error(`下载失败: HTTP ${response.status} ${response.statusText || ''} (${parsedUrl.href})`)
      }

      const cdName = this.parseContentDispositionFileName(response.headers['content-disposition'])
      let urlName = ''
      try { urlName = decodeURIComponent(parsedUrl.pathname.split('/').filter(Boolean).pop() || '') } catch {}
      const resolved = this.resolveSafeDownloadPath(saveDirRaw, fileName || cdName || urlName || 'download', overwrite)
      if (resolved.skipped) {
        try { response.data?.destroy?.() } catch {}
        this.recordDownloadResult(outputVariable, resolved.target)
        this.emitNodeProgress(node.id, 100, '跳过已存在文件')
        return
      }
      const target = resolved.target
      const partPath = `${target}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.part`
      let partCreated = false
      try {
        await new Promise<void>((resolvePromise, rejectPromise) => {
          const stream = response.data as NodeJS.ReadableStream & { destroy?: (e?: Error) => void }
          const writer = fs.createWriteStream(partPath)
          partCreated = true
          const total = Number(response.headers['content-length']) || 0
          let received = 0
          let lastPct = -1
          const onAbort = () => fail(new Error(state.reason || '下载已取消'))
          const cleanup = () => {
            state.controller.signal.removeEventListener('abort', onAbort)
          }
          const fail = (err: Error) => {
            cleanup()
            try { writer.destroy() } catch {}
            try { stream.destroy?.() } catch {}
            rejectPromise(err)
          }
          state.controller.signal.addEventListener('abort', onAbort, { once: true })
          stream.on('data', (chunk: Buffer) => {
            received += chunk.length
            if (total > 0) {
              const pct = Math.min(99, Math.floor((received / total) * 100))
              if (pct !== lastPct) {
                lastPct = pct
                this.emitNodeProgress(node.id, pct, `下载中 ${pct}%`)
              }
            }
          })
          stream.on('error', fail)
          writer.on('error', fail)
          writer.on('finish', () => { cleanup(); resolvePromise() })
          stream.pipe(writer)
        })
        if (this.stoppedManually) throw new TaskStoppedError('任务已被人工停止')
        if (overwrite === 'overwrite' && fs.existsSync(target)) fs.unlinkSync(target)
        fs.renameSync(partPath, target)
        partCreated = false
        this.recordDownloadResult(outputVariable, target)
        this.emitNodeProgress(node.id, 100, '下载完成')
        console.log(`URL 下载完成: ${target}`)
      } finally {
        if (partCreated) {
          try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath) } catch {}
        }
      }
    } catch (error: any) {
      if (state.controller.signal.aborted) {
        throw this.stoppedManually
          ? new TaskStoppedError('任务已被人工停止')
          : new Error(state.reason || '下载已取消')
      }
      throw new Error(`URL 下载失败 (${parsedUrl.href}): ${error?.message || error}`)
    } finally {
      clearTimeout(timer)
      if (this.activeUrlDownload === state) this.activeUrlDownload = null
    }
  }

  /** click 模式：唯一 will-download 监听 + FIFO PendingDownload 队列 */
  private async downloadFileByClick(
    node: FlowNode,
    selector: string,
    saveDirRaw: string,
    fileName: string | undefined,
    overwrite: 'rename' | 'overwrite' | 'skip',
    waitComplete: boolean,
    timeout: number,
    clickTimeout: number,
    outputVariable: string
  ): Promise<void> {
    if (!selector) throw new Error('下载文件(click 模式)未配置 selector')
    // fileName 缺省时沿用服务端/URL 建议名，需在 will-download 回调内按 item.getFilename() 计算
    const preResolved = fileName
      ? this.resolveSafeDownloadPath(saveDirRaw, fileName, overwrite)
      : null
    if (preResolved?.skipped) {
      this.recordDownloadResult(outputVariable, preResolved.target)
      this.emitNodeProgress(node.id, 100, '跳过已存在文件')
      return
    }
    this.ensureWillDownloadListener()

    let pending!: PendingDownload
    const promise = new Promise<string>((resolvePromise, rejectPromise) => {
      pending = {
        nodeId: node.id,
        target: preResolved?.target || '',
        saveDirRaw,
        overwrite,
        useSuggestedName: !fileName,
        skipped: false,
        waitComplete,
        timeoutMs: timeout * 1000,
        startTimer: setTimeout(() => {
          this.removePendingDownload(pending)
          rejectPromise(new Error(`等待下载触发超时（${clickTimeout} 秒，选择器: ${selector}）`))
        }, (clickTimeout + 5) * 1000),
        completeTimer: null,
        resolve: resolvePromise,
        reject: rejectPromise
      }
      this.pendingDownloads.push(pending)
    })
    // 提前消费 reject，避免 click 抛错时触发 unhandledRejection
    promise.catch(() => {})

    this.emitNodeProgress(node.id, 0, '等待触发下载')
    try {
      await this.clickDownloadTrigger(selector, clickTimeout * 1000)
      const finalPath = await promise
      this.recordDownloadResult(outputVariable, finalPath)
      this.emitNodeProgress(node.id, 100, pending.skipped ? '跳过已存在文件' : '下载完成')
      console.log(`点击下载完成: ${finalPath}`)
    } catch (error: any) {
      this.removePendingDownload(pending)
      pending.reject(error instanceof Error ? error : new Error(String(error)))
      throw error
    }
  }

  private async clickDownloadTrigger(selector: string, timeoutMs: number): Promise<void> {
    const wc = this.webContents
    if (!wc) throw new Error('浏览器未启动')
    const safeSelector = JSON.stringify(selector)
    const deadline = Date.now() + timeoutMs
    while (true) {
      if (!this.isRunning || this.stoppedManually) throw new TaskStoppedError('任务已被人工停止')
      const exists = await wc.executeJavaScript(`!!document.querySelector(${safeSelector})`)
      if (exists) break
      if (Date.now() >= deadline) {
        throw new Error(`等待下载触发元素超时（${Math.round(timeoutMs / 1000)} 秒）: ${selector}`)
      }
      await new Promise(r => setTimeout(r, 100))
    }
    await wc.executeJavaScript(`
      (function () {
        const el = document.querySelector(${safeSelector});
        if (!el) throw new Error('下载触发元素已消失: ' + ${safeSelector});
        el.click();
        return true;
      })()
    `)
  }

  async executeVideoDownloadNode(node: FlowNode) {
    const properties = node.properties
    // 动态引入，避免在不需要时加载
    const { VideoTools } = await import('./utils/video-tools')
    
    const { url, savePath, quality, downloadDanmaku, downloadSubtitle, downloadThumbnail, cookie } = properties as any
    
    if (!url) {
      throw new Error('下载链接不能为空')
    }
    
    if (!savePath) {
      throw new Error('保存路径不能为空')
    }
    
    console.log(`开始下载视频: ${url}, 质量: ${quality || 'best'}`)
    
    try {
      // 检查目录是否存在，不存在则创建
      const fs = require('fs')
      if (!fs.existsSync(savePath)) {
        fs.mkdirSync(savePath, { recursive: true })
      }
      
      const onProgress = (progress: number, status: string) => {
        // 发送 IPC 消息给主窗口
        const windows = BrowserWindow.getAllWindows()
        // 优先寻找 localhost 或 file 协议的窗口，排除自动化专用的浏览器窗口
        const mainWindow = windows.find(w => 
          (w.webContents.getURL().includes('localhost') || w.webContents.getURL().includes('file://')) && 
          w !== this.browserWindow
        )
        
        if (mainWindow) {
          mainWindow.webContents.send('node:progress', {
            taskId: this.currentTaskId,
            nodeId: node.id,
            progress,
            status
          })
        }
      }

      const result = await VideoTools.getInstance().downloadVideo(url, {
        savePath,
        quality,
        downloadDanmaku: !!downloadDanmaku,
        downloadSubtitle: !!downloadSubtitle,
        downloadThumbnail: !!downloadThumbnail,
        cookie,
        onProgress
      })
      
      if (!result.success) {
        throw new Error(result.message)
      }
      
      // 完成时发送 100% 进度
      onProgress(100, '下载完成')
      console.log('视频下载完成')
      
      // 显示系统通知
      if (Notification.isSupported()) {
        new Notification({
          title: '下载完成',
          body: `视频下载任务已完成`
        }).show()
      }
      
    } catch (error: any) {
      // 显示失败通知
      if (Notification.isSupported()) {
        new Notification({
          title: '下载失败',
          body: `视频下载失败: ${error.message}`
        }).show()
      }
      throw new Error(`视频下载失败: ${error.message}`)
    }
  }

  async executeVideoConvertNode(node: FlowNode) {
    const properties = node.properties as any
    const { VideoTools } = await import('./utils/video-tools')

    const inputPath = properties.inputPath as string
    const outputFormat = (properties.outputFormat || 'mp4') as any
    const outputDir = properties.outputDir as string | undefined
    const outputPath = properties.outputPath as string | undefined
    const overwrite = properties.overwrite !== false

    if (!inputPath) {
      throw new Error('输入文件不能为空')
    }

    const onProgress = (progress: number, status: string) => {
      const windows = BrowserWindow.getAllWindows()
      const mainWindow = windows.find(w =>
        (w.webContents.getURL().includes('localhost') || w.webContents.getURL().includes('file://')) &&
        w !== this.browserWindow
      )

      if (mainWindow) {
        mainWindow.webContents.send('node:progress', {
          taskId: this.currentTaskId,
          nodeId: node.id,
          progress,
          status
        })
      }
    }

    try {
      const result = await VideoTools.getInstance().convertVideo(inputPath, {
        outputFormat,
        outputDir,
        outputPath,
        overwrite,
        onProgress
      })

      if (!result.success) {
        throw new Error(result.message)
      }

      onProgress(100, '转换完成')

      if (Notification.isSupported()) {
        new Notification({
          title: '转换完成',
          body: `视频格式转换已完成`
        }).show()
      }
    } catch (error: any) {
      if (Notification.isSupported()) {
        new Notification({
          title: '转换失败',
          body: `视频格式转换失败: ${error.message}`
        }).show()
      }
      throw new Error(`视频格式转换失败: ${error.message}`)
    }
  }

  private async executeNode(node: FlowNode, nodes: FlowNode[] = []) {
    // 禁用节点：跳过执行，沿连线继续下游（同时覆盖 switch/loop 下的禁用子节点）
    if (!this.isNodeEnabled(node)) {
      console.log(`跳过已禁用节点: ${node.type} (${node.id})`)
      return
    }

    const { type, properties } = node
    
    // 只有需要浏览器的节点才检查 webContents
    if (this.nodeNeedsBrowser(node) && !this.webContents) {
      throw new Error('浏览器未启动')
    }
    
    switch (type as string) {
      case 'collect-images':
        await this.executeCollectImagesNode(node)
        break
      case 'download-file':
        await this.executeDownloadFileNode(node)
        break
      case 'start':
      case 'end':
        // 控制节点，不需要执行具体操作
        break
      case 'desktop':
        await executeDesktopNode(properties)
        break
      case 'browser':
        await this.executeBrowserNode(properties)
        break
      case 'video-download':
        await this.executeVideoDownloadNode(node)
        break
      case 'video-convert':
        await this.executeVideoConvertNode(node)
        break
      case 'click':
        await this.executeClickNode(properties)
        break
      case 'extract':
        await this.executeExtractNode(properties)
        break
      case 'keyboard':
        await this.executeKeyboardNode(properties)
        break
      case 'captcha':
        await this.executeCaptchaNode(properties)
        break
      case 'mouse':
        await this.executeMouseNode(properties)
        break
      case 'wait':
        await this.executeWaitNode(properties)
        break
      case 'screenshot':
        await this.executeScreenshotNode(properties)
        break
      case 'switch':
        await this.executeSwitchNode(properties, node, nodes)
        break
      case 'loop':
        await this.executeLoopNode(properties, node, nodes)
        break
      case 'input':
        await this.executeInputNode(properties)
        break
      case 'scroll':
        await this.executeScrollNode(properties)
        break
      case 'export':
        await this.executeExportNode(properties)
        break
      case 'power':
        await this.executePowerNode(properties)
        break
      case 'fileReader':
        await this.executeFileReaderNode(properties)
        break
      case 'voice':
        await this.executeVoiceNode(properties)
        break
      case 'email':
        await this.executeEmailNode(properties)
        break
      case 'llm':
        await this.executeLLMNode(properties)
        break
      default:
        throw new Error(`未知的节点类型: ${type}`)
    }
  }

  /**
   * 执行大模型节点：读取流程变量/文本 → 调用节点独立配置的模型 → 结果写回变量
   */
  private async executeLLMNode(properties: NodeProperties) {
    const {
      inputSource = 'variable',
      inputVariable,
      inputText = '',
      systemPrompt = '',
      userPrompt = '',
      outputVariable = 'llm_result',
      outputFormat = 'text',
      syncLastExtract = true,
    } = properties as any

    let input = ''
    if (inputSource === 'variable') {
      if (!inputVariable) throw new Error('大模型节点未配置输入变量名')
      if (!Object.prototype.hasOwnProperty.call(this.variables, inputVariable)) {
        throw new Error(`大模型节点找不到输入变量: ${inputVariable}`)
      }
      input = stringifyVariable(this.variables[inputVariable])
    } else if (inputSource === 'lastExtract') {
      input = stringifyVariable(this.lastExtractedData)
    } else {
      input = interpolateVariables(inputText, this.variables)
    }

    const finalUserPrompt = userPrompt
      ? interpolateVariables(userPrompt, this.variables)
      : input
    const finalSystemPrompt = interpolateVariables(systemPrompt, this.variables, { input })

    console.log(`开始执行大模型节点: 输入来源=${inputSource}, 输出变量=${outputVariable}`)

    let result = (
      await callLLM(
        {
          apiUrl: properties.apiUrl,
          apiKey: properties.apiKey,
          model: properties.model,
          requestFormat: properties.requestFormat,
          customHeaders: properties.customHeaders,
          requestTemplate: properties.requestTemplate,
          responsePath: properties.responsePath,
          temperature: properties.temperature,
          maxTokens: properties.maxTokens,
          timeout: properties.timeout,
        },
        { systemPrompt: finalSystemPrompt, userPrompt: finalUserPrompt, input }
      )
    ).trim()

    if (outputFormat === 'json') {
      try {
        // 兼容模型用 ```json ... ``` 包裹的响应
        const cleaned = result.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
        JSON.parse(cleaned)
        result = cleaned
      } catch {
        throw new Error('大模型节点要求 JSON 输出，但模型返回内容不是合法 JSON')
      }
    }

    const varName = (outputVariable || 'llm_result').trim()
    this.variables[varName] = result
    if (syncLastExtract !== false) {
      this.lastExtractedData = result
    }
    console.log(`大模型节点执行完成，结果已写入变量: ${varName}`)
  }

  private async executeEmailNode(properties: NodeProperties) {
    const { host, port, secure, user, pass, from, to, subject, text, html } = properties as any

    // 支持 {{变量名}} 引用上游变量（含大模型节点输出）
    const resolvedSubject = interpolateVariables(subject || 'Auto RPA Notification', this.variables)
    const resolvedText = interpolateVariables(text, this.variables)
    const resolvedHtml = interpolateVariables(html, this.variables)

    // 简单的校验
    if (!host || !user || !pass || !to) {
      throw new Error('邮件配置不完整：请检查服务器、用户、密码和收件人设置')
    }

    try {
      console.log(`正在发送邮件给: ${to}`)
      const emailService = EmailService.getInstance()
      const result = await emailService.sendEmail({
        host,
        port: Number(port),
        secure: !!secure,
        user,
        pass,
        from: from || user,
        to,
        subject: resolvedSubject,
        text: resolvedText,
        html: resolvedHtml
      })

      if (!result.success) {
        throw new Error(result.error)
      }
      console.log('邮件发送成功:', result.messageId)
    } catch (error) {
      console.error('发送邮件失败:', error)
      throw new Error(`发送邮件失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async executePowerNode(properties: NodeProperties) {
    const { actionType = 'lock', force = true } = properties as any
    try {
      if (process.platform !== 'win32') {
        throw new Error(`当前平台不支持电源节点: ${process.platform}`)
      }

      const { spawn } = require('child_process')
      const fs = require('fs')
      const path = require('path')
      const os = require('os')
      const logFile = path.join(os.tmpdir(), 'autorap-power.log')

      const run = (command: string, args: string[], options: { detached?: boolean } = {}) => {
        return new Promise<{ code: number | null; error?: any }>((resolve) => {
          const child = spawn(command, args, {
            shell: true,
            stdio: ['ignore', 'ignore', 'pipe'],
            detached: !!options.detached
          })
          let errBuf = ''
          child.stderr?.on('data', (d: any) => { errBuf += d?.toString?.() || '' })
          child.on('error', (err: any) => {
            try { fs.appendFileSync(logFile, `spawn error ${command} ${args.join(' ')}\n${String(err)}\n`) } catch {}
            resolve({ code: -1, error: err })
          })
          child.on('close', (code: number) => {
            try { if (errBuf) fs.appendFileSync(logFile, `stderr ${command} ${args.join(' ')}\n${errBuf}\n`) } catch {}
            resolve({ code })
          })
          if (options.detached) {
            try { child.unref() } catch {}
          }
        })
      }
      let command = ''
      let args: string[] = []

      switch (actionType) {
        case 'shutdown':
          command = 'shutdown'
          args = ['/s']
          if (force !== false) args.push('/f')
          args.push('/t', '0')
          break
        case 'restart':
          command = 'shutdown'
          args = ['/r']
          if (force !== false) args.push('/f')
          args.push('/t', '0')
          break
        case 'sleep':
          // 优先使用休眠（更稳定）：shutdown /h；失败再尝试 SetSuspendState 0,0,0
          // 先尝试休眠
          command = 'shutdown'
          args = ['/h']
          break
        case 'lock':
        default:
          command = 'rundll32.exe'
          args = ['user32.dll,LockWorkStation']
          break
      }

      // 主执行与降级链，优先尝试更可靠方式，并记录日志帮助定位
      if (actionType === 'lock') {
        const r1 = await run(command, args)
        if (r1.code === 0) return
        const r2 = await run('tsdiscon', [])
        if (r2.code === 0) return
        throw new Error('锁屏命令未生效（LockWorkStation/tsdiscon 均失败），请以管理员运行或检查组策略。')
      } else if (actionType === 'sleep') {
        const r1 = await run(command, args)
        if (r1.code === 0) return
        const r2 = await run('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,0,0'])
        if (r2.code === 0) return
        throw new Error('睡眠/休眠未生效（/h 与 SetSuspendState 均失败），请开启休眠并关闭混合睡眠。')
      } else {
        // shutdown/restart 直接执行（强制）
        const r1 = await run(command, args, { detached: true })
        if (r1.code !== 0) {
          throw new Error('关机/重启命令启动失败，可能被安全策略拦截。')
        }
      }
    } catch (error) {
      console.error('执行电源操作失败:', error)
      throw new Error(`执行电源操作失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async executeFileReaderNode(properties: NodeProperties) {
    const { 
      filePath, 
      fileType = 'auto', 
      fileEncoding = 'auto', 
      outputVariable = 'fileContent',
      includeMetadata = false
    } = properties as any

    if (!filePath) {
      throw new Error('文件路径不能为空')
    }

    try {
      const fs = require('fs')
      const path = require('path')
      
      // 检查文件是否存在
      if (!fs.existsSync(filePath)) {
        throw new Error(`文件不存在: ${filePath}`)
      }

      // 获取文件扩展名
      const ext = path.extname(filePath).toLowerCase().slice(1)
      const actualFileType = fileType === 'auto' ? ext : fileType

      let content = ''
      let metadata: any = {}

      switch (actualFileType) {
        case 'pdf':
          const pdfParse = require('pdf-parse')
          const pdfBuffer = fs.readFileSync(filePath)
          const pdfData = await pdfParse(pdfBuffer)
          content = pdfData.text
          if (includeMetadata) {
            metadata = {
              pages: pdfData.numpages,
              info: pdfData.info,
              version: pdfData.version
            }
          }
          break

        case 'txt':
          if (fileEncoding === 'auto') {
            // 改进的自动检测编码逻辑
            const encodings = ['utf8', 'gbk', 'gb2312', 'utf16le', 'utf16be']
            let success = false
            let bestContent = ''
            let bestEncoding = ''
            
            for (const enc of encodings) {
              try {
                const testContent = fs.readFileSync(filePath, enc)
                // 改进的乱码检测：检查是否包含大量乱码字符
                const garbledChars = (testContent.match(/[^\x00-\x7F\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g) || []).length
                const totalChars = testContent.length
                const garbledRatio = totalChars > 0 ? garbledChars / totalChars : 0
                
                // 如果乱码比例小于10%，认为是有效内容
                if (garbledRatio < 0.1 && testContent.length > 0) {
                  if (!success || testContent.length > bestContent.length) {
                    bestContent = testContent
                    bestEncoding = enc
                    success = true
                  }
                }
              } catch (e) {
                continue
              }
            }
            
            if (success) {
              content = bestContent
              console.log(`使用编码 ${bestEncoding} 读取成功`)
            } else {
              // 如果所有编码都失败，使用utf8并记录警告
              try {
                content = fs.readFileSync(filePath, 'utf8')
                console.log('使用UTF-8编码读取，可能存在乱码')
              } catch (e) {
                throw new Error('无法读取文件，尝试了多种编码格式')
              }
            }
          } else {
            // 使用指定编码
            try {
              content = fs.readFileSync(filePath, fileEncoding)
              console.log(`使用指定编码 ${fileEncoding} 读取成功`)
            } catch (encodingError) {
              // 如果指定编码失败，尝试其他编码
              const encodings = ['utf8', 'gbk', 'gb2312']
              for (const enc of encodings) {
                try {
                  content = fs.readFileSync(filePath, enc)
                  console.log(`指定编码 ${fileEncoding} 失败，使用 ${enc} 成功`)
                  break
                } catch (e) {
                  continue
                }
              }
              if (!content) {
                throw new Error(`无法读取文件，指定编码 ${fileEncoding} 失败，尝试了多种编码格式`)
              }
            }
          }
          break

        case 'docx':
          const mammoth = require('mammoth')
          const docxBuffer = fs.readFileSync(filePath)
          const docxResult = await mammoth.extractRawText({ buffer: docxBuffer })
          content = docxResult.value
          if (includeMetadata) {
            metadata = {
              messages: docxResult.messages
            }
          }
          break

        case 'doc':
          // 对于老版本的DOC文件，我们只能提供基本支持
          throw new Error('DOC格式暂不支持，请使用DOCX格式')

        default:
          throw new Error(`不支持的文件格式: ${actualFileType}`)
      }

      // 存储到变量中
      this.variables[outputVariable] = {
        content,
        metadata: includeMetadata ? metadata : undefined,
        filePath,
        fileType: actualFileType,
        size: fs.statSync(filePath).size,
        lastModified: fs.statSync(filePath).mtime
      }

      console.log(`文件读取成功: ${filePath}, 内容长度: ${content.length}`)
      console.log(`变量存储: ${outputVariable} =`, {
        content: content.substring(0, 100) + '...',
        filePath,
        fileType: actualFileType,
        size: fs.statSync(filePath).size
      })
      
    } catch (error) {
      console.error('执行文件读取失败:', error)
      throw new Error(`执行文件读取失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async executeVoiceNode(properties: NodeProperties) {
    const { 
      voiceText, 
      voiceType = 'system',
      language = 'zh-CN',
      voice = 'default',
      speed = 1.0,
      pitch = 1.0,
      volume = 0.8,
      outputFile = '',
      playImmediately = true
    } = properties as any

    if (!voiceText) {
      throw new Error('朗读文本不能为空')
    }

    try {
      // 处理变量替换（与大模型/输入/邮件节点共用同一套插值规则）
      const processedText = interpolateVariables(voiceText, this.variables)

      console.log(`Voice synthesis original text: ${voiceText}`)
      console.log(`Available variables:`, Object.keys(this.variables))
      console.log(`Voice synthesis processed text: ${String(processedText).substring(0, 200)}...`)

      if (voiceType === 'system') {
        // 使用 Web Speech API（通过渲染进程）
        if (playImmediately) {
          console.log('开始播放语音...')
          // 通过 IPC 调用渲染进程的 Web Speech API
          await this.speakWithWebSpeechAPI(processedText, {
            language,
            voice,
            speed,
            pitch,
            volume
          })
          console.log('语音播放完成')
        }

        if (outputFile) {
          // 音频文件导出功能暂时保留使用 say.js
          // 因为 Web Speech API 不直接支持导出音频文件
          await this.exportWithRetry(processedText, {
            voice: voice === 'default' ? undefined : voice,
            speed,
            pitch,
            volume
          }, outputFile)
          console.log(`语音文件已保存到: ${outputFile}`)
        }
      } else {
        // 在线TTS（这里可以集成其他TTS服务）
        throw new Error('在线语音合成暂未实现，请使用系统语音')
      }

      console.log(`语音合成完成: ${processedText.substring(0, 50)}...`)
      
    } catch (error) {
      console.error('执行语音合成失败:', error)
      // 提供更友好的错误信息
      const errorMessage = this.getFriendlyErrorMessage(error)
      throw new Error(`执行语音合成失败: ${errorMessage}`)
    }
  }

  // 使用 Web Speech API 播放语音
  private async speakWithWebSpeechAPI(text: string, options: {
    language: string
    voice: string
    speed: number
    pitch: number
    volume: number
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      // 优先使用自动化窗口，如果没有则使用主窗口
      const targetWindow = this.browserWindow || require('electron').BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('localhost') || w.webContents.getURL().includes('file://'))
      
      if (!targetWindow) {
        reject(new Error('没有可用的窗口进行语音合成'))
        return
      }

      console.log('使用窗口进行语音合成:', targetWindow === this.browserWindow ? '自动化窗口' : '主窗口')

      // 通过 IPC 调用渲染进程的 Web Speech API
      targetWindow.webContents.send('automation:speak', {
        text,
        options: {
          lang: options.language,
          voice: options.voice === 'default' ? undefined : options.voice,
          rate: options.speed,
          pitch: options.pitch,
          volume: options.volume
        }
      })

      // 监听播放完成事件
      const handleSpeechEnd = () => {
        (targetWindow.webContents as any).removeListener('automation:speech-end', handleSpeechEnd)
        (targetWindow.webContents as any).removeListener('automation:speech-error', handleSpeechError)
        resolve()
      }

      const handleSpeechError = (_event: any, error: string) => {
        (targetWindow.webContents as any).removeListener('automation:speech-end', handleSpeechEnd)
        (targetWindow.webContents as any).removeListener('automation:speech-error', handleSpeechError)
        reject(new Error(error))
      }

      (targetWindow.webContents as any).on('automation:speech-end', handleSpeechEnd)
      (targetWindow.webContents as any).on('automation:speech-error', handleSpeechError)

      // 设置超时
      setTimeout(() => {
        (targetWindow.webContents as any).removeListener('automation:speech-end', handleSpeechEnd)
        (targetWindow.webContents as any).removeListener('automation:speech-error', handleSpeechError)
        reject(new Error('语音播放超时'))
      }, 30000)
    })
  }


  // 添加带重试机制的语音导出方法
  private async exportWithRetry(text: string, options: any, outputPath: string, maxRetries: number = 3): Promise<void> {
    const say = require('say')
    
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        console.log(`语音导出尝试 ${attempt}/${maxRetries}`)
        
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(new Error('语音导出超时'))
          }, 60000) // 60秒超时
          
          say.export(text, options.voice, options.speed, outputPath, (err: any) => {
            clearTimeout(timeout)
            if (err) {
              console.error(`语音导出尝试 ${attempt} 失败:`, err)
              reject(err)
            } else {
              console.log(`语音导出尝试 ${attempt} 成功`)
              resolve(void 0)
            }
          })
        })
        
        // 如果成功，退出重试循环
        return
        
      } catch (error) {
        console.error(`语音导出尝试 ${attempt} 失败:`, error)
        
        if (attempt === maxRetries) {
          // 最后一次尝试失败，抛出错误
          throw error
        }
        
        // 等待一段时间后重试
        console.log(`等待 2 秒后重试...`)
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }
  }

  // 获取友好的错误信息
  private getFriendlyErrorMessage(error: any): string {
    const errorMessage = error instanceof Error ? error.message : String(error)
    
    // 检查是否是已知的TTS错误
    if (errorMessage.includes('J9SC') || errorMessage.includes('SelectVoice')) {
      return 'Windows中文语音引擎初始化失败，请检查系统是否安装了中文语音包'
    }
    
    if (errorMessage.includes('timeout') || errorMessage.includes('超时')) {
      return '语音播放超时，请检查系统语音服务是否正常运行'
    }
    
    if (errorMessage.includes('voice') || errorMessage.includes('语音')) {
      return '中文语音服务不可用，请检查Windows语音设置中的中文语音选项'
    }
    
    if (errorMessage.includes('permission') || errorMessage.includes('权限')) {
      return '没有语音播放权限，请检查应用程序权限设置'
    }
    
    // 返回原始错误信息，但截断过长的错误信息
    if (errorMessage.length > 200) {
      return errorMessage.substring(0, 200) + '...'
    }
    
    return errorMessage
  }

  // 诊断中文语音引擎
  async diagnoseChineseVoice(): Promise<{
    hasChineseVoice: boolean
    availableVoices: string[]
    systemInfo: any
    recommendations: string[]
  }> {
    const say = require('say')
    const os = require('os')
    
    try {
      // 获取系统信息
      const systemInfo = {
        platform: os.platform(),
        arch: os.arch(),
        version: os.release(),
        language: process.env.LANG || process.env.LC_ALL || 'unknown'
      }
      
      // 尝试获取可用语音（这个功能在say模块中可能有限）
      const availableVoices: string[] = []
      
      // 测试中文语音
      const testText = '测试中文语音'
      let hasChineseVoice = false
      
      try {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(new Error('测试超时'))
          }, 5000)
          
          say.speak(testText, undefined, 1.0, (err: any) => {
            clearTimeout(timeout)
            if (err) {
              reject(err)
            } else {
              hasChineseVoice = true
              resolve(void 0)
            }
          })
        })
      } catch (testError) {
        console.log('中文语音测试失败:', testError)
      }
      
      // 生成建议
      const recommendations: string[] = []
      
      if (!hasChineseVoice) {
        recommendations.push('1. 检查Windows语音设置中是否有中文语音选项')
        recommendations.push('2. 安装Microsoft Speech Platform Runtime')
        recommendations.push('3. 下载并安装中文语音包')
        recommendations.push('4. 在控制面板中测试语音功能')
        recommendations.push('5. 重启应用程序和系统')
      }
      
      return {
        hasChineseVoice,
        availableVoices,
        systemInfo,
        recommendations
      }
    } catch (error: any) {
      console.error('语音诊断失败:', error)
      return {
        hasChineseVoice: false,
        availableVoices: [],
        systemInfo: { error: error?.message || '未知错误' },
        recommendations: ['请检查系统语音设置', '尝试重启应用程序']
      }
    }
  }

  private async executeClickNode(properties: NodeProperties) {
    if (!this.webContents) throw new Error('浏览器未启动')

    const { 
      selector: clickSelector,
      selectorType,
      waitAfterClick,
      clickTimeout
    } = properties

    let targetSelector = clickSelector
    
    if (!targetSelector) {
      // 如果没有选择器，需要先选择元素
      try {
        const result = await this.startElementPicker()
        targetSelector = result.selector
        // 更新节点属性
        properties.selector = result.selector
        properties.selectorType = result.selectorType as "css" | "xpath" | "id" | "class" | "name"
      } catch (error: any) {
        throw new Error(`选择点击元素失败: ${error.message}`)
      }
    }

    try {
      // 根据选择器类型构建实际的选择器
      let actualSelector = targetSelector
      const currentSelectorType = selectorType || 'css'

      // 根据选择器类型构建CSS选择器
      switch (currentSelectorType) {
        case 'id':
          actualSelector = `#${targetSelector}` // 始终添加#前缀
          break
        case 'class':
          actualSelector = `.${targetSelector}` // 始终添加.前缀
          break
        case 'name':
          actualSelector = `[name="${targetSelector}"]` // 始终使用属性选择器格式
          break
        case 'xpath':
          // XPath 选择器保持不变
          break
        case 'css':
          // CSS 选择器保持不变
          break
      }

      // 使用 JSON.stringify 安全转义，避免选择器中的引号破坏 JS 字符串
      const safeSelector = JSON.stringify(actualSelector)
      const safeIframe = properties.iframeSelector ? JSON.stringify(properties.iframeSelector) : 'null'

      // 使用 JavaScript 执行点击操作
      // 内部用 try/catch 把真实错误信息回传，避免被 executeJavaScript 的通用错误吞掉
      // 找不到元素时自动等待重试一次（处理页面未完全加载的情况）
      // 智能回退：首选选择器找不到时，尝试常见备选 + Enter 提交兜底（不依赖具体按钮 DOM）
      const clickScript = `
        (async () => {
          const docRef = () => document;

          // 收集页面可见可点击元素的诊断摘要，找不到目标时随错误返回
          const collectDiag = (doc) => {
            try {
              const diag = [];
              const nodes = doc.querySelectorAll('button, input[type="submit"], input[type="button"], a, [role="button"], [onclick]');
              for (const n of nodes) {
                if (n.offsetParent === null) continue;
                const label = (n.innerText || n.value || n.textContent || '').toString().trim().slice(0, 24);
                const cls = (typeof n.className === 'string' ? n.className.split(' ')[0] : '');
                diag.push(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (cls ? '.' + cls : '') + ' "' + label + '"');
                if (diag.length >= 12) break;
              }
              return diag.length ? diag.join('\\n') : '(无可见可点击元素)';
            } catch (e) { return '(诊断收集失败: ' + e.message + ')'; }
          };

          // Enter 提交兜底：在可见文本输入框上派发回车并尝试提交表单
          const tryEnterSubmit = (doc) => {
            try {
              const inputs = doc.querySelectorAll('input[type="text"], input:not([type]), input[type="search"], textarea');
              for (const inp of inputs) {
                if (inp.offsetParent === null) continue;
                if (inp.offsetWidth <= 0 || inp.disabled || inp.readOnly) continue;
                const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
                inp.focus();
                inp.dispatchEvent(new KeyboardEvent('keydown', opts));
                inp.dispatchEvent(new KeyboardEvent('keypress', opts));
                inp.dispatchEvent(new KeyboardEvent('keyup', opts));
                const form = inp.form;
                if (form) { try { form.requestSubmit ? form.requestSubmit() : form.submit(); } catch (e) {} }
                return true;
              }
            } catch (e) {}
            return false;
          };

          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const selector = ${safeSelector};
              const iframeSelector = ${safeIframe};

              let doc = document;

              // 如果指定了 iframe 选择器，先进入 iframe
              if (iframeSelector) {
                const iframe = document.querySelector(iframeSelector);
                if (!iframe) { throw new Error('未找到 iframe: ' + iframeSelector); }
                doc = iframe.contentDocument || iframe.contentWindow.document;
                if (!doc) { throw new Error('无法访问 iframe 内部文档（可能是跨域）'); }
              }

              let element;

              // XPath查询在根文档进行
              if (selector.startsWith('//')) {
                const result = document.evaluate(selector, doc, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
                element = result.singleNodeValue;
              } else {
                element = doc.querySelector(selector);
              }

              // 智能回退：首选选择器找不到时，尝试常见的备选选择器
              // 解决 AI 生成的选择器过时问题（如百度 #su 已变更）
              if (!element) {
                const fallbacks = [
                  // 百度搜索按钮常见备选
                  'input[type="submit"]',
                  'button[value*="百度"]',
                  'input[value*="百度"]',
                  '.s_btn',
                  '#ci-submit-button',
                  '#search button',
                  '.search-button',
                  // 通用提交按钮
                  'button[type="submit"]',
                  '[role="button"]',
                ];
                for (const fb of fallbacks) {
                  try {
                    const el = doc.querySelector(fb);
                    if (el && el.offsetParent !== null) {
                      element = el;
                      break;
                    }
                  } catch {}
                }
              }

              if (!element) {
                // Enter 提交兜底：按钮找不到时，直接在可见输入框上回车提交
                if (tryEnterSubmit(doc)) {
                  return true;
                }
                if (attempt === 0) {
                  // 第一次找不到，短暂等待后重试（页面可能还在加载）
                  await new Promise(r => setTimeout(r, 300));
                  continue;
                }
                throw new Error('未找到可点击的元素: ' + selector + '（当前页面: ' + location.href + '）\\n页面可见可点击元素:\\n' + collectDiag(doc));
              }

              // 滚动到元素位置
              element.scrollIntoView({ block: 'center' });

              // 短暂让出事件循环即可，无需固定等待 300ms
              await new Promise(r => setTimeout(r, 20));

              // 执行点击
              element.click();
              return true;
            } catch (err) {
              if (attempt === 0 && err.message && err.message.includes('未找到可点击')) {
                // 找不到元素，等待后重试
                await new Promise(r => setTimeout(r, 300));
                continue;
              }
              // 其他错误直接返回
              return { __renderError: true, message: err && err.message ? err.message : String(err) };
            }
          }
          return { __renderError: true, message: '重试后仍未找到可点击的元素' };
        })()
      `
      const webContents = this.webContents
      const runClick = async () => {
        const clickResult: any = await webContents.executeJavaScript(clickScript, true)

        if (clickResult && clickResult.__renderError) {
          throw new Error(clickResult.message)
        }

        if (!clickResult) {
          throw new Error('点击操作失败')
        }
      }

      // 如果需要等待加载：仅当点击确实触发了导航时才等待，未触发导航时快速返回
      if (waitAfterClick && clickTimeout) {
        const rawClickTimeout = Number(clickTimeout)
        const clickTimeoutMs =
          Number.isFinite(rawClickTimeout) && rawClickTimeout > 0
            ? Math.min(rawClickTimeout >= 500 ? rawClickTimeout : rawClickTimeout * 1000, 300000)
            : 30000
        await this.runWithNavigationWait(webContents, runClick, clickTimeoutMs, 300)
      } else {
        await runClick()
      }
    } catch (error: any) {
      const errorMessage = error instanceof Error ? error.message : '未知错误'
      throw new Error(`点击元素失败: ${errorMessage}`)
    }
  }

  private async executeBrowserNode(properties: NodeProperties) {
    if (!this.webContents || !this.browserWindow) return

    const { 
      actionType, 
      url, 
      waitForLoad, 
      timeout,
      width, 
      height, 
      userAgent
    } = properties
    
    try {
      console.log(`执行浏览器操作: ${actionType}, 目标: ${url || '当前页面'}`);
      
      // 设置浏览器窗口大小
      if (width && height) {
        console.log(`设置窗口大小: ${width}x${height}`);
        this.browserWindow.setSize(width, height);
      }
  
      // 设置用户代理
      if (userAgent) {
        console.log(`设置用户代理: ${userAgent}`);
        this.webContents.setUserAgent(userAgent);
      }
  
      switch (actionType) {
        case 'goto':
          if (url) {
            console.log(`导航到URL: ${url}`);
            
            // 使用 Electron webContents 导航
            const webContents = this.webContents
            // 监听一次加载失败，避免静默失败导致后续节点在错误页面执行
            const onFail = (event: any, errorCode: number, errorDescription: string) => {
              if (errorCode === -3) return // ABORTED，正常
              console.error(`[did-fail-load] code=${errorCode} desc=${errorDescription} url=${event?.url}`);
            };
            webContents.on('did-fail-load', onFail)
            try {
              // loadURL 本身会在页面加载完成（did-finish-load）后 resolve，
              // 之前在其后又额外等待一次 did-finish-load，事件早已触发只能等到超时（默认 30 秒）
              const loadPromise = webContents.loadURL(url)
              const timeoutMs = timeout ? timeout * 1000 : 30000
              if (waitForLoad) {
                let timeoutId: NodeJS.Timeout | null = null
                try {
                  await Promise.race([
                    loadPromise,
                    new Promise<void>((resolve) => {
                      timeoutId = setTimeout(() => {
                        console.warn(`等待页面加载超时(${timeoutMs}ms)，继续执行`)
                        resolve()
                      }, timeoutMs)
                    })
                  ])
                } finally {
                  if (timeoutId) clearTimeout(timeoutId)
                }
              } else {
                await loadPromise
              }
              const currentUrl = webContents.getURL();
              console.log(`导航返回，当前实际 URL: ${currentUrl}`);

              // 校验：导航后 URL 与目标不一致，直接报错
              if (currentUrl && !currentUrl.startsWith(url.replace(/\/+$/, ''))) {
                console.warn(`警告: 导航后 URL(${currentUrl}) 与目标(${url})不一致，可能被重定向或未真正加载`);
              }
            } catch (error) {
              console.error('导航失败:', error);
              throw error;
            } finally {
              try {
                if (!webContents.isDestroyed()) {
                  webContents.removeListener('did-fail-load', onFail as any)
                }
              } catch {}
            }
          }
          break;
        case 'back': {
          console.log('返回上一页');
          const webContents = this.webContents
          if (!webContents.canGoBack()) {
            console.warn('没有可返回的历史页面，跳过');
            break;
          }
          if (waitForLoad) {
            await this.runWithNavigationWait(
              webContents,
              () => webContents.goBack(),
              timeout ? timeout * 1000 : 30000,
              300
            )
          } else {
            webContents.goBack()
          }
          break;
        }
        case 'forward': {
          console.log('前往下一页');
          const webContents = this.webContents
          if (!webContents.canGoForward()) {
            console.warn('没有可前进的历史页面，跳过');
            break;
          }
          if (waitForLoad) {
            await this.runWithNavigationWait(
              webContents,
              () => webContents.goForward(),
              timeout ? timeout * 1000 : 30000,
              300
            )
          } else {
            webContents.goForward()
          }
          break;
        }
        case 'reload': {
          console.log('刷新页面');
          const webContents = this.webContents
          if (waitForLoad) {
            await this.runWithNavigationWait(
              webContents,
              () => webContents.reload(),
              timeout ? timeout * 1000 : 30000,
              300
            )
          } else {
            webContents.reload()
          }
          break;
        }
        case 'close':
          console.log('关闭页面');
          this.browserWindow.close();
          this.browserWindow = null;
          this.webContents = null;
          break;
        case 'maximize':
          console.log('最大化窗口');
          this.browserWindow.maximize();
          break;
        case 'minimize':
          console.log('最小化窗口');
          this.browserWindow.minimize();
          break;
      }
      
      console.log('浏览器操作完成');
    } catch (error) {
      console.error('执行浏览器操作失败:', error);
      throw new Error(`浏览器操作失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private filterData(value: any, properties: NodeProperties): any {
    const {
      enableFilter,
      filterType,
      filterValue,
      filterCaseInsensitive,
      filterNumeric
    } = properties

    if (!enableFilter || !filterType || !filterValue) {
      return value
    }

    const filterFunction = (item: any): boolean => {
      let itemValue = item
      if (typeof item === 'object') {
        itemValue = JSON.stringify(item)
      }

      switch (filterType) {
        case 'regex': {
          const flags = filterCaseInsensitive ? 'i' : ''
          try {
            const regex = new RegExp(filterValue, flags)
            return regex.test(String(itemValue))
          } catch (e) {
            console.error('正则表达式错误:', e)
            return false
          }
        }

        case 'contains':
          return filterCaseInsensitive
            ? String(itemValue).toLowerCase().includes(filterValue.toLowerCase())
            : String(itemValue).includes(filterValue)

        case 'notContains':
          return filterCaseInsensitive
            ? !String(itemValue).toLowerCase().includes(filterValue.toLowerCase())
            : !String(itemValue).includes(filterValue)

        case 'equals':
          return filterCaseInsensitive
            ? String(itemValue).toLowerCase() === filterValue.toLowerCase()
            : String(itemValue) === filterValue

        case 'notEquals':
          return filterCaseInsensitive
            ? String(itemValue).toLowerCase() !== filterValue.toLowerCase()
            : String(itemValue) !== filterValue

        case 'greaterThan':
          if (filterNumeric) {
            const numValue = Number(itemValue)
            const numFilter = Number(filterValue)
            return !isNaN(numValue) && !isNaN(numFilter) && numValue > numFilter
          }
          return String(itemValue) > filterValue

        case 'lessThan':
          if (filterNumeric) {
            const numValue = Number(itemValue)
            const numFilter = Number(filterValue)
            return !isNaN(numValue) && !isNaN(numFilter) && numValue < numFilter
          }
          return String(itemValue) < filterValue

        default:
          return true
      }
    }

    if (Array.isArray(value)) {
      // 如果是数组，过滤每个元素
      if (Array.isArray(value[0])) {
        // 如果是二维数组（表格数据），过滤每一行
        const headers = value[0] // 保存表头
        const filteredRows = value.slice(1).filter(row => filterFunction(row))
        return [headers, ...filteredRows]
      }
      return value.filter(filterFunction)
    } else {
      // 如果是单个值，直接过滤
      return filterFunction(value) ? value : null
    }
  }

  private async executeExtractNode(properties: NodeProperties) {
    if (!this.webContents) throw new Error('浏览器未启动')

    const { 
      selector, 
      selectorType,
      extractType, 
      attributeName,
      headerSelector,
      rowSelector,
      cellSelector,
      hasHeader,
      extractInnerHTML,
      trimContent,
      variableName,
      timeout = 30 // 默认30秒
    } = properties

    // 记录提取信息
    console.log(`开始执行提取节点: 选择器=${selector}, 选择器类型=${selectorType}, 提取类型=${extractType}, 变量名=${variableName || '未设置'}`)

    // 检查选择器是否存在
    if (!selector) {
      console.log('提取失败: 选择器未设置')
      throw new Error('提取选择器未设置')
    }

    try {
      let value: any = null

      // 根据选择器类型构建实际的选择器
      let actualSelector = selector
      const currentSelectorType = selectorType || 'css'

      // 根据选择器类型构建CSS选择器
      switch (currentSelectorType) {
        case 'id':
          actualSelector = `#${selector}` // 始终添加#前缀
          break
        case 'class':
          actualSelector = `.${selector}` // 始终添加.前缀
          break
        case 'name':
          actualSelector = `[name="${selector}"]` // 始终使用属性选择器格式
          break
        case 'xpath':
          // XPath 选择器保持不变
          break
        case 'css':
          // CSS 选择器保持不变
          break
      }

      console.log(`提取数据: 选择器类型=${currentSelectorType}, 原始选择器=${selector}, 实际选择器=${actualSelector}`)

      // 智能回退：AI 生成的选择器可能过时(如老百度 .result-title 在新版结果页已不存在)。
      // 等待期间若主选择器迟迟不出现，自动尝试常见的同类回退选择器，命中即替换 actualSelector。
      const extractFallbacks = [
        '.result-title a',
        '.result-title',
        'h3.c-title a',
        '.c-title a',
        '.t a',
        '.result-op h3 a',
        '.result h3 a',
        'h3 a',
      ]

      // 使用 webContents.executeJavaScript 等待元素并提取数据
      await new Promise((resolve, reject) => {
        const startTime = Date.now()
        const checkElement = async () => {
          try {
            if (!this.webContents) return;
            // 检查主选择器；若不存在，依次检查回退选择器，命中即替换 actualSelector
            const escapedMain = actualSelector.replace(/'/g, "\\'")
            const fallbackList = extractFallbacks.map(f => `'${f.replace(/'/g, "\\'")}'`).join(',')
            const probeResult = await this.webContents.executeJavaScript(`
              (function() {
                const mainSel = '${escapedMain}';
                const mainEl = document.querySelector(mainSel);
                if (mainEl) return { hit: mainSel };
                const fallbacks = [${fallbackList}];
                for (const fb of fallbacks) {
                  const el = document.querySelector(fb);
                  if (el) return { hit: fb };
                }
                return { hit: null };
              })()
            `)
            if (probeResult && probeResult.hit) {
              if (probeResult.hit !== actualSelector) {
                console.log(`主选择器未命中，自动回退到: ${probeResult.hit}`)
                actualSelector = probeResult.hit
              }
              resolve(void 0)
              return
            }
            const exists = probeResult && probeResult.hit !== null

            if (exists) {
              resolve(void 0)
            } else if (Date.now() - startTime > timeout * 1000) {
              // 超时附带当前页面诊断：URL、标题、结果类元素候选，便于判断是没跳转还是选择器过时
              let diag = ''
              try {
                diag = await this.webContents.executeJavaScript(`
                  (function() {
                    const cands = [];
                    const nodes = document.querySelectorAll('h3 a, .c-title a, .result a, [class*="result"] [class*="title"], [class*="title"] a');
                    for (const n of nodes) {
                      if (n.offsetParent === null) continue;
                      cands.push(n.tagName.toLowerCase() + '.' + (typeof n.className==='string'?n.className.split(' ')[0]:'') + ' "' + (n.textContent||'').trim().slice(0,20) + '"');
                      if (cands.length >= 8) break;
                    }
                    return location.href + ' | title=' + document.title + ' | 候选标题元素:\\n' + (cands.length ? cands.join('\\n') : '(无)');
                  })()
                `)
              } catch (e) { diag = '(诊断获取失败: ' + e.message + ')' }
              reject(new Error(`等待选择器 ${actualSelector} 超时\\n${diag}`))
            } else {
              setTimeout(checkElement, 100)
            }
          } catch (error) {
            reject(error)
          }
        }
        checkElement()
      })
      
      console.log(`选择器 ${actualSelector} 已找到`)

      switch (extractType) {
        case 'text':
          value = await this.webContents.executeJavaScript(`
            (function() {
              const element = document.querySelector('${actualSelector.replace(/'/g, "\\'")}')
              return element ? element.textContent : null
            })()
          `)
          if (trimContent && typeof value === 'string') {
            value = value.trim()
          }
          break

        case 'attribute':
          if (attributeName) {
            value = await this.webContents.executeJavaScript(`
              (function() {
                const element = document.querySelector('${actualSelector.replace(/'/g, "\\'")}')
                return element ? element.getAttribute('${attributeName.replace(/'/g, "\\'")}'): null
              })()
            `)
            if (trimContent && typeof value === 'string') {
              value = value.trim()
            }
          }
          break

        case 'html':
          value = await this.webContents.executeJavaScript(`
            (function() {
              const element = document.querySelector('${actualSelector.replace(/'/g, "\\'")}')
              return element ? element.innerHTML : null
            })()
          `)
          if (trimContent && typeof value === 'string') {
            value = value.trim()
          }
          break

        case 'table':
          // 提取表格数据
          const tableData = []
          
          // 如果有表头
          if (hasHeader && headerSelector) {
            const headers = await this.webContents.executeJavaScript(`
              (function() {
                const cells = document.querySelectorAll('${headerSelector.replace(/'/g, "\\'")}')
                return Array.from(cells).map(cell => cell.textContent?.trim() || '')
              })()
            `)
            if (headers.length > 0) {
              tableData.push(headers)
            }
          }

          // 提取数据行
          if (rowSelector) {
            const tableRows = await this.webContents.executeJavaScript(`
              (function() {
                const rows = document.querySelectorAll('${rowSelector.replace(/'/g, "\\'")}')
                const result = []
                
                for (const row of rows) {
                  const cells = ${cellSelector ? `row.querySelectorAll('${cellSelector.replace(/'/g, "\\'")}')`  : `row.querySelectorAll('td, th')`}
                  const rowData = Array.from(cells).map(cell => cell.textContent?.trim() || '')
                  result.push(rowData)
                }
                
                return result
              })()
            `)
            
            tableData.push(...tableRows)
          }
          
          value = tableData
          break

        case 'list':
          // 提取列表数据
          value = await this.webContents.executeJavaScript(`
            (function() {
              const elements = document.querySelectorAll('${actualSelector.replace(/'/g, "\\'")}')
              return Array.from(elements).map(el => 
                ${extractInnerHTML ? 'el.innerHTML' : 'el.textContent?.trim()'}
              )
            })()
          `)
          break

        default:
          throw new Error(`不支持的提取类型: ${extractType}`)
      }

      console.log(`原始提取数据: ${value !== null ? (Array.isArray(value) ? `数组(长度=${value.length})` : `${typeof value}`) : 'null'}`)

      // 应用过滤
      value = this.filterData(value, properties)
      console.log(`过滤后数据: ${value !== null ? (Array.isArray(value) ? `数组(长度=${value.length})` : `${typeof value}`) : 'null'}`)

      if (value !== null) {
        // 始终保存最后提取的数据，无论是否有变量名
        this.lastExtractedData = value
        console.log('数据已保存为最后提取的数据', value ? '数据长度: ' + (Array.isArray(value) ? value.length : '1') : '无数据')
        
        // 如果有变量名，则保存到变量
        if (variableName) {
          this.variables[variableName] = value
          console.log(`数据已保存到变量: ${variableName}`, value ? '数据长度: ' + (Array.isArray(value) ? value.length : '1') : '无数据')
        } else {
          console.log('未指定变量名，数据仅保存为最后提取的数据')
        }
      } else {
        console.log('过滤后数据为null，没有保存数据')
      }
    } catch (error: any) {
      console.log(`提取数据失败: ${error.message}`)
      throw new Error(`提取数据失败: ${error.message}`)
    }
  }

  private async executeKeyboardNode(properties: NodeProperties) {
    if (!this.webContents) throw new Error('页面未打开')

    const { 
      keyboardActionType, 
      key, 
      modifiers = [], 
      text, 
      simulateTyping, 
      waitAfterInput, 
      waitTimeout,
      selector
    } = properties

    try {
      // 如果提供了选择器，先定位和聚焦元素
      if (selector) {
        await this.webContents.executeJavaScript(`
          (function() {
            const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
            if (element) {
              element.scrollIntoView({ behavior: 'smooth', block: 'center' })
              element.focus()
              return true
            }
            return false
          })()
        `)
      }

      switch (keyboardActionType) {
        case 'press':
          if (key) {
            // 使用 webContents.sendInputEvent 发送键盘事件
            const keyEvent: any = {
              type: 'keyDown',
              keyCode: this.getKeyCode(key)
            }
            
            // 添加修饰键
            if (modifiers && modifiers.length > 0) {
              modifiers.forEach(modifier => {
                const normalizedModifier = this.normalizeModifierKey(modifier)
                if (normalizedModifier === 'Control') keyEvent.modifiers = (keyEvent.modifiers || 0) | 2
                if (normalizedModifier === 'Alt') keyEvent.modifiers = (keyEvent.modifiers || 0) | 1
                if (normalizedModifier === 'Shift') keyEvent.modifiers = (keyEvent.modifiers || 0) | 4
                if (normalizedModifier === 'Meta') keyEvent.modifiers = (keyEvent.modifiers || 0) | 8
              })
            }
            
            const webContents = this.webContents
            const sendKey = () => {
              webContents.sendInputEvent(keyEvent)
              webContents.sendInputEvent({ ...keyEvent, type: 'keyUp' })
            }

            // 特殊处理：Enter 可能触发页面跳转，仅在实际发生导航时等待加载完成
            if (key.toLowerCase() === 'enter') {
              await this.runWithNavigationWait(webContents, sendKey, 5000, 250)
            } else {
              sendKey()
            }
          }
          break

        case 'type':
          if (text) {
            const safeSelector = JSON.stringify(selector || '')
            const safeText = JSON.stringify(text)
            if (selector) {
              // 如果有选择器，直接设置元素值；逐字符事件同步派发，不再按 typingDelay 阻塞
              await this.webContents.executeJavaScript(`
                (function() {
                  const element = document.querySelector(${safeSelector})
                  if (!element) return false
                  element.focus()
                  const text = ${safeText}
                  element.value = ''
                  ${simulateTyping ? `
                    for (let i = 0; i < text.length; i++) {
                      element.value += text[i]
                      element.dispatchEvent(new Event('input', { bubbles: true }))
                    }
                    element.dispatchEvent(new Event('change', { bubbles: true }))
                  ` : `
                    element.value = text
                    element.dispatchEvent(new Event('input', { bubbles: true }))
                    element.dispatchEvent(new Event('change', { bubbles: true }))
                  `}
                  return true
                })()
              `)
            } else {
              // 如果没有目标元素，一次性 insertText，避免逐字符等待造成卡顿
              this.webContents.insertText(text)
            }
          }
          break
      }

      // 处理等待时间
      if (waitAfterInput && waitTimeout) {
        await new Promise(resolve => setTimeout(resolve, waitTimeout))
      }
    } catch (error) {
      console.error('键盘操作失败:', error)
      throw new Error(`键盘操作失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 辅助方法：规范化修饰键名称
  private normalizeModifierKey(modifier: string): string {
    const modifierMap: { [key: string]: string } = {
      'Control': 'Control',
      'Ctrl': 'Control',
      'Alt': 'Alt',
      'Shift': 'Shift',
      'Meta': 'Meta',
      'Command': 'Meta',
      'Win': 'Meta'
    }
    return modifierMap[modifier] || modifier
  }

  // 辅助方法：获取键码
  private getKeyCode(key: string): string {
    const keyMap: { [key: string]: string } = {
      'Enter': '\u000d',
      'Tab': '\u0009',
      'Escape': '\u001b',
      'Backspace': '\u0008',
      'Delete': '\u007f',
      'ArrowUp': '\ue013',
      'ArrowDown': '\ue015',
      'ArrowLeft': '\ue012',
      'ArrowRight': '\ue014',
      'F1': '\ue031',
      'F2': '\ue032',
      'F3': '\ue033',
      'F4': '\ue034',
      'F5': '\ue035',
      'F6': '\ue036',
      'F7': '\ue037',
      'F8': '\ue038',
      'F9': '\ue039',
      'F10': '\ue03a',
      'F11': '\ue03b',
      'F12': '\ue03c'
    }
    return keyMap[key] || key
  }

  private async executeMouseNode(properties: NodeProperties) {
    if (!this.webContents) return

    const { actionType, selector, x, y } = properties
    switch (actionType) {
      case 'moveToElement':
        if (selector) {
          // 使用 webContents.executeJavaScript 模拟鼠标悬停
          await this.webContents.executeJavaScript(`
            (function() {
              const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
              if (element) {
                element.scrollIntoView({ behavior: 'smooth', block: 'center' })
                const event = new MouseEvent('mouseover', {
                  bubbles: true,
                  cancelable: true,
                  view: window
                })
                element.dispatchEvent(event)
                return true
              }
              return false
            })()
          `)
        }
        break
      case 'moveToPosition':
        if (typeof x === 'number' && typeof y === 'number') {
          // 使用 webContents.sendInputEvent 发送鼠标移动事件
          this.webContents.sendInputEvent({
            type: 'mouseMove',
            x: x,
            y: y
          })
        }
        break
    }
  }

  private async executeWaitNode(properties: NodeProperties) {
    if (!this.webContents) return

    const { waitType, timeout = 30, selector, selectorType, reverse } = properties
    
    switch (waitType) {
      case 'timeout':
        await new Promise(resolve => setTimeout(resolve, timeout * 1000))
        break
      case 'visible':
      case 'exists':
      case 'hidden':
      case 'clickable':
        if (selector) {
          // 根据选择器类型构建实际的选择器
          let actualSelector = selector
          const currentSelectorType = selectorType || 'css'

          // 根据选择器类型构建CSS选择器
          switch (currentSelectorType) {
            case 'id':
              actualSelector = `#${selector}` // 始终添加#前缀
              break
            case 'class':
              actualSelector = `.${selector}` // 始终添加.前缀
              break
            case 'name':
              actualSelector = `[name="${selector}"]` // 始终使用属性选择器格式
              break
            case 'xpath':
              // XPath 选择器保持不变
              break
            case 'css':
              // CSS 选择器保持不变
              break
          }

          console.log(`等待元素: 类型=${waitType}, 选择器类型=${currentSelectorType}, 原始选择器=${selector}, 实际选择器=${actualSelector}`)

          // 使用 webContents.executeJavaScript 等待元素状态
          await new Promise((resolve, reject) => {
            const startTime = Date.now()
            const checkCondition = async () => {
              try {
                if (!this.webContents) return;
                let conditionMet = false
                
                if (waitType === 'visible') {
                  conditionMet = await this.webContents.executeJavaScript(`
                    (function() {
                      const element = document.querySelector('${actualSelector.replace(/'/g, "\\'")}')
                      if (!element) return false
                      const rect = element.getBoundingClientRect()
                      const style = window.getComputedStyle(element)
                      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
                    })()
                  `)
                } else if (waitType === 'exists') {
                  conditionMet = await this.webContents.executeJavaScript(`
                    (function() {
                      return document.querySelector('${actualSelector.replace(/'/g, "\\'")}'') !== null
                    })()
                  `)
                } else if (waitType === 'hidden') {
                  conditionMet = await this.webContents.executeJavaScript(`
                    (function() {
                      const element = document.querySelector('${actualSelector.replace(/'/g, "\\'")}')
                      if (!element) return true
                      const rect = element.getBoundingClientRect()
                      const style = window.getComputedStyle(element)
                      return style.display === 'none' || style.visibility === 'hidden' || (rect.width === 0 && rect.height === 0)
                    })()
                  `)
                } else if (waitType === 'clickable') {
                  conditionMet = await this.webContents.executeJavaScript(`
                    (function() {
                      const element = document.querySelector('${actualSelector.replace(/'/g, "\\'")}')
                      if (!element) return false
                      const rect = element.getBoundingClientRect()
                      const style = window.getComputedStyle(element)
                      return !element.disabled && style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
                    })()
                  `)
                }
                
                // 如果是反向条件，取反
                if (reverse) {
                  conditionMet = !conditionMet
                }
                
                if (conditionMet) {
                  resolve(void 0)
                } else if (Date.now() - startTime > timeout * 1000) {
                  reject(new Error(`等待元素 ${actualSelector} 状态 ${waitType} 超时`))
                } else {
                  setTimeout(checkCondition, 100)
                }
              } catch (error) {
                reject(error)
              }
            }
            checkCondition()
          })
        }
        break
    }
  }

  private async executeScreenshotNode(properties: NodeProperties) {
    if (!this.webContents) return

    const { screenshotType, selector, path, quality } = properties
    if (!path) return

    try {
      let image: Electron.NativeImage
      
      switch (screenshotType) {
        case 'fullPage':
        case 'viewport':
          // 使用 webContents.capturePage 截取页面
          image = await this.webContents.capturePage()
          break
        case 'element':
          if (selector) {
            // 获取元素位置和大小
            const elementRect = await this.webContents.executeJavaScript(`
              (function() {
                const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
                if (!element) return null
                const rect = element.getBoundingClientRect()
                return {
                  x: rect.x,
                  y: rect.y,
                  width: rect.width,
                  height: rect.height
                }
              })()
            `)
            
            if (elementRect) {
              // 截取指定区域
              image = await this.webContents.capturePage({
                x: Math.round(elementRect.x),
                y: Math.round(elementRect.y),
                width: Math.round(elementRect.width),
                height: Math.round(elementRect.height)
              })
            } else {
              throw new Error(`找不到选择器: ${selector}`)
            }
          } else {
            throw new Error('元素截图需要提供选择器')
          }
          break
        default:
          throw new Error(`不支持的截图类型: ${screenshotType}`)
      }
      
      // 保存图片
      const fs = require('fs')
      const pathModule = require('path')
      
      // 确保目录存在
      const dir = pathModule.dirname(path)
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true })
      }
      
      // 根据文件扩展名保存不同格式
      if (path.toLowerCase().endsWith('.png')) {
        fs.writeFileSync(path, image.toPNG())
      } else if (path.toLowerCase().endsWith('.jpg') || path.toLowerCase().endsWith('.jpeg')) {
        const jpegOptions = { quality: quality || 100 }
        fs.writeFileSync(path, image.toJPEG(jpegOptions.quality))
      } else {
        // 默认保存为 PNG
        fs.writeFileSync(path, image.toPNG())
      }
      
      console.log(`截图已保存到: ${path}`)
    } catch (error) {
      console.error('截图失败:', error)
      throw new Error(`截图失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async executeSwitchNode(properties: NodeProperties, node: FlowNode, nodes: FlowNode[]) {
    if (!this.webContents) return

    const { condition, selector, value } = properties
    if (!selector) return

    let result = false
    switch (condition) {
      case 'exists':
        result = await this.webContents.executeJavaScript(`
          (function() {
            return document.querySelector('${selector.replace(/'/g, "\\'")}'') !== null
          })()
        `)
        break
      case 'notExists':
        result = await this.webContents.executeJavaScript(`
          (function() {
            return document.querySelector('${selector.replace(/'/g, "\\'")}'') === null
          })()
        `)
        break
      case 'visible':
        result = await this.webContents.executeJavaScript(`
          (function() {
            const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
            if (!element) return false
            const rect = element.getBoundingClientRect()
            const style = window.getComputedStyle(element)
            return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
          })()
        `)
        break
      case 'notVisible':
        result = await this.webContents.executeJavaScript(`
          (function() {
            const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
            if (!element) return true
            const rect = element.getBoundingClientRect()
            const style = window.getComputedStyle(element)
            return style.display === 'none' || style.visibility === 'hidden' || (rect.width === 0 && rect.height === 0)
          })()
        `)
        break
      case 'clickable':
        result = await this.webContents.executeJavaScript(`
          (function() {
            const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
            if (!element) return false
            const rect = element.getBoundingClientRect()
            const style = window.getComputedStyle(element)
            return !element.disabled && style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
          })()
        `)
        break
      case 'notClickable':
        result = await this.webContents.executeJavaScript(`
          (function() {
            const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
            if (!element) return true
            const rect = element.getBoundingClientRect()
            const style = window.getComputedStyle(element)
            return element.disabled || style.display === 'none' || style.visibility === 'hidden' || (rect.width === 0 && rect.height === 0)
          })()
        `)
        break
      case 'textContains':
        if (value) {
          result = await this.webContents.executeJavaScript(`
            (function() {
              const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
              const text = element ? element.textContent : null
              return text ? text.includes('${value.replace(/'/g, "\\'").replace(/\n/g, '\\n')}') : false
            })()
          `)
        }
        break
      case 'textNotContains':
        if (value) {
          result = await this.webContents.executeJavaScript(`
            (function() {
              const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
              const text = element ? element.textContent : null
              return text ? !text.includes('${value.replace(/'/g, "\\'").replace(/\n/g, '\\n')}') : true
            })()
          `)
        }
        break
      case 'textEquals':
        if (value) {
          result = await this.webContents.executeJavaScript(`
            (function() {
              const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
              const text = element ? element.textContent : null
              return text === '${value.replace(/'/g, "\\'").replace(/\n/g, '\\n')}'
            })()
          `)
        }
        break
      case 'textNotEquals':
        if (value) {
          result = await this.webContents.executeJavaScript(`
            (function() {
              const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
              const text = element ? element.textContent : null
              return text !== '${value.replace(/'/g, "\\'").replace(/\n/g, '\\n')}'
            })()
          `)
        }
        break
    }

    // 获取子节点
    const childNodes = nodes.filter(n => n.properties.parentId === node.id)
    
    // 根据条件结果执行相应分支
    for (const childNode of childNodes) {
      // 检查节点是否为条件分支
      const isTrueBranch = childNode.properties.branchType === 'true'
      const isFalseBranch = childNode.properties.branchType === 'false'

      // 根据条件结果选择执行分支
      if ((result && isTrueBranch) || (!result && isFalseBranch)) {
        await this.executeNode(childNode, nodes)
      }
    }

    return result
  }

  private async executeLoopNode(properties: NodeProperties, node: FlowNode, nodes: FlowNode[]) {
    if (!this.webContents) return

    const { loopType, count, selector, condition } = properties
    const childNodes = nodes.filter(n => n.properties.parentId === node.id)

    switch (loopType) {
      case 'count':
        if (count) {
          for (let i = 0; i < count; i++) {
            if (!this.isRunning) break
            // 设置循环变量
            this.variables['loopIndex'] = i
            // 执行循环体节点
            for (const childNode of childNodes) {
              await this.executeNode(childNode, nodes)
            }
          }
        }
        break

      case 'elements':
        if (selector) {
          const elements = await this.webContents.executeJavaScript(`
            Array.from(document.querySelectorAll('${selector.replace(/'/g, "\\'")}')).map((el, index) => {
              const raw = el.getAttribute('src') || el.getAttribute('href') || '';
              let absolute = '';
              try { if (raw) absolute = new URL(raw, location.href).href; } catch (e) {}
              return {
                index,
                tagName: el.tagName,
                id: el.id,
                className: typeof el.className === 'string' ? el.className : '',
                src: el.getAttribute('src') || '',
                dataset: el.dataset ? { ...el.dataset } : {},
                url: absolute
              };
            })
          `)
          for (let i = 0; i < elements.length; i++) {
            if (!this.isRunning) break
            const element = elements[i]
            // 设置循环变量
            this.variables['loopIndex'] = i
            this.variables['loopElement'] = element
            // 执行循环体节点
            for (const childNode of childNodes) {
              await this.executeNode(childNode, nodes)
            }
          }
        }
        break

      case 'condition':
        if (condition && selector) {
          let shouldContinue = true
          let iterationCount = 0
          const maxIterations = 1000 // 防止无限循环

          while (shouldContinue && iterationCount < maxIterations) {
            if (!this.isRunning) break

            // 检查条件
            shouldContinue = await this.checkLoopCondition(condition, selector)
            if (!shouldContinue) break

            // 设置循环变量
            this.variables['loopIndex'] = iterationCount
            // 执行循环体节点
            for (const childNode of childNodes) {
              await this.executeNode(childNode, nodes)
            }

            iterationCount++
          }
        }
        break
    }
  }

  private async checkLoopCondition(condition: string, selector: string): Promise<boolean> {
    if (!this.webContents) return false

    switch (condition) {
      case 'exists':
        return await this.webContents.executeJavaScript(`
          document.querySelector('${selector.replace(/'/g, "\\'")}')
        `) !== null
      case 'visible':
        return await this.webContents.executeJavaScript(`
          const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
          if (!element) return false
          const rect = element.getBoundingClientRect()
          const style = window.getComputedStyle(element)
          return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        `)
      case 'hidden':
        return !(await this.webContents.executeJavaScript(`
          const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
          if (!element) return false
          const rect = element.getBoundingClientRect()
          const style = window.getComputedStyle(element)
          return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        `))
      case 'clickable':
        return await this.webContents.executeJavaScript(`
          const element = document.querySelector('${selector.replace(/'/g, "\\'")}')
          if (!element) return false
          return !element.disabled && element.offsetParent !== null
        `)
      default:
        return false
    }
  }

  async startElementPicker(): Promise<{ selector: string; selectorType: string; iframeSelector?: string }> {
    if (!this.webContents) throw new Error('浏览器未启动')
    if (this.webContents.isDestroyed()) throw new Error('页面已关闭')
    if (this.pickerPromiseState === 'pending') throw new Error('已有正在进行的元素选择')

    this.pickerPromiseState = 'pending'
    this.isPickingElement = true
    this.pickerLock = true

    try {
      if (!this.webContents.isDestroyed()) {
        await this.waitForWebContentsReady(this.webContents)

        // ── 注入主页面拾取脚本 ──
        const mainJs = [
          '(function(){',
          'try{',
          '  var w=window;var d=document;',
          '  function clean(){',
          '    if(w.__pk){',
          '      d.removeEventListener("mouseover",w.__pk.mo);',
          '      d.removeEventListener("mouseout",w.__pk.mu);',
          '      d.removeEventListener("click",w.__pk.mc,true);',
          '      d.removeEventListener("keydown",w.__pk.kd)',
          '    }',
          '  }',
          '  clean();w.__pk={};',
          '  w.__pk.er=null;',
          '  if(d.body){w.__pk.cur=d.body.style.cursor;d.body.style.cursor="pointer"}',
          // ---- 生成选择器辅助函数 ----
          '  function genSel(t){',
          '    if(!t||t===d.body||t===d.documentElement)return"";',
          '    if(t.id)return t.id;',
          '    var p=[];var c=t;var n=t.parentElement;',
          '    while(n){',
          '      var sib=[].slice.call(n.children);',
          '      var idx=sib.indexOf(c)+1;',
          '      var tag=c.tagName.toLowerCase();',
          '      if(c.id){p.unshift("#"+c.id);break}',
          '      p.unshift(tag+":nth-child("+idx+")");',
          '      c=n;n=n.parentElement;if(p.length>10)break',
          '    }',
          '    return p.join(" > ")',
          '  }',
          // ---- 处理 iframe 消息（iframe 内部发上来的） ----
          '  w.__pk.ifrHdl=function(e){',
          '    if(e.data&&e.data.type==="__PK_IFRAME_SELECT"){',
          '      clean();',
          '      w.__pk.ifrSel=e.data.iframeSel;',
          '      w.__pk.ifrInner=e.data.innerSel;',
          '      w.__pk.sendResult(e.data.innerSel,"css",e.data.iframeSel)',
          '    }',
          '  };',
          '  w.addEventListener("message",w.__pk.ifrHdl);',
          // ---- 鼠标悬停 ----
          '  w.__pk.mo=function(e){',
          '    var t=e.target;',
          '    if(!t||t===d.body||t===d.documentElement)return;',
          '    if(w.__pk.hv){',
          '      w.__pk.hv.style.outline=w.__pk.ol||"";',
          '      w.__pk.hv.style.outlineOffset=""',
          '    }',
          '    w.__pk.hv=t;w.__pk.ol=t.style.outline;',
          '    t.style.outline="2px solid #409eff";t.style.outlineOffset="1px"',
          '  };',
          // ---- 鼠标移出 ----
          '  w.__pk.mu=function(e){',
          '    var t=e.target;if(!t)return;',
          '    if(w.__pk.hv===t){',
          '      t.style.outline=w.__pk.ol||"";t.style.outlineOffset="";w.__pk.hv=null',
          '    }',
          '  };',
          // ---- 点击主页面元素（注意：不阻止传播，让页面原本的事件处理器能正常执行） ----
          '  w.__pk.mc=function(e){',
          '    e.preventDefault();',
          '    var t=e.target;',
          '    if(!t||t===d.body||t===d.documentElement)return;',
          '    var sel=genSel(t);if(!sel)return;',
          '    var st="css";if(t.id){sel=t.id;st="id"}',
          '    clean();w.__pk.sendResult(sel,st,"")',
          '  };',
          // ---- ESC键取消 ----
          '  w.__pk.kd=function(e){',
          '    if(e.key==="Escape"){clean();w.__pk.sendCancel()}',
          '  };',
          // ---- 发送结果 ----
          '  w.__pk.sendResult=function(s,t,f){',
          '    d.removeEventListener("mouseover",w.__pk.mo);d.removeEventListener("mouseout",w.__pk.mu);d.removeEventListener("click",w.__pk.mc,true);d.removeEventListener("keydown",w.__pk.kd);',
          '    w.removeEventListener("message",w.__pk.ifrHdl);',
          '    if(d.body)d.body.style.cursor=w.__pk.cur||"";',
          '    if(w.__pk.hv){w.__pk.hv.style.outline=w.__pk.ol||"";w.__pk.hv.style.outlineOffset="";w.__pk.hv=null}',
          '    w.postMessage({type:"ELEMENT_SELECTED",selector:s,selectorType:t,iframeSelector:f},"*")',
          '  };',
          '  w.__pk.sendCancel=function(){',
          '    d.removeEventListener("mouseover",w.__pk.mo);d.removeEventListener("mouseout",w.__pk.mu);d.removeEventListener("click",w.__pk.mc,true);d.removeEventListener("keydown",w.__pk.kd);',
          '    w.removeEventListener("message",w.__pk.ifrHdl);',
          '    w.postMessage({type:"ELEMENT_SELECTED_CANCELLED"},"*")',
          '  };',
          '  d.addEventListener("mouseover",w.__pk.mo);',
          '  d.addEventListener("mouseout",w.__pk.mu);',
          '  d.addEventListener("click",w.__pk.mc,true);',
          '  d.addEventListener("keydown",w.__pk.kd);',
          // ---- 遍历同源 iframe，注入子拾取器 ----
          '  var ifrs=d.querySelectorAll("iframe");',
          '  for(var i=0;i<ifrs.length;i++){(function(){',
          '    var f=ifrs[i];',
          '    try{',
          '      var fd=f.contentDocument||f.contentWindow.document;',
          '      if(!fd||fd===d)return;',
          '      var fs=genSel(f);',
          '      if(!fd.body)return;',
          '      fd.body.style.cursor="pointer";',
          '      fd.addEventListener("click",function(e){',
          '        e.preventDefault();',
          '        var t=e.target;',
          '        if(!t||t===fd.body||t===fd.documentElement)return;',
          '        var s=t.id||function(el){var p=[];while(el&&el.parentElement){var sib=[].slice.call(el.parentElement.children);var idx=sib.indexOf(el)+1;p.unshift(el.tagName.toLowerCase()+":nth-child("+idx+")");el=el.parentElement;if(p.length>15)break}return p.join(" > ")}(t);',
          '        if(!s)return;',
          '        if(t.id)s=t.id;',
          '        w.postMessage({type:"__PK_IFRAME_SELECT",innerSel:s,iframeSel:fs},"*")',
          '      },true)',
          '    }catch(e){w.__pk.er=e.message}',
          '  })()}',
          '}catch(e){w.__pk.er=e.message}',
          '})()'
        ].join('\n')

        await this.webContents.executeJavaScript(mainJs)

        // ── 第二步：等待用户选择 ──
        const waitJs = [
          'new Promise(function(r,j){',
          '  if(window.__pk&&window.__pk.er){j(new Error(window.__pk.er));return}',
          '  var tid=null;var done=false;',
          '  function hdl(e){',
          '    if(!e.data)return;',
          '    if(e.data.type==="ELEMENT_SELECTED"){',
          '      window.removeEventListener("message",hdl);clearTimeout(tid);done=true;',
          '      r({selector:e.data.selector,selectorType:e.data.selectorType,iframeSelector:e.data.iframeSelector||""})',
          '    }',
          '    if(e.data.type==="ELEMENT_SELECTED_CANCELLED"){',
          '      window.removeEventListener("message",hdl);clearTimeout(tid);j(new Error("已取消"))',
          '    }',
          '  }',
          '  window.addEventListener("message",hdl);',
          '  tid=setTimeout(function(){if(!done){window.removeEventListener("message",hdl);j(new Error("选择元素超时"))}},300000)',
          '})'
        ].join('\n')

        const result = await this.webContents.executeJavaScript(waitJs)
        this.pickerPromiseState = 'resolved'
        return result
      } else {
        this.pickerPromiseState = 'rejected'
        throw new Error('页面已关闭，请重新打开页面')
      }
    } catch (error) {
      this.pickerPromiseState = 'rejected'
      try {
        if (this.webContents && !this.webContents.isDestroyed()) {
          await this.webContents.executeJavaScript(
            '(function(){if(window.__pk){document.removeEventListener("mouseover",window.__pk.mo);document.removeEventListener("mouseout",window.__pk.mu);document.removeEventListener("click",window.__pk.mc,true);document.removeEventListener("keydown",window.__pk.kd);if(window.__pk.hv){window.__pk.hv.style.outline=window.__pk.ol||"";window.__pk.hv.style.outlineOffset="";window.__pk.hv=null};if(document.body)document.body.style.cursor=window.__pk.cur||""}})()'
          )
        }
      } catch (cleanupError) {
        // 忽略清理错误
      }
      throw error
    } finally {
      if (this.pickerPromiseState !== 'pending') {
        this.isPickingElement = false
        this.pickerLock = false
        this.pickerPromiseState = null
      }
    }
  }

  private async executeInputNode(properties: NodeProperties) {
    if (!this.webContents) throw new Error('浏览器未启动')

    const {
      selectorType,
      selector,
      text,
      clearFirst,
      simulateTyping,
      waitAfterInput,
      waitTimeout
    } = properties

    // 支持 {{变量名}} 引用上游变量（含大模型节点输出）
    const resolvedText = interpolateVariables(text || '', this.variables)

    if (!selector || !resolvedText) throw new Error('选择器或输入文本不能为空')

    try {
      console.log(`执行输入操作: 选择器=${selector}, 类型=${selectorType}, 文本=${resolvedText}`);

      // 根据选择器类型构建实际的选择器
      let actualSelector = selector;

      switch (selectorType) {
        case 'id':
          actualSelector = `#${selector}`; // 始终添加#前缀
          break;
        case 'class':
          actualSelector = `.${selector}`; // 始终添加.前缀
          break;
        case 'name':
          actualSelector = `[name="${selector}"]`; // 始终使用属性选择器格式
          break;
        case 'xpath':
          // XPath 需要转换为 CSS 选择器或使用 evaluate
          break;
        default:
          // CSS选择器
          break;
      }
      
      console.log(`输入文本: 选择器类型=${selectorType}, 原始选择器=${selector}, 实际选择器=${actualSelector}`)

      const safeSelector = JSON.stringify(actualSelector)
      const safeIframe = properties.iframeSelector ? JSON.stringify(properties.iframeSelector) : 'null'
      const safeText = JSON.stringify(resolvedText)

      // 检查元素是否存在（包一层 try/catch，把 renderer 的含糊错误转换成明确错误并附带当前页面 URL）
      let elementExists = false
      try {
        elementExists = await this.webContents.executeJavaScript(`
          (function() {
            const sel = ${safeSelector};
            const ifr = ${safeIframe};
            let d = document;
            if (ifr) { const f = document.querySelector(ifr); if (f) { d = f.contentDocument || f.contentWindow.document; } }
            return d ? !!d.querySelector(sel) : false;
          })()
        `)
      } catch (rendererError: any) {
        const pageUrl = this.webContents.getURL()
        console.error(`元素存在性检查脚本执行失败: ${rendererError?.message || rendererError}`)
        console.error(`当前页面 URL: ${pageUrl}, 选择器: ${actualSelector}`)
        throw new Error(
          `元素定位脚本执行失败：当前页面为 ${pageUrl}，选择器 ${actualSelector} 不可用。` +
          `请检查是否已正确导航到目标页面（goto 节点是否成功加载）。原始错误: ${rendererError?.message || rendererError}`
        )
      }

      if (!elementExists) {
        const pageUrl = this.webContents.getURL()
        console.log(`未找到元素(当前页面: ${pageUrl})，尝试使用备用选择器`);
        if (selector.includes('id=') || selector.includes('#')) {
          const idSelector = selector.includes('#') ? selector : `#${selector.replace('id=', '')}`;
          actualSelector = idSelector;
        }
        // 再次检查
        const safeSelector2 = JSON.stringify(actualSelector)
        let fallbackExists = false
        try {
          fallbackExists = await this.webContents.executeJavaScript(`
            (function() {
              const sel = ${safeSelector2};
              const ifr = ${safeIframe};
              let d = document;
              if (ifr) { const f = document.querySelector(ifr); if (f) { d = f.contentDocument || f.contentWindow.document; } }
              return d ? !!d.querySelector(sel) : false;
            })()
          `)
        } catch (rendererError: any) {
          console.error(`备用选择器检查脚本执行失败: ${rendererError?.message || rendererError}`)
          fallbackExists = false
        }
        if (!fallbackExists) {
          console.error(`最终未在页面 ${pageUrl} 上找到选择器: ${actualSelector}`)
          throw new Error(
            `元素未找到：当前页面为 ${pageUrl}，选择器 ${actualSelector} 不存在。` +
            `请确认 goto 节点已正确加载目标页面，且选择器与目标页面的元素匹配。`
          )
        }
      }

      // 等待元素可见并滚动到视图中
      console.log('等待元素可见并滚动到视图中...');
      await this.webContents.executeJavaScript(`
        (function() {
          const sel = ${JSON.stringify(actualSelector)};
          const ifr = ${safeIframe};
          let d = document;
          if (ifr) { const f = document.querySelector(ifr); if (f) { d = f.contentDocument || f.contentWindow.document; } }
          if (!d) return false;
          const el = d.querySelector(sel);
          if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); return true; }
          return false;
        })()
      `)

      // 如果需要清除原有内容
      if (clearFirst) {
        console.log('清除输入框现有内容...');
        await this.webContents.executeJavaScript(`
          (function() {
            const sel = ${JSON.stringify(actualSelector)};
            const ifr = ${safeIframe};
            let d = document;
            if (ifr) { const f = document.querySelector(ifr); if (f) { d = f.contentDocument || f.contentWindow.document; } }
            if (!d) return;
            const el = d.querySelector(sel);
            if (el) { el.focus(); el.select(); el.value = ''; }
          })()
        `)
      }

      // 输入文本
      console.log(`使用${simulateTyping ? '模拟输入' : '直接填充'}方式输入文本...`);

      // 把当前页面 URL 注入到 renderer 脚本中，让 "元素未找到" 错误带上页面上下文
      const pageUrlJson = JSON.stringify(this.webContents.getURL())
      if (simulateTyping) {
        // 同步派发逐字符 input 事件，不再按 typingDelay 阻塞等待（避免长文本耗时数秒）
        await this.webContents.executeJavaScript(`
          (function() {
            const sel = ${JSON.stringify(actualSelector)};
            const ifr = ${safeIframe};
            const pageUrl = ${pageUrlJson};
            let d = document;
            if (ifr) { const f = document.querySelector(ifr); if (f) { d = f.contentDocument || f.contentWindow.document; } }
            if (!d) throw new Error('无法访问文档');
            const element = d.querySelector(sel);
            if (!element) throw new Error('元素未找到，当前页面: ' + pageUrl + ', 选择器: ' + sel);
            element.focus();
            const text = ${safeText};
            if (element.isContentEditable) {
              element.innerText = '';
              for (let i = 0; i < text.length; i++) {
                element.innerText += text[i];
                element.dispatchEvent(new Event('input', { bubbles: true }));
              }
              element.dispatchEvent(new Event('change', { bubbles: true }));
            } else {
              element.value = '';
              for (let i = 0; i < text.length; i++) {
                element.value += text[i];
                element.dispatchEvent(new Event('input', { bubbles: true }));
              }
              element.dispatchEvent(new Event('change', { bubbles: true }));
            }
          })()
        `)
      } else {
        // 智能填充：区分 input/textarea 和 contenteditable
        // 若目标元素不可见(如新版百度 #kw 为隐藏字段)，同步填充页面上所有可见文本输入框，
        // 避免真实可见搜索框仍是默认联想词导致回车提交的关键词错误。
        await this.webContents.executeJavaScript(`
          (function() {
            const sel = ${JSON.stringify(actualSelector)};
            const ifr = ${safeIframe};
            const pageUrl = ${pageUrlJson};
            let d = document;
            if (ifr) { const f = document.querySelector(ifr); if (f) { d = f.contentDocument || f.contentWindow.document; } }
            if (!d) throw new Error('无法访问文档');
            const element = d.querySelector(sel);
            if (!element) throw new Error('元素未找到，当前页面: ' + pageUrl + ', 选择器: ' + sel);
            const text = ${safeText};

            const fillEl = (el) => {
              el.focus();
              if (el.isContentEditable || (el.tagName === 'DIV' && el.getAttribute('contenteditable'))) {
                el.innerText = text;
                el.dispatchEvent(new Event('input', { bubbles: true }));
              } else if (el.tagName === 'TEXTAREA') {
                el.value = text;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
              } else {
                el.value = text;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
              }
            };

            // 先填目标元素
            fillEl(element);

            // 检测目标元素是否可见；不可见则同步填充所有可见文本输入框
            const visible = element.offsetParent !== null && element.offsetWidth > 0 && element.offsetHeight > 0;
            if (!visible) {
              const inputs = d.querySelectorAll('input[type="text"], input:not([type]), input[type="search"], textarea');
              for (const inp of inputs) {
                if (inp === element) continue;
                if (inp.offsetParent === null || inp.offsetWidth <= 0 || inp.disabled || inp.readOnly) continue;
                fillEl(inp);
              }
            }
          })()
        `)
      }

      // 等待输入完成
      if (waitAfterInput && waitTimeout) {
        console.log(`等待${waitTimeout}秒...`);
        await new Promise(resolve => setTimeout(resolve, waitTimeout * 1000))
      }

      console.log('输入操作完成');
    } catch (error: any) {
      const errorMessage = error.message || '未知错误';
      console.error('输入文本失败:', error);
      throw new Error(`输入文本失败: ${errorMessage}`);
    }
  }

  /**
   * 等待滚动动画稳定：主进程短轮询页面滚动位置，连续两次不变即返回，超时兜底。
   * 替代原先固定 sleep(1000)，普通瞬间滚动约 50~100ms 即可继续。
   * 放在主进程轮询而不是依赖页面 requestAnimationFrame，避免窗口隐藏时被节流卡住。
   */
  private async waitForScrollToSettle(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + Math.max(100, timeoutMs)
    let lastX: number | null = null
    let lastY: number | null = null
    let stable = 0
    while (Date.now() < deadline) {
      if (!this.webContents || this.webContents.isDestroyed()) return
      let pos: { x: number; y: number } | null = null
      try {
        pos = await this.webContents.executeJavaScript('({ x: window.scrollX, y: window.scrollY })')
      } catch {
        return
      }
      if (pos && pos.x === lastX && pos.y === lastY) {
        stable++
        if (stable >= 2) return
      } else {
        stable = 0
        lastX = pos ? pos.x : null
        lastY = pos ? pos.y : null
      }
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }

  private async executeScrollNode(properties: NodeProperties) {
    if (!this.webContents) return

    const { actionType, selector, selectorType, x, y, smooth, waitForScroll, timeout } = properties
    const timeoutMs = Number(timeout) > 0 ? Math.min(Number(timeout) * 1000, 60000) : 5000
    const behavior = smooth ? 'smooth' : 'auto'

    try {
      switch (actionType) {
        case 'scrollToElement':
          if (selector) {
            // 根据选择器类型构建实际的选择器
            let actualSelector = selector
            const currentSelectorType = selectorType || 'css'

            switch (currentSelectorType) {
              case 'id':
                actualSelector = `#${selector}`
                break
              case 'class':
                actualSelector = `.${selector}`
                break
              case 'name':
                actualSelector = `[name="${selector}"]`
                break
              case 'xpath':
                // XPath 选择器保持不变
                break
              case 'css':
                // CSS 选择器保持不变
                break
            }

            console.log(`滚动到元素: 选择器类型=${currentSelectorType}, 原始选择器=${selector}, 实际选择器=${actualSelector}`)

            await this.webContents.executeJavaScript(`
              (function() {
                const element = document.querySelector(${JSON.stringify(actualSelector)})
                if (element) {
                  element.scrollIntoView({ behavior: '${behavior}', block: 'center' })
                  return true
                }
                return false
              })()
            `)

            if (waitForScroll) {
              await this.waitForScrollToSettle(timeoutMs)
            }
          }
          break

        case 'scrollToPosition':
          if (typeof x === 'number' && typeof y === 'number') {
            await this.webContents.executeJavaScript(`
              window.scrollTo({
                left: ${x},
                top: ${y},
                behavior: '${behavior}'
              })
            `)
            if (waitForScroll) {
              await this.waitForScrollToSettle(timeoutMs)
            }
          }
          break

        case 'scrollToTop':
          await this.webContents.executeJavaScript(`
            window.scrollTo({
              left: 0,
              top: 0,
              behavior: '${behavior}'
            })
          `)
          if (waitForScroll) {
            await this.waitForScrollToSettle(timeoutMs)
          }
          break

        case 'scrollToBottom':
          await this.webContents.executeJavaScript(`
            window.scrollTo({
              left: 0,
              top: document.documentElement.scrollHeight,
              behavior: '${behavior}'
            })
          `)
          if (waitForScroll) {
            await this.waitForScrollToSettle(timeoutMs)
          }
          break
      }
    } catch (error: any) {
      throw new Error(`滚动操作失败: ${error.message}`)
    }
  }

  async previewExtraction(properties: NodeProperties): Promise<string | any[]> {
    if (!this.webContents) throw new Error('浏览器未启动')

    const { 
      selector, 
      extractType, 
      attributeName,
      headerSelector,
      rowSelector,
      cellSelector,
      hasHeader,
      extractInnerHTML,
      trimContent,
      selectorType
    } = properties

    if (!selector) throw new Error('请先选择要提取的元素')

    try {
      let value: any = null
      // 根据选择器类型构建实际的选择器
      let actualSelector = selector
      switch (selectorType) {
        case 'id':
          actualSelector = selector.startsWith('#') ? selector : `#${selector}`
          break
        case 'class':
          actualSelector = selector.startsWith('.') ? selector : `.${selector}`
          break
        case 'name':
          actualSelector = selector.startsWith('[name="') ? selector : `[name="${selector}"]`
          break
        // xpath保持不变
      }

      // 检查元素是否存在
      const elementExists = await this.webContents.executeJavaScript(`
        document.querySelector('${actualSelector.replace(/'/g, "\\'")}')
      `) !== null
      
      if (!elementExists) {
        throw new Error('未找到匹配的元素，请检查选择器是否正确')
      }

      switch (extractType) {
        case 'text':
          // 提取所有匹配元素的文本
          value = await this.webContents.executeJavaScript(`
            Array.from(document.querySelectorAll('${actualSelector.replace(/'/g, "\\'")}')).map(el => el.textContent?.trim() || '')
          `).catch(error => {
            throw new Error(`提取文本失败: ${error.message}`)
          })
          // 如果只有一个元素，返回单个值而不是数组
          if (Array.isArray(value) && value.length === 1) {
            value = value[0]
          }
          break

        case 'list':
          value = await this.webContents.executeJavaScript(`
            Array.from(document.querySelectorAll('${actualSelector.replace(/'/g, "\\'")}')).map(el => 
              ${extractInnerHTML} ? el.innerHTML.trim() : el.textContent?.trim() || ''
            ).filter(text => text !== '') // 过滤掉空字符串
          `).catch(error => {
            throw new Error(`提取列表失败: ${error.message}`)
          })
          break

        case 'attribute':
          if (attributeName) {
            value = await this.webContents.executeJavaScript(`
              const element = document.querySelector('${actualSelector.replace(/'/g, "\\'")}')
              return element ? element.getAttribute('${attributeName}') : null
            `)
            if (trimContent && typeof value === 'string') {
              value = value.trim()
            }
          }
          break

        case 'html':
          value = await this.webContents.executeJavaScript(`
            (() => {
              const element = document.querySelector('${actualSelector.replace(/'/g, "\\'")}')
              return element ? element.innerHTML : null
            })()
          `)
          if (trimContent && typeof value === 'string') {
            value = value.trim()
          }
          break

        case 'table':
          const tableData: string[][] = []
          
          if (hasHeader && headerSelector) {
            const headers = await this.webContents.executeJavaScript(`
              (() => {
                const cells = document.querySelectorAll('${headerSelector.replace(/'/g, "\\'")}')
                return Array.from(cells).map(cell => cell.textContent?.trim() || '')
              })()
            `)
            if (headers && headers.length > 0) {
              tableData.push(headers)
            }
          }

          if (rowSelector) {
            const tableRows = await this.webContents.executeJavaScript(`
              (() => {
                const rows = document.querySelectorAll('${rowSelector.replace(/'/g, "\\'")}')
                const cellSel = '${cellSelector ? cellSelector.replace(/'/g, "\\'"): 'td, th'}'
                return Array.from(rows).map(row => {
                  const cells = row.querySelectorAll(cellSel)
                  return Array.from(cells).map(cell => cell.textContent?.trim() || '')
                })
              })()
            `)
            
            if (tableRows && Array.isArray(tableRows)) {
              tableData.push(...tableRows)
            }
          }
          
          value = tableData
          break

        default:
          throw new Error(`不支持的提取类型: ${extractType}`)
      }

      // 应用过滤
      value = this.filterData(value, properties)

      // 确保返回的数据是可序列化的
      if (Array.isArray(value)) {
        return value.map(item => {
          if (item === null || item === undefined) return ''
          return String(item).trim()
        }).filter(item => item !== '')
      } else if (value === null || value === undefined) {
        return ''
      } else {
        return String(value).trim()
      }
    } catch (error: any) {
      console.error('提取预览失败:', error)
      throw new Error(`提取预览失败: ${error.message}`)
    }
  }

  private async executeExportNode(properties: NodeProperties) {
    const {
      exportType,
      fileName,
      dataSource,
      variableName,
      sheetName,
      delimiter,
      includeHeaders,
      encoding,
      saveMode = 'auto',  // 默认为自动保存
      savePath            // 预设的保存路径
    } = properties

    console.log(`开始执行导出节点, 数据源: ${dataSource}${dataSource === 'variable' ? ', 变量名: ' + variableName : ''}`)
    console.log(`导出模式: ${saveMode}${saveMode === 'select' ? '(手动选择保存位置)' : '(自动保存)'}`)
    if (savePath) {
      console.log(`预设保存路径: ${savePath}`)
    }
    
    // 添加重试逻辑，等待提取数据
    let data;
    let retryCount = 0;
    const maxRetries = 5; // 增加到5次重试
    const retryDelay = 1000; // 增加到1000毫秒

    while (retryCount < maxRetries) {
      // 获取要导出的数据
      if (dataSource === 'variable' && variableName) {
        data = this.variables[variableName];
        console.log(`尝试从变量获取数据 [${retryCount+1}/${maxRetries}]: `, variableName, data ? '找到数据' : '未找到数据')
      } else if (dataSource === 'extract') {
        data = this.lastExtractedData;
        console.log(`尝试获取最后提取的数据 [${retryCount+1}/${maxRetries}]: `, data ? '找到数据' : '未找到数据')
      }

      // 如果找到数据，退出循环
      if (data) {
        console.log('成功获取数据，数据类型: ', typeof data, Array.isArray(data) ? '数组长度: ' + data.length : '')
        break;
      }

      console.log(`未找到数据，等待 ${retryDelay}ms 后重试...`)
      // 等待一段时间再重试
      await new Promise(resolve => setTimeout(resolve, retryDelay));
      retryCount++;
    }

    if (!data) {
      console.log('所有重试均失败，没有找到要导出的数据')
      throw new Error('没有找到要导出的数据');
    }

    // 确保数据是数组
    if (!Array.isArray(data)) {
      data = [data];
    }

    // 执行导出
    try {
      console.log('准备导出数据，通过IPC发送到渲染进程...');
      
      // 检查我们是否有可用的WebContents来发送IPC消息
      // 关键：导出 IPC 监听器(automation:export-data)只注册在主应用窗口(加载 app/localhost 页面)的渲染进程。
      // 不能用 getFocusedWindow()/getAllWindows()[0]，那可能是自动化百度浏览器窗口，它没有导出监听器，
      // 会导致消息丢失、文件不产出。这里优先找加载了 app 页面(localhost/file://)的窗口。
      const { BrowserWindow } = require('electron');
      let win: any = null;
      const allWins = BrowserWindow.getAllWindows();
      for (const w of allWins) {
        try {
          const url = w.webContents?.getURL() || '';
          // 主应用窗口：dev 下是 localhost:5174，打包后是 file://
          if (url.includes('localhost') || url.startsWith('file://')) { win = w; break; }
        } catch {}
      }
      // 回退：找不到明确的 app 窗口时，再用 focus/第一个窗口
      if (!win) {
        win = BrowserWindow.getFocusedWindow() || allWins[0];
      }

      if (!win) {
        throw new Error('找不到有效的浏览器窗口来执行导出');
      }
      console.log(`导出 IPC 目标窗口 URL: ${win.webContents?.getURL?.() || '未知'}`);
      
      // 记录完整的导出选项
      console.log(`完整导出选项: saveMode=${saveMode}, savePath=${savePath || '未设置'}, exportType=${exportType}, fileName=${fileName || 'export'}`);

      // 兜底：auto 模式但未设置 savePath 时，默认保存到系统 Downloads 目录。
      // 否则渲染进程会回退到浏览器 saveAs，在自动化无人值守场景下不会真正落盘。
      let effectiveSavePath = savePath;
      if (saveMode === 'auto' && (!effectiveSavePath || !effectiveSavePath.trim())) {
        try {
          effectiveSavePath = app.getPath('downloads');
          if (!fs.existsSync(effectiveSavePath)) {
            fs.mkdirSync(effectiveSavePath, { recursive: true });
          }
          console.log(`auto 模式未指定保存路径，使用默认导出目录: ${effectiveSavePath}`);
        } catch (e: any) {
          console.warn('获取默认导出目录失败，将回退到浏览器保存:', e?.message || e);
          effectiveSavePath = savePath || '';
        }
      }

      // 使用IPC向渲染进程发送导出请求
      win.webContents.send('automation:export-data', {
        data,
        options: {
          type: exportType,
          fileName: fileName || 'export',
          sheetName,
          delimiter,
          includeHeaders,
          encoding,
          saveMode: saveMode,        // 直接使用传入的saveMode
          savePath: effectiveSavePath // 传递(兜底后的)预设保存路径
        }
      });
      
      console.log('导出请求已发送到渲染进程');
    } catch (error) {
      console.error('导出过程中出错:', error);
      throw new Error(`导出失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * 执行验证码识别节点
   */
  private async executeCaptchaNode(properties: NodeProperties) {
    if (!this.webContents) throw new Error('浏览器未启动')

    const {
      provider = 'baidu',
      apiKey,
      secretKey,
      apiUrl,
      captchaSource = 'element',
      captchaSelector,
      captchaType = 'normal',
      resultVariable = 'captcha_result',
      inputSelector,
      autoInput = true,
      timeout = 30,
      retryCount = 2,
      onFailure = 'manual',
      saveImage = false,
      imagePath = './captcha_images/'
    } = properties

    if (!apiKey) {
      throw new Error('验证码识别需要配置API Key')
    }

    console.log(`开始验证码识别: 服务商=${provider}, 获取方式=${captchaSource}, 类型=${captchaType}`)

    try {
      // 动态导入验证码服务
      const { CaptchaService } = await import('../src/services/captcha-service')
      
      const captchaService = new CaptchaService({
        provider: provider as any,
        apiKey,
        secretKey,
        apiUrl,
        timeout: timeout * 1000
      })

      let imageData: Buffer | null = null
      let attempts = 0
      let recognitionResult: any = null

      // 重试机制
      while (attempts <= retryCount && !recognitionResult?.success) {
        attempts++
        console.log(`验证码识别尝试 ${attempts}/${retryCount + 1}`)

        try {
          // 获取验证码图片
          switch (captchaSource) {
            case 'element':
              if (!captchaSelector) {
                throw new Error('元素截图需要提供验证码选择器')
              }
              
              // 等待验证码元素出现并截图
              const elementExists = await this.webContents.executeJavaScript(`
                (() => {
                  const element = document.querySelector('${captchaSelector.replace(/'/g, "\\'")}');
                  return element && element.offsetParent !== null;
                })()
              `);
              
              if (!elementExists) {
                throw new Error('验证码元素不存在或不可见');
              }
              
              // 使用 webContents.capturePage 截取整个页面，然后裁剪元素区域
              const rect = await this.webContents.executeJavaScript(`
                (() => {
                  const element = document.querySelector('${captchaSelector.replace(/'/g, "\\'")}');
                  if (!element) return null;
                  const rect = element.getBoundingClientRect();
                  return {
                    x: rect.x,
                    y: rect.y,
                    width: rect.width,
                    height: rect.height
                  };
                })()
              `);
              
              if (rect) {
                const fullImage = await this.webContents.capturePage();
                // 这里需要裁剪图片，但 Electron 的 capturePage 返回的是 NativeImage
                // 暂时使用全页面截图
                imageData = fullImage.toPNG();
              }
              break

            case 'screenshot':
              // 全页面截图
              const fullImage = await this.webContents.capturePage();
              imageData = fullImage.toPNG();
              break

            case 'upload':
              throw new Error('上传图片模式需要在前端实现')

            default:
              throw new Error(`不支持的验证码获取方式: ${captchaSource}`)
          }

          if (!imageData) {
            throw new Error('获取验证码图片失败')
          }

          // 保存图片（如果需要）
          if (saveImage) {
            const fs = require('fs')
            const path = require('path')
            
            // 确保目录存在
            const saveDir = path.resolve(imagePath)
            if (!fs.existsSync(saveDir)) {
              fs.mkdirSync(saveDir, { recursive: true })
            }
            
            const fileName = `captcha_${Date.now()}.png`
            const filePath = path.join(saveDir, fileName)
            fs.writeFileSync(filePath, imageData)
            console.log(`验证码图片已保存: ${filePath}`)
          }

          // 调用识别服务
          recognitionResult = await captchaService.recognize(imageData, captchaType)
          
          if (recognitionResult.success && recognitionResult.text) {
            console.log(`验证码识别成功: ${recognitionResult.text}`)
            
            // 存储结果到变量
            if (!this.variables) {
              this.variables = new Map()
            }
            this.variables.set(resultVariable, recognitionResult.text)
            
            // 自动输入（如果配置了）
            if (autoInput && inputSelector && captchaType === 'normal') {
              try {
                const inputSuccess = await this.webContents.executeJavaScript(`
                  (() => {
                    const input = document.querySelector('${inputSelector.replace(/'/g, "\\'")}');
                    if (!input) return false;
                    
                    input.focus();
                    input.value = '${recognitionResult.text.replace(/'/g, "\\'")}' ;
                    
                    // 触发输入事件
                    const inputEvent = new Event('input', { bubbles: true });
                    const changeEvent = new Event('change', { bubbles: true });
                    input.dispatchEvent(inputEvent);
                    input.dispatchEvent(changeEvent);
                    
                    return true;
                  })()
                `);
                
                if (inputSuccess) {
                  console.log(`验证码已自动输入到: ${inputSelector}`);
                } else {
                  throw new Error('输入元素不存在');
                }
              } catch (inputError) {
                console.warn(`自动输入验证码失败: ${inputError}`);
                // 输入失败不影响识别结果
              }
            }
            
            break // 识别成功，退出重试循环
          } else {
            console.warn(`验证码识别失败 (尝试 ${attempts}): ${recognitionResult.error || '未知错误'}`)
            
            // 如果不是最后一次尝试，等待一段时间再重试
            if (attempts <= retryCount) {
              await new Promise(resolve => setTimeout(resolve, 2000));
            }
          }
        } catch (attemptError: any) {
          console.error(`验证码识别尝试 ${attempts} 出错:`, attemptError)
          
          // 如果不是最后一次尝试，等待一段时间再重试
          if (attempts <= retryCount) {
            await new Promise(resolve => setTimeout(resolve, 2000));
          }
        }
      }

      // 处理最终结果
      if (!recognitionResult?.success) {
        const errorMsg = `验证码识别失败，已尝试 ${attempts} 次`
        
        switch (onFailure) {
          case 'stop':
            throw new Error(errorMsg)
          
          case 'continue':
            console.warn(`${errorMsg}，继续执行流程`)
            // 设置空结果
            if (!this.variables) {
              this.variables = new Map()
            }
            this.variables.set(resultVariable, '')
            break
          
          case 'manual':
            console.log(`${errorMsg}，等待人工处理`)
            
            // 通知前端显示人工处理界面
            const { BrowserWindow } = require('electron')
            const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
            
            if (win) {
              win.webContents.send('automation:manual-captcha', {
                message: '验证码识别失败，请人工处理',
                imageData: imageData?.toString('base64'),
                resultVariable,
                inputSelector
              })
              
              // 等待人工处理完成的信号
              // 这里可以实现一个等待机制
              console.log('等待人工处理验证码...')
            }
            break
        }
      }

    } catch (error: any) {
      const errorMessage = error instanceof Error ? error.message : '未知错误'
      console.error('验证码识别节点执行失败:', errorMessage)
      throw new Error(`验证码识别失败: ${errorMessage}`)
    }
  }



  /**
   * 获取变量值
   */
  getVariable(name: string): any {
    return this.variables?.[name]
  }

  /**
   * 设置变量值
   */
  setVariable(name: string, value: any): void {
    if (!this.variables) {
      this.variables = new Map()
    }
    this.variables.set(name, value)
  }

  /**
   * 删除变量
   */
  deleteVariable(name: string): boolean {
    if (!this.variables) {
      return false
    }
    return this.variables.delete(name)
  }

  /**
   * 清空所有变量
   */
  clearVariables(): void {
    if (this.variables) {
      this.variables.clear()
    }
  }
}   

// 扩展 window 接口
declare global {
  interface Window {
    _elementPicker: {
      enabled: boolean
      hoveredElement: HTMLElement | null
      originalOutline: string
      originalCursor: string
      enable(): void
      disable(): void
      handleMouseOver(event: MouseEvent): void
      handleMouseOut(event: MouseEvent): void
      handleClick(event: MouseEvent): void
      generateSelector(element: HTMLElement): { selector: string, selectorType: string }
      getFullPath(element: HTMLElement): string
    }
  }
}
