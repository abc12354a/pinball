/**
 * 纯 Web Audio API 机械街机合成音效与触感管理器：
 * 零外部音频资源，毫秒级低延迟响应；模拟铜钉清脆撞击、弹簧棘轮、电磁弹射与钢珠落盘声。
 */

const PENTATONIC_FREQS = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66]

class SoundManager {
  private ctx: AudioContext | null = null
  private enabled = true
  private hapticsEnabled = true

  private ensureCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null
    if (!this.ctx) {
      try {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        if (AudioCtx) {
          this.ctx = new AudioCtx()
        }
      } catch {
        this.ctx = null
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {})
    }
    return this.ctx
  }

  setSoundEnabled(val: boolean): void {
    this.enabled = val
  }

  setHapticsEnabled(val: boolean): void {
    this.hapticsEnabled = val
  }

  isSoundEnabled(): boolean {
    return this.enabled
  }

  isHapticsEnabled(): boolean {
    return this.hapticsEnabled
  }

  vibrate(type: 'light' | 'medium' | 'heavy' = 'light'): void {
    if (!this.hapticsEnabled) return
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        const ms = type === 'heavy' ? 28 : type === 'medium' ? 14 : 7
        navigator.vibrate(ms)
      }
    } catch {
      // ignore unsupported browsers
    }
  }

  /** 投珠入槽：金属钢珠叮当双音 */
  playCoin(): void {
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(1046.5, now)
      osc.frequency.setValueAtTime(1396.91, now + 0.065)
      gain.gain.setValueAtTime(0.14, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.23)
    } catch {}
  }

  /** 撞击黄铜钉：清脆五声音阶金属微响（带泛音） */
  playBounce(depthFactor = 0.5): void {
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const idx = Math.min(
        PENTATONIC_FREQS.length - 1,
        Math.max(0, Math.floor(depthFactor * PENTATONIC_FREQS.length))
      )
      const baseFreq = PENTATONIC_FREQS[idx] * (0.97 + Math.random() * 0.06)

      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(baseFreq, now)
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.82, now + 0.05)
      gain.gain.setValueAtTime(0.11, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.06)
    } catch {}
  }

  /** 撞击黄金蘑菇钉：强弹力共鸣钟声 */
  playBumper(): void {
    this.vibrate('medium')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc1 = ctx.createOscillator()
      const osc2 = ctx.createOscillator()
      const gain = ctx.createGain()
      osc1.type = 'sine'
      osc2.type = 'triangle'
      osc1.frequency.setValueAtTime(523.25, now)
      osc1.frequency.exponentialRampToValueAtTime(1567.98, now + 0.11)
      osc2.frequency.setValueAtTime(1046.5, now)
      osc2.frequency.exponentialRampToValueAtTime(2093, now + 0.11)
      gain.gain.setValueAtTime(0.22, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28)
      osc1.connect(gain)
      osc2.connect(gain)
      gain.connect(ctx.destination)
      osc1.start(now)
      osc2.start(now)
      osc1.stop(now + 0.29)
      osc2.stop(now + 0.29)
    } catch {}
  }

  /** 机械拉杆棘轮咔嗒音 */
  playRatchetClick(powerRatio = 0.5): void {
    this.vibrate('light')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'square'
      osc.frequency.setValueAtTime(340 + powerRatio * 560, now)
      gain.gain.setValueAtTime(0.055, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.022)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.025)
    } catch {}
  }

  /** 弹簧拉杆释放：重低音击发 + 钢簧回弹 */
  playPlungerRelease(): void {
    this.vibrate('heavy')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc1 = ctx.createOscillator()
      const gain1 = ctx.createGain()
      osc1.type = 'triangle'
      osc1.frequency.setValueAtTime(170, now)
      osc1.frequency.exponentialRampToValueAtTime(42, now + 0.16)
      gain1.gain.setValueAtTime(0.32, now)
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
      osc1.connect(gain1)
      gain1.connect(ctx.destination)
      osc1.start(now)
      osc1.stop(now + 0.19)

      const osc2 = ctx.createOscillator()
      const gain2 = ctx.createGain()
      osc2.type = 'sawtooth'
      osc2.frequency.setValueAtTime(720, now)
      osc2.frequency.exponentialRampToValueAtTime(240, now + 0.1)
      gain2.gain.setValueAtTime(0.1, now)
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.11)
      osc2.connect(gain2)
      gain2.connect(ctx.destination)
      osc2.start(now)
      osc2.stop(now + 0.12)
    } catch {}
  }

  playLaunch(): void {
    this.playPlungerRelease()
  }

  /** 投珠轨道上行滑动音 */
  playFeederRoll(): void {
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(520, now)
      osc.frequency.linearRampToValueAtTime(1120, now + 0.08)
      gain.gain.setValueAtTime(0.08, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.11)
    } catch {}
  }

  /** 中奖钢珠哗啦落盘声 */
  playPayoutStream(count = 5): void {
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const actualCount = Math.min(count, 10)
      for (let i = 0; i < actualCount; i++) {
        const now = ctx.currentTime + i * 0.048
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(1480 + Math.random() * 420, now)
        gain.gain.setValueAtTime(0.08, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.05)
      }
    } catch {}
  }

  /** 翻牌清脆风切声 */
  playCardFlip(): void {
    this.vibrate('light')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(360, now)
      osc.frequency.exponentialRampToValueAtTime(1420, now + 0.12)
      gain.gain.setValueAtTime(0.15, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.17)
    } catch {}
  }

  /** SSR/SR 稀有卡华丽琶音 */
  playSSRShine(): void {
    this.vibrate('heavy')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const arpeggio = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98]
      arpeggio.forEach((f, i) => {
        const now = ctx.currentTime + i * 0.075
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(f, now)
        gain.gain.setValueAtTime(0.2, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.38)
      })
    } catch {}
  }

  /** 倍数滚轮机械拨片声 */
  playRollTick(freqRatio = 1): void {
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(980 * freqRatio, now)
      gain.gain.setValueAtTime(0.065, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.028)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.03)
    } catch {}
  }

  /** 中奖胜利大调和弦 */
  playWin(): void {
    this.vibrate('heavy')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const freqs = [523.25, 659.25, 783.99, 1046.5]
      freqs.forEach((f, idx) => {
        const now = ctx.currentTime + idx * 0.08
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(f, now)
        gain.gain.setValueAtTime(0.18, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.3)
      })
    } catch {}
  }

  /** FEVER 狂热触发号角 */
  playFever(): void {
    this.vibrate('heavy')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(587.33, now)
      osc.frequency.linearRampToValueAtTime(880, now + 0.14)
      osc.frequency.linearRampToValueAtTime(1174.66, now + 0.32)
      gain.gain.setValueAtTime(0.2, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.52)
    } catch {}
  }

  /** 听牌慢动作：低沉心跳鼓点 */
  playReachBeat(): void {
    this.vibrate('light')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(92, now)
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.16)
      gain.gain.setValueAtTime(0.24, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.19)
    } catch {}
  }

  /** 赏金电弧钉：清脆电流脉冲音 */
  playElectricZap(): void {
    this.vibrate('medium')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(1320, now)
      osc.frequency.exponentialRampToValueAtTime(480, now + 0.09)
      gain.gain.setValueAtTime(0.14, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.12)
    } catch {}
  }

  /** NO.07 累计大奖池爆池警报 + 凯旋和弦 */
  playJackpotSiren(): void {
    this.vibrate('heavy')
    if (!this.enabled) return
    const ctx = this.ensureCtx()
    if (!ctx) return
    try {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98]
      notes.forEach((f, idx) => {
        const now = ctx.currentTime + idx * 0.07
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sawtooth'
        osc.frequency.setValueAtTime(f, now)
        gain.gain.setValueAtTime(0.14, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.38)
      })
    } catch {}
  }
}

export const soundManager = new SoundManager()
