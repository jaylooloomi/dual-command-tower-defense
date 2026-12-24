import { clientId } from './src/client-id.ts'

// A new session starts when the room changes (lobby, replay, retry make a new room id) or the tick goes backwards.
export function sameMatch(last: { roomId: string; tick: number } | undefined, s: { roomId: string; tick: number }) {
  return !!last && last.roomId === s.roomId && s.tick >= last.tick
}

/**
 * Opt-in local playtest log, enabled only with `?playtest` (or `?playtest=phone` to show the status line).
 * Keeps per-match timing and counts in memory; nothing is sent anywhere, and a download happens only on export.
 * Chat text is never recorded: only random per-run IDs, tick and wave numbers, frame times, and input counts.
 */
export function recorder() {
  const phone = new URLSearchParams(location.search).get('playtest') === 'phone'
  const bar = document.getElementById('playtest')!
  const status = document.getElementById('playtest-status')!
  const save = document.getElementById('playtest-export') as HTMLButtonElement
  bar.hidden = false
  status.hidden = !phone
  save.disabled = true

  const sessions: any[] = []
  let readySeen = false
  let transferred = false
  let current: any
  let previous = 0

  // Frame times come from requestAnimationFrame while a match runs in a visible tab.
  function frame(now: number) {
    if (transferred) return
    if (current && !current.ended && !document.hidden) {
      if (previous) current.frames.push(now - previous)
      previous = now
    } else previous = 0
    requestAnimationFrame(frame)
  }
  document.addEventListener('visibilitychange', () => {
    previous = 0
  })
  requestAnimationFrame(frame)

  // Trusted pointer and key presses during a live match count as inputs (the export button does not).
  function action(e: Event) {
    if (!transferred && current && !current.ended && e.target !== save && e.isTrusted && !(e instanceof KeyboardEvent && e.repeat))
      current.inputs++
  }
  document.addEventListener('pointerdown', action)
  document.addEventListener('keydown', action)

  save.onclick = () => {
    const summary = sessions.map(({ frames, ...info }) => {
      const sorted = frames.slice().sort((a: number, b: number) => a - b)
      return { ...info, frames: sorted.length, p95: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null }
    })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(summary, null, 2)], { type: 'application/json' }))
    a.download = 'station-playtest-' + current.sampleId.slice(0, 6) + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }

  return (s: any, speed: number) => {
    if (!s) {
      transferred = true
      if (phone) status.textContent = '分頁已移交，量測已停止。可匯出移交前的紀錄。'
      return
    }
    if (s.phase === 'ready') {
      readySeen = true
      return
    }
    if (!sameMatch(current, s)) {
      const newMatch = readySeen || !!current
      previous = 0
      save.disabled = false
      current = {
        sampleId: clientId(),
        speed,
        roomId: s.roomId,
        firstTick: s.tick,
        automated: navigator.webdriver,
        fromStart: newMatch,
        width: innerWidth,
        height: innerHeight,
        ridge: s.ridge,
        inputs: 0,
        frames: [],
        built: false,
        rerouted: false,
      }
      sessions.push(current)
    }
    current.built ||= s.towers.length > 0
    current.rerouted = s.playerReroutes > 0
    current.playerReroutes = s.playerReroutes
    current.wave = s.wave
    current.tick = s.tick
    current.ended = s.phase !== 'playing'
    current.phase = s.phase
    if (phone) {
      const text =
        '第 ' + sessions.length + ' 局　' + speed + ' 倍速　操作 ' + current.inputs + ' / 100　' + (current.ended ? '已結算，請匯出' : '量測中')
      if (status.textContent !== text) status.textContent = text
    }
  }
}
