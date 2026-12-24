// Slider gestures for the sound volume. The audio engine keeps the rules (what "sound on" restores); this decides
// when a drag or a key press starts, ends or is cancelled.
export interface VolumeEngine {
  volume(): number
  setVolume(value: number): void
  commitVolume(): void
}

export class VolumeGesture {
  private pointer: number | undefined
  private start = 0
  private keyboard = false

  private readonly engine: VolumeEngine

  constructor(engine: VolumeEngine) {
    this.engine = engine
  }

  /** A finger or mouse presses the slider. While one pointer drags, other pointers are ignored. */
  pointerDown(id: number): void {
    if (this.pointer !== undefined) return
    this.pointer = id
    this.keyboard = false
    this.start = this.engine.volume()
    this.engine.commitVolume()
  }

  /** The drag ends normally; the change event remembers the released value (see changed). */
  pointerUp(id: number): void {
    if (id === this.pointer) this.pointer = undefined
  }

  /** The drag was taken by the system: go back to the volume it started from. */
  pointerCancel(id: number): void {
    if (id !== this.pointer) return
    this.pointer = undefined
    this.engine.setVolume(this.start)
  }

  /** An arrow, Home, End or Page key moves the slider. The volume from before the first key is remembered. */
  keyDown(): void {
    if (this.keyboard || this.pointer !== undefined) return
    this.keyboard = true
    this.engine.commitVolume()
  }

  /** Focus left the slider; the next key press starts a new keyboard adjustment. */
  blur(): void {
    this.keyboard = false
  }

  /** Change event: after a drag the released volume is remembered; keyboard steps are not. */
  changed(): void {
    if (!this.keyboard) this.engine.commitVolume()
  }
}
