import type { TowerType } from './scene/towers'

/**
 * Procedural AAA Web Audio Tactical Sound Engine
 * Synthesizes crisp sci-fi railguns, cryo beams, plasma mortars, explosions,
 * hydraulic build servos, EMP pulses, alarms, and subtle arctic wind — zero external assets.
 */
class TacticalAudioEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private windGain: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private enabled = true
  private lastShotSound = 0
  private lastKillSound = 0

  isEnabled(): boolean {
    return this.enabled
  }

  toggle(): boolean {
    this.enabled = !this.enabled
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.32 : 0.0, this.ctx.currentTime, 0.05)
    }
    return this.enabled
  }

  unlock(): void {
    if (typeof window === 'undefined') return
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    if (!this.ctx) {
      this.ctx = new AudioCtx()
      this.masterGain = this.ctx.createGain()
      this.masterGain.gain.value = this.enabled ? 0.32 : 0
      this.masterGain.connect(this.ctx.destination)

      // Pre-generate 2 seconds of white noise for wind, blasts, and rail transients
      const len = this.ctx.sampleRate * 2
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
      const data = this.noiseBuffer.getChannelData(0)
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1

      // Subtle arctic wind ambience bed
      const wind = this.ctx.createBufferSource()
      wind.buffer = this.noiseBuffer
      wind.loop = true
      const windFilter = this.ctx.createBiquadFilter()
      windFilter.type = 'bandpass'
      windFilter.frequency.value = 320
      windFilter.Q.value = 2.6
      this.windGain = this.ctx.createGain()
      this.windGain.gain.value = 0.035
      wind.connect(windFilter)
      windFilter.connect(this.windGain)
      this.windGain.connect(this.masterGain)
      wind.start()
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume()
    }
  }

  private ready(): AudioContext | null {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return null
    return this.ctx
  }

  playUiTick(): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain) return
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(980, t)
    osc.frequency.exponentialRampToValueAtTime(1420, t + 0.045)
    g.gain.setValueAtTime(0.08, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.055)
    osc.connect(g)
    g.connect(this.masterGain)
    osc.start(t)
    osc.stop(t + 0.06)
  }

  playBuild(upgraded: boolean): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain) return
    const t = ctx.currentTime
    const notes = upgraded ? [440, 554.37, 659.25, 880] : [261.63, 392.0, 523.25]
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = upgraded ? 'sine' : 'triangle'
      const st = t + i * 0.055
      osc.frequency.setValueAtTime(freq, st)
      g.gain.setValueAtTime(0.14, st)
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.24)
      osc.connect(g)
      g.connect(this.masterGain!)
      osc.start(st)
      osc.stop(st + 0.25)
    })
  }

  playShot(type: TowerType): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain) return
    const now = performance.now()
    if (now - this.lastShotSound < 45) return
    this.lastShotSound = now

    const t = ctx.currentTime
    if (type === 'gun') {
      // Crisp sci-fi twin railgun snap
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(760, t)
      osc.frequency.exponentialRampToValueAtTime(110, t + 0.085)
      g.gain.setValueAtTime(0.11, t)
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09)
      osc.connect(g)
      g.connect(this.masterGain)
      osc.start(t)
      osc.stop(t + 0.095)
    } else if (type === 'slow') {
      // Crystalline icy cryo shimmer
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(1320, t)
      osc.frequency.exponentialRampToValueAtTime(880, t + 0.16)
      g.gain.setValueAtTime(0.09, t)
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.18)
      osc.connect(g)
      g.connect(this.masterGain)
      osc.start(t)
      osc.stop(t + 0.19)
    } else {
      // Heavy plasma mortar thump + resonant blast
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(165, t)
      osc.frequency.exponentialRampToValueAtTime(38, t + 0.28)
      g.gain.setValueAtTime(0.24, t)
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.3)
      osc.connect(g)
      g.connect(this.masterGain)
      osc.start(t)
      osc.stop(t + 0.32)

      if (this.noiseBuffer) {
        const src = ctx.createBufferSource()
        src.buffer = this.noiseBuffer
        const f = ctx.createBiquadFilter()
        f.type = 'lowpass'
        f.frequency.setValueAtTime(680, t + 0.14)
        f.frequency.exponentialRampToValueAtTime(120, t + 0.45)
        const ng = ctx.createGain()
        ng.gain.setValueAtTime(0.001, t)
        ng.gain.setValueAtTime(0.18, t + 0.16)
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.46)
        src.connect(f)
        f.connect(ng)
        ng.connect(this.masterGain)
        src.start(t + 0.14)
        src.stop(t + 0.48)
      }
    }
  }

  playKill(isHeavy: boolean): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain || !this.noiseBuffer) return
    const now = performance.now()
    if (!isHeavy && now - this.lastKillSound < 70) return
    this.lastKillSound = now

    const t = ctx.currentTime
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(isHeavy ? 950 : 620, t)
    filter.frequency.exponentialRampToValueAtTime(90, t + (isHeavy ? 0.38 : 0.22))
    const g = ctx.createGain()
    g.gain.setValueAtTime(isHeavy ? 0.22 : 0.12, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + (isHeavy ? 0.4 : 0.24))
    src.connect(filter)
    filter.connect(g)
    g.connect(this.masterGain)
    src.start(t)
    src.stop(t + (isHeavy ? 0.42 : 0.26))
  }

  playEmpPulse(): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain) return
    const t = ctx.currentTime
    const sub = ctx.createOscillator()
    const sg = ctx.createGain()
    sub.type = 'sine'
    sub.frequency.setValueAtTime(220, t)
    sub.frequency.exponentialRampToValueAtTime(32, t + 0.65)
    sg.gain.setValueAtTime(0.35, t)
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.7)
    sub.connect(sg)
    sg.connect(this.masterGain)
    sub.start(t)
    sub.stop(t + 0.72)

    const shimmer = ctx.createOscillator()
    const shg = ctx.createGain()
    shimmer.type = 'sawtooth'
    shimmer.frequency.setValueAtTime(1480, t)
    shimmer.frequency.exponentialRampToValueAtTime(280, t + 0.5)
    shg.gain.setValueAtTime(0.12, t)
    shg.gain.exponentialRampToValueAtTime(0.001, t + 0.55)
    shimmer.connect(shg)
    shg.connect(this.masterGain)
    shimmer.start(t)
    shimmer.stop(t + 0.58)
  }

  playPowerRoute(): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain) return
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(180, t)
    osc.frequency.exponentialRampToValueAtTime(640, t + 0.34)
    g.gain.setValueAtTime(0.18, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.38)
    osc.connect(g)
    g.connect(this.masterGain)
    osc.start(t)
    osc.stop(t + 0.4)
  }

  playAlarm(): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain) return
    const t = ctx.currentTime
    for (let i = 0; i < 2; i++) {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sawtooth'
      const st = t + i * 0.18
      osc.frequency.setValueAtTime(520, st)
      osc.frequency.setValueAtTime(390, st + 0.08)
      g.gain.setValueAtTime(0.14, st)
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.16)
      osc.connect(g)
      g.connect(this.masterGain)
      osc.start(st)
      osc.stop(st + 0.17)
    }
  }

  playEndFanfare(won: boolean): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain) return
    const t = ctx.currentTime
    const notes = won ? [392, 493.88, 587.33, 783.99] : [293.66, 261.63, 220, 174.61]
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = won ? 'triangle' : 'sawtooth'
      const st = t + i * 0.14
      osc.frequency.setValueAtTime(f, st)
      g.gain.setValueAtTime(0.16, st)
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.55)
      osc.connect(g)
      g.connect(this.masterGain!)
      osc.start(st)
      osc.stop(st + 0.58)
    })
  }
}

export const audio = new TacticalAudioEngine()
