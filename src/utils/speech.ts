/**
 * 语音合成工具
 *
 * 双引擎设计：
 *  - KokoroTTSEngine：本地 Kokoro-82M (v1.1-zh) 推理，音质远优于系统语音，首次运行自动下载模型并缓存
 *  - SpeechSynthesisManager：浏览器原生 Web Speech API，作为兜底
 *
 * speak() 默认优先走 Kokoro，加载或推理失败时自动回退到系统语音，保证调用方永不中断。
 */

// RawAudio 来自 @huggingface/transformers（kokoro-js 的传递依赖），这里用结构化类型替代直接 import，
// 避免顶层未安装该包时类型解析失败。
interface RawAudioLike {
  audio: Float32Array | Float32Array[]
  sampling_rate: number
}

export interface VoiceOptions {
  rate?: number // 语速 (0.1 - 10)
  pitch?: number // 音调 (0 - 2)
  volume?: number // 音量 (0 - 1)
  lang?: string // 语言代码
  voice?: string // 语音名称（系统语音名 或 Kokoro 音色 id，如 zf_001）
  engine?: 'kokoro' | 'system' // 强制指定引擎，缺省按 Kokoro 优先 + 自动回退
}

export interface SpeechResult {
  success: boolean
  error?: string
  message?: string
}

/* -------------------------------------------------------------------------- */
/*                              Kokoro 本地引擎                                */
/* -------------------------------------------------------------------------- */

const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.1-zh-ONNX'
const KOKORO_DEFAULT_VOICE = 'zf_001'
// 音色 .bin 放在 public/kokoro/voices 下，运行时以静态资源加载
const KOKORO_VOICE_PATH = '/kokoro/voices'

/** 已知的中文 Kokoro 音色列表（用于 UI 下拉）。keyof typeof VOICES 过长，这里手动维护常用子集 */
export const KOKORO_ZH_VOICES: Array<{ value: string; label: string; gender: '女' | '男' }> = [
  { value: 'zf_001', label: '女声 001（默认·温暖自然）', gender: '女' },
  { value: 'zf_002', label: '女声 002', gender: '女' },
  { value: 'zf_003', label: '女声 003', gender: '女' },
  { value: 'zf_004', label: '女声 004', gender: '女' },
  { value: 'zf_005', label: '女声 005', gender: '女' },
  { value: 'zf_006', label: '女声 006', gender: '女' },
  { value: 'zf_007', label: '女声 007', gender: '女' },
  { value: 'zf_008', label: '女声 008', gender: '女' },
  { value: 'zf_017', label: '女声 017', gender: '女' },
  { value: 'zf_018', label: '女声 018', gender: '女' },
  { value: 'zf_019', label: '女声 019', gender: '女' },
  { value: 'zf_021', label: '女声 021', gender: '女' },
  { value: 'zm_009', label: '男声 009', gender: '男' },
  { value: 'zm_010', label: '男声 010', gender: '男' },
  { value: 'zm_011', label: '男声 011', gender: '男' },
  { value: 'zm_012', label: '男声 012', gender: '男' },
  { value: 'zm_013', label: '男声 013', gender: '男' },
  { value: 'zm_014', label: '男声 014', gender: '男' },
  { value: 'zm_015', label: '男声 015', gender: '男' },
  { value: 'zm_016', label: '男声 016', gender: '男' },
]

class KokoroTTSEngine {
  private tts: any = null
  private loadingPromise: Promise<any> | null = null
  private currentSource: AudioBufferSourceNode | null = null
  private audioCtx: AudioContext | null = null

  /** 探测可用的推理设备：优先 WebGPU，否则退到 wasm */
  private async resolveDevice(): Promise<'webgpu' | 'wasm'> {
    try {
      // 浏览器环境下 navigator.gpu 存在即认为 WebGPU 可用
      const nav = navigator as any
      if (nav?.gpu) {
        return 'webgpu'
      }
    } catch {
      /* ignore */
    }
    return 'wasm'
  }

  /** 懒加载模型（单例，并发调用共享同一个 promise） */
  async ensureLoaded(onProgress?: (msg: string) => void): Promise<any> {
    if (this.tts) return this.tts
    if (this.loadingPromise) return this.loadingPromise

    this.loadingPromise = (async () => {
      const device = await this.resolveDevice()
      onProgress?.(`正在加载 Kokoro 本地语音模型（首次需下载，约 300MB），设备: ${device}`)

      // 动态 import，避免未启用 Kokoro 时拖累首屏
      const { KokoroTTS } = await import('@uzen/kokoro-js')

      const tts = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
        dtype: 'fp32',
        device,
        voicePath: KOKORO_VOICE_PATH,
        progress_callback: (p: { status: string; file?: string; progress?: number }) => {
          if (p?.status === 'progress' && p.file) {
            onProgress?.(`下载 ${p.file}：${Math.round(p.progress ?? 0)}%`)
          }
        },
      })
      this.tts = tts
      return tts
    })()

    try {
      return await this.loadingPromise
    } finally {
      this.loadingPromise = null
    }
  }

  isReady(): boolean {
    return !!this.tts
  }

  /** 把 RawAudio 解码为 AudioBuffer 并播放 */
  private async playRawAudio(raw: RawAudioLike, volume: number): Promise<void> {
    const data: Float32Array = Array.isArray(raw.audio)
      ? // 多块拼接
        Float32Array.from(
          { length: raw.audio.reduce((n: number, c: Float32Array) => n + c.length, 0) },
          (_, i) => {
            let offset = 0
            for (const chunk of raw.audio as Float32Array[]) {
              if (i < offset + chunk.length) return chunk[i - offset]
              offset += chunk.length
            }
            return 0
          }
        )
      : raw.audio

    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioContext()
    }
    const ctx = this.audioCtx

    // 采样率不匹配时重采样（简单线性插值）
    let pcm = data
    if (raw.sampling_rate !== ctx.sampleRate) {
      pcm = this.resample(data, raw.sampling_rate, ctx.sampleRate)
    }

    const buffer = ctx.createBuffer(1, pcm.length, ctx.sampleRate)
    // copyToChannel 要求 Float32Array<ArrayBuffer>，这里用 set 兜底写入
    const channel = buffer.getChannelData(0)
    channel.set(pcm)

    const gain = ctx.createGain()
    gain.gain.value = volume
    gain.connect(ctx.destination)

    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(gain)

    this.currentSource?.stop()
    this.currentSource = source

    return new Promise<void>((resolve) => {
      source.onended = () => {
        if (this.currentSource === source) this.currentSource = null
        resolve()
      }
      // AudioBufferSourceNode 没有 onerror 事件；解码阶段已成功，播放失败无需 reject
      source.start()
    })
  }

  private resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
    if (fromRate === toRate) return input
    const ratio = toRate / fromRate
    const outLen = Math.round(input.length * ratio)
    const out = new Float32Array(outLen)
    for (let i = 0; i < outLen; i++) {
      const src = i / ratio
      const i0 = Math.floor(src)
      const i1 = Math.min(i0 + 1, input.length - 1)
      const frac = src - i0
      out[i] = input[i0] * (1 - frac) + input[i1] * frac
    }
    return out
  }

  /** 合成并播放；成功返回 true，失败抛错由调用方回退 */
  async speak(
    text: string,
    opts: { voice?: string; speed?: number; volume?: number },
    onProgress?: (msg: string) => void
  ): Promise<void> {
    const tts = await this.ensureLoaded(onProgress)
    const voice = opts.voice && opts.voice !== 'default' ? opts.voice : KOKORO_DEFAULT_VOICE
    const speed = opts.speed && opts.speed > 0 ? opts.speed : 1.0
    const volume = opts.volume !== undefined ? opts.volume : 0.8

    const raw = (await tts.generate(text, { voice, speed })) as RawAudioLike
    await this.playRawAudio(raw, volume)
  }

  stop(): void {
    try {
      this.currentSource?.stop()
    } catch {
      /* ignore */
    }
    this.currentSource = null
  }
}

export const kokoroEngine = new KokoroTTSEngine()

/* -------------------------------------------------------------------------- */
/*                           Web Speech 兜底引擎                                */
/* -------------------------------------------------------------------------- */

class SpeechSynthesisManager {
  private static instance: SpeechSynthesisManager
  private currentUtterance: SpeechSynthesisUtterance | null = null

  static getInstance(): SpeechSynthesisManager {
    if (!SpeechSynthesisManager.instance) {
      SpeechSynthesisManager.instance = new SpeechSynthesisManager()
    }
    return SpeechSynthesisManager.instance
  }

  isSupported(): boolean {
    return 'speechSynthesis' in window
  }

  getVoices(): SpeechSynthesisVoice[] {
    return speechSynthesis.getVoices()
  }

  getChineseVoices(): SpeechSynthesisVoice[] {
    const voices = this.getVoices()
    return voices.filter(
      voice =>
        voice.lang.startsWith('zh') ||
        voice.name.toLowerCase().includes('chinese') ||
        voice.name.includes('中文')
    )
  }

  getBestVoice(lang: string = 'zh-CN'): SpeechSynthesisVoice | null {
    const voices = this.getVoices()
    const localVoices = voices.filter(voice => voice.localService)
    const langVoices = localVoices.filter(voice => voice.lang === lang)
    if (langVoices.length > 0) return langVoices[0]

    const anyLangVoices = voices.filter(voice => voice.lang === lang)
    if (anyLangVoices.length > 0) return anyLangVoices[0]

    return voices.find(voice => voice.default) || voices[0] || null
  }

  /**
   * 统一朗读入口：默认 Kokoro 优先，失败回退系统语音。
   */
  async speak(text: string, options: VoiceOptions = {}): Promise<SpeechResult> {
    if (!text || text.trim() === '') {
      return { success: false, error: '朗读文本不能为空' }
    }

    // 1) Kokoro 路径（除非显式指定 system）
    const useKokoro = options.engine !== 'system'
    if (useKokoro) {
      try {
        await kokoroEngine.speak(
          text,
          {
            voice: options.voice,
            speed: options.rate,
            volume: options.volume,
          },
          msg => console.log('[Kokoro]', msg)
        )
        return { success: true, message: 'Kokoro 语音播放完成' }
      } catch (err) {
        console.warn('[Kokoro] 失败，回退系统语音:', err)
        // 继续走系统语音兜底
      }
    }

    // 2) 系统语音兜底
    if (!this.isSupported()) {
      return { success: false, error: '浏览器不支持语音合成功能' }
    }

    return new Promise(resolve => {
      try {
        this.stop()

        const utterance = new SpeechSynthesisUtterance(text)
        utterance.rate = options.rate || 1.0
        utterance.pitch = options.pitch || 1.0
        utterance.volume = options.volume || 1.0
        utterance.lang = options.lang || 'zh-CN'

        if (options.voice) {
          const voices = this.getVoices()
          const selectedVoice = voices.find(
            voice => voice.name === options.voice || voice.name.includes(options.voice!)
          )
          if (selectedVoice) utterance.voice = selectedVoice
        } else {
          const bestVoice = this.getBestVoice(options.lang)
          if (bestVoice) utterance.voice = bestVoice
        }

        utterance.onstart = () => console.log('语音播放开始')
        utterance.onend = () => {
          console.log('语音播放结束')
          this.currentUtterance = null
          resolve({ success: true, message: '语音播放完成' })
        }
        utterance.onerror = event => {
          console.error('语音播放错误:', event.error)
          this.currentUtterance = null
          resolve({ success: false, error: `语音播放失败: ${event.error}` })
        }
        utterance.onpause = () => console.log('语音播放暂停')
        utterance.onresume = () => console.log('语音播放恢复')

        this.currentUtterance = utterance
        speechSynthesis.speak(utterance)
      } catch (error) {
        console.error('语音播放异常:', error)
        resolve({ success: false, error: `语音播放异常: ${error}` })
      }
    })
  }

  stop(): void {
    kokoroEngine.stop()
    if (speechSynthesis.speaking) {
      speechSynthesis.cancel()
    }
    this.currentUtterance = null
  }

  pause(): void {
    if (speechSynthesis.speaking && !speechSynthesis.paused) {
      speechSynthesis.pause()
    }
  }

  resume(): void {
    if (speechSynthesis.paused) {
      speechSynthesis.resume()
    }
  }

  isSpeaking(): boolean {
    return speechSynthesis.speaking
  }

  isPaused(): boolean {
    return speechSynthesis.paused
  }

  getSpeechInfo(): {
    supported: boolean
    voicesCount: number
    chineseVoicesCount: number
    currentVoice: string | null
    isSpeaking: boolean
    isPaused: boolean
    kokoroReady: boolean
  } {
    const voices = this.getVoices()
    const chineseVoices = this.getChineseVoices()

    return {
      supported: this.isSupported(),
      voicesCount: voices.length,
      chineseVoicesCount: chineseVoices.length,
      currentVoice: this.currentUtterance?.voice?.name || null,
      isSpeaking: this.isSpeaking(),
      isPaused: this.isPaused(),
      kokoroReady: kokoroEngine.isReady(),
    }
  }
}

// 导出单例实例
export const speechManager = SpeechSynthesisManager.getInstance()

// 导出便捷函数
export const speak = (text: string, options?: VoiceOptions) => speechManager.speak(text, options)

export const stopSpeech = () => speechManager.stop()

export const pauseSpeech = () => speechManager.pause()

export const resumeSpeech = () => speechManager.resume()

export const getVoices = () => speechManager.getVoices()

export const getChineseVoices = () => speechManager.getChineseVoices()
