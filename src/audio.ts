import type { TowerType } from './scene/towers'
import { changes, type Snapshot } from './sound.ts'

/**
 * Procedural AAA Web Audio Tactical Sound Engine
 * Synthesizes crisp sci-fi railguns, cryo beams, plasma mortars, explosions,
 * hydraulic build servos, EMP pulses, alarms, and subtle arctic wind — zero external assets.
 */

export const VOLUME_KEY = 'dualCommand.sfxVolume'
export const LAST_VOLUME_KEY = 'dualCommand.sfxLastVolume'
const DEFAULT_VOLUME = 100
/** Master gain at 100% volume: the loudness the game has always had. */
const MASTER_PEAK = 0.32
const SHOT_GAP_MS = 45
const KILL_GAP_MS = 70
const PREVIEW_GAP_MS = 350

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface AudioEnv {
  createContext(): AudioContext | null
  storage: StorageLike | null
  isHidden(): boolean
  now(): number
}

/** Accepts only a whole number from 0 to 100 (as a string); anything else gives the fallback. */
export function parseVolume(raw: string | null | undefined, fallback: number): number {
  if (typeof raw !== 'string') return fallback
  const text = raw.trim()
  if (!/^\d{1,3}$/.test(text)) return fallback
  const value = Number(text)
  return value >= 0 && value <= 100 ? value : fallback
}

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function browserEnv(): AudioEnv {
  return {
    createContext: () => {
      if (typeof window === 'undefined') return null
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      return AudioCtx ? new AudioCtx() : null
    },
    storage: browserStorage(),
    isHidden: () => typeof document !== 'undefined' && document.hidden,
    now: () => performance.now(),
  }
}

export class TacticalAudioEngine {
  private env: AudioEnv
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private windGain: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private volumeLevel = DEFAULT_VOLUME
  private lastVolume = DEFAULT_VOLUME
  private lastShot: Partial<Record<TowerType, number>> = {}
  private lastKillSound = -Infinity
  private lastPreview: number | undefined
  private previous: Snapshot | undefined

  constructor(env: AudioEnv = browserEnv()) {
    this.env = env
    this.volumeLevel = parseVolume(this.read(VOLUME_KEY), DEFAULT_VOLUME)
    if (this.volumeLevel > 0) {
      // A volume left after a drag that was never released is still the one "sound on" should restore
      this.commitVolume()
    } else {
      const last = parseVolume(this.read(LAST_VOLUME_KEY), DEFAULT_VOLUME)
      this.lastVolume = last > 0 ? last : DEFAULT_VOLUME
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => this.visibilityChanged())
    }
  }

  /** Volume from 0 to 100. */
  volume(): number {
    return this.volumeLevel
  }

  isEnabled(): boolean {
    return this.volumeLevel > 0
  }

  /** Current master gain, or null before the audio context exists. */
  outputLevel(): number | null {
    return this.masterGain ? this.masterGain.gain.value : null
  }

  /** Live update while the slider moves. Does not change the remembered volume. */
  setVolume(value: number): void {
    const finite = Number.isFinite(value) ? value : DEFAULT_VOLUME
    this.volumeLevel = Math.round(Math.max(0, Math.min(100, finite)))
    this.write(VOLUME_KEY, String(this.volumeLevel))
    this.applyLevel()
  }

  /** Called when the slider is released. A non-zero volume becomes the one that "sound on" restores. */
  commitVolume(): void {
    if (this.volumeLevel === 0) return
    this.lastVolume = this.volumeLevel
    this.write(LAST_VOLUME_KEY, String(this.lastVolume))
  }

  /** Mutes to 0 (remembering the volume first), or restores the remembered volume. Returns whether sound is now on. */
  toggle(): boolean {
    if (this.volumeLevel > 0) {
      this.commitVolume()
      this.setVolume(0)
    } else {
      this.setVolume(this.lastVolume)
    }
    return this.isEnabled()
  }

  unlock(): void {
    if (!this.ctx) {
      const ctx = this.env.createContext()
      if (!ctx) return
      this.ctx = ctx
      this.masterGain = ctx.createGain()
      this.masterGain.gain.value = this.level()
      this.masterGain.connect(ctx.destination)

      // Pre-generate 2 seconds of white noise for wind, blasts, and rail transients
      const len = ctx.sampleRate * 2
      this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate)
      const data = this.noiseBuffer.getChannelData(0)
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1

      // Subtle arctic wind ambience bed
      const wind = ctx.createBufferSource()
      wind.buffer = this.noiseBuffer
      wind.loop = true
      const windFilter = ctx.createBiquadFilter()
      windFilter.type = 'bandpass'
      windFilter.frequency.value = 320
      windFilter.Q.value = 2.6
      this.windGain = ctx.createGain()
      this.windGain.gain.value = 0.035
      wind.connect(windFilter)
      windFilter.connect(this.windGain)
      this.windGain.connect(this.masterGain)
      wind.start()
    }
    if (this.ctx.state === 'suspended' && !this.env.isHidden()) {
      void this.ctx.resume().catch(() => {})
    }
  }

  /** Feeds the newest server snapshot. Redrawing the same snapshot plays nothing new. */
  onSnapshot(state: Snapshot): void {
    if (this.ready()) {
      for (const { cue, pan } of changes(this.previous, state)) {
        if (cue === 'core') this.playAlarm(pan)
        else if (cue === 'pulse') this.playEmpPulse()
        else this.playShot(cue, pan)
      }
    }
    this.previous = state
  }

  /** Short test shot for the volume slider, at most once per 350 ms. */
  preview(): void {
    if (!this.ready()) return
    const now = this.env.now()
    if (this.lastPreview !== undefined && now - this.lastPreview < PREVIEW_GAP_MS) return
    this.lastPreview = now
    this.playShot('gun', 0)
  }

  private read(key: string): string | null {
    try {
      return this.env.storage?.getItem(key) ?? null
    } catch {
      return null
    }
  }

  private write(key: string, value: string): void {
    try {
      this.env.storage?.setItem(key, value)
    } catch {
      // Storage may be blocked; the setting then lasts for this page only.
    }
  }

  private level(): number {
    return (MASTER_PEAK * this.volumeLevel) / 100
  }

  private applyLevel(): void {
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.05)
    }
  }

  /** Page went to the background (suspend) or came back (resume, only when sound is on). */
  visibilityChanged(): void {
    if (!this.ctx) return
    const pending = this.env.isHidden()
      ? this.ctx.suspend()
      : this.volumeLevel > 0
        ? this.ctx.resume()
        : undefined
    pending?.catch(() => {})
  }

  private ready(): AudioContext | null {
    if (this.volumeLevel === 0 || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return null
    if (this.env.isHidden()) return null
    return this.ctx
  }

  /**
   * A stereo panner feeding the master bus, so a sound can sit left or right.
   * The √2 gain makes a centred sound as loud as before, and a panned one no quieter.
   */
  private panner(ctx: AudioContext, pan: number): AudioNode {
    const node = ctx.createStereoPanner()
    node.pan.value = Math.max(-1, Math.min(1, pan))
    const boost = ctx.createGain()
    boost.gain.value = Math.SQRT2
    node.connect(boost)
    boost.connect(this.masterGain!)
    return node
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

  playShot(type: TowerType, pan = 0): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain) return
    // Each tower type has its own gap, so different towers firing together are all heard.
    const now = this.env.now()
    const last = this.lastShot[type]
    if (last !== undefined && now - last < SHOT_GAP_MS) return
    this.lastShot[type] = now

    const out = this.panner(ctx, pan)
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
      g.connect(out)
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
      g.connect(out)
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
      g.connect(out)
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
        ng.connect(out)
        src.start(t + 0.14)
        src.stop(t + 0.48)
      }
    }
  }

  playKill(isHeavy: boolean): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain || !this.noiseBuffer) return
    const now = this.env.now()
    if (!isHeavy && now - this.lastKillSound < KILL_GAP_MS) return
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

  playAlarm(pan = 0): void {
    const ctx = this.ready()
    if (!ctx || !this.masterGain) return
    const out = this.panner(ctx, pan)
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
      g.connect(out)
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
