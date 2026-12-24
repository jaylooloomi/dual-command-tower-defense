import { startGate } from './src/start-gate'
import { clientId } from './src/client-id'
import { mount, type CameraPreset, type StationController } from './map'
import { VolumeGesture } from './src/volume-gesture'
import { stationCopy, stationMaps, type StationId } from './src/scene/maps'
import type { TowerType } from './src/scene/towers'
import { audio } from './src/audio'
import { planProgressPercent } from './src/plan-progress'
import { recorder } from './playtest'

const $ = (id: string) => document.getElementById(id) as any
const set = (id: string, t: any) => {
  const el = $(id)
  if (el && el.textContent !== String(t)) el.textContent = t
}

let s: any
let ws: WebSocket
let selected: number | null = null
let type: TowerType = 'gun'
let skip = false
let voice = false
let bloom = true
// Reduced motion: camera drift and shake, snow and ambient animation off. Starts from localStorage.motion or the OS setting.
let motionLow = false
// Glow state from before reduced motion switched it off, restored when motion comes back.
let bloomBeforeCalm = true
// Shift+digit range preview: a pad to show the tower's range for, without building. Null when off.
let preview: number | null = null
let playSpeed = 1
let previous = ''
let key = ''
let lastWaveBanner = 0
let lastDangerTick = -999
let bannerTimer: number | undefined
let waveStartTotal = 16
let handedOver = false
// Which map is on screen. Before the start the player picks it (remembered per tab); after that the server's flag decides.
let mapId: StationId = sessionStorage.getItem('station-map') === 'ridge' ? 'ridge' : 'ice'
let station: StationController
let cameraPreset: CameraPreset = 'tactical'

const WEAPON_SPECS: Record<
  TowerType,
  { name: string; cost: number; dmg: number; range: number; rate: string; role: string; key: string; accent: string; svg: string }
> = {
  gun: {
    name: '單體塔',
    cost: 60,
    dmg: 11,
    range: 180,
    rate: '2.0/s',
    role: '雙軌穿甲',
    key: 'Q',
    accent: '#4ef2d8',
    svg: '<svg width="34" height="30" viewBox="0 0 48 42" fill="none"><path d="M6 36L11 26H35L40 36Z" fill="#4f6c7e" stroke="#9ad2de" stroke-width="1.8"/><rect x="13" y="14" width="18" height="12" rx="2" fill="#223b4b" stroke="#9ad2de" stroke-width="1.6"/><path d="M24 14L44 7L45 11L27 18Z M24 20L44 13L45 17L27 24Z" fill="#4ef2d8"/></svg>',
  },
  slow: {
    name: '減速塔',
    cost: 70,
    dmg: 6,
    range: 165,
    rate: '1.3/s',
    role: '極寒緩速',
    key: 'W',
    accent: '#7fd4ff',
    svg: '<svg width="34" height="30" viewBox="0 0 48 42" fill="none"><path d="M6 36L11 26H35L40 36Z" fill="#4f6c7e" stroke="#9ad2de" stroke-width="1.8"/><polygon points="24,4 32,16 24,26 16,16" fill="#7fd4ff" stroke="#e4f9ff" stroke-width="1.6"/><path d="M12 16H17M31 16H36M24 2V6" stroke="#7fd4ff" stroke-width="2.4" stroke-linecap="round"/></svg>',
  },
  blast: {
    name: '範圍塔',
    cost: 90,
    dmg: 16,
    range: 145,
    rate: '0.7/s',
    role: '電漿轟炸',
    key: 'E',
    accent: '#ff7b3a',
    svg: '<svg width="34" height="30" viewBox="0 0 48 42" fill="none"><path d="M5 36L10 26H36L41 36Z" fill="#4f6c7e" stroke="#9ad2de" stroke-width="1.8"/><rect x="11" y="15" width="19" height="11" rx="2" fill="#223b4b" stroke="#9ad2de" stroke-width="1.6"/><path d="M21 15L34 4L42 12L29 23Z" fill="#ff7b3a" stroke="#ffd2a6" stroke-width="1.4"/></svg>',
  },
}

const laneName = (l: string) => (l === 'upper' ? '上路' : '下路')

function showBanner(tag: string, text: string, variant: 'cyan' | 'amber' | 'danger' = 'cyan', ms = 3200) {
  const el = $('banner')
  if (!el) return
  el.className = 'tactical-banner' + (variant === 'danger' ? ' danger' : variant === 'amber' ? ' amber' : '')
  set('banner-tag', tag)
  set('banner-text', text)
  el.hidden = false
  clearTimeout(bannerTimer)
  bannerTimer = window.setTimeout(() => {
    el.hidden = true
  }, ms)
}

function send(cmdType: string, data = {}) {
  if (handedOver || !s || ws.readyState !== 1) return
  audio.unlock()
  ws.send(
    JSON.stringify({
      type: cmdType,
      ...data,
      commandId: clientId(),
      roomId: s.roomId,
      basedOnSeq: s.seq,
      expiresAtTick: s.tick + 60,
    })
  )
}

function pad(id: number) {
  preview = null
  if (s?.phase !== 'playing') return
  if (s.towers.some((t: any) => t.slot === id)) {
    selected = selected === id ? null : id
  } else {
    selected = null
    send('build', { slot: id, tower: type })
  }
  draw()
}

// A server update must not rebuild the dock while a dock button is held, or the click is lost. Player actions always redraw.
let dockPressed = false
$('weapons').addEventListener('pointerdown', () => { dockPressed = true })
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { dockPressed = false })

// Texts that name the station (header, briefing, page title). The ice values are the original HTML.
function applyCopy(id: StationId) {
  const c = stationCopy[id]
  document.title = c.title
  document.querySelector<HTMLMetaElement>('meta[name="description"]')!.content = c.description
  set('station-name', c.name)
  set('station-tag', c.code + ' · 3D TACTICAL')
  set('brand-sub', 'DUAL COMMAND // ' + c.english)
  set('briefing-kicker', c.kicker)
  set('briefing-title', c.briefingTitle)
  $('briefing-lead').innerHTML = c.briefingLead
  set('banner-text', c.banner)
}

function syncMapPicker() {
  document.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((btn) => {
    const id = btn.dataset.map as StationId
    const on = id === mapId
    btn.classList.toggle('active', on)
    btn.setAttribute('aria-pressed', String(on))
    btn.querySelector('.map-name')!.textContent = stationCopy[id].label
    btn.querySelector('.map-code')!.textContent = ' · ' + stationCopy[id].code
  })
}

// Tear the old scene down completely before the new one is built, so the WebGL context and textures are released.
function mountStation(id: StationId) {
  station?.dispose()
  set('briefing-start', '▶ 啟動防衛協定')
  set('start', '▶　開始防守')
  preview = null
  mapId = id
  station = mount($('map'), stationMaps[id], pad, undefined, stationCopy[id].canvasLabel)
  if (cameraPreset !== 'tactical') station.setCameraPreset(cameraPreset)
  if (!bloom) station.setBloom(false)
  station.setMotion(motionLow)
  applyCopy(id)
  syncMapPicker()
  // The comms log shows the previous map's intro until the next redraw; force one.
  previous = ''
}

mountStation(mapId)

// Keyboard tactical shortcuts: 1-8 pads, Q/W/E weapon select, U upgrade, P power, F pulse, C cycle cam, R reset cam, M mute
const camOrder: CameraPreset[] = ['tactical', 'top', 'cinematic']
let camIdx = 0

function applyCamPreset(preset: CameraPreset) {
  camIdx = camOrder.indexOf(preset)
  cameraPreset = preset
  station.setCameraPreset(preset)
  document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cam === preset)
  })
}

// Shift+digit shows the range of the picked tower type on that pad (or the tower already there). Nothing is built or paid.
// Only during a match: before the start or after it ends there is nothing to build, so the key does nothing.
function previewPad(id: number) {
  if (s?.phase !== 'playing') return
  selected = null
  preview = id
  draw()
}

const rangeHint = (slot: number) => {
  const tower = s?.towers?.find((v: any) => v.slot === slot)
  const spec = WEAPON_SPECS[tower ? (tower.type as TowerType) : type]
  const head = `塔位 ${slot + 1}　${spec.name}${tower ? ' Lv.' + tower.level : ''}　射程 ${spec.range}`
  return tower ? `${head}　Esc 取消` : `${head}　按 ${slot + 1} 建造，Esc 取消`
}

window.addEventListener('keydown', (e) => {
  // Focused form fields (including the volume slider) keep their keys, except M on the slider
  const onVolumeSlider = e.target === $('volume') && e.key.toLowerCase() === 'm'
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
  if ((typing && !onVolumeSlider) || e.repeat) return
  // Ctrl, Alt, Win and IME composition keep their own meaning, so no game shortcut fires
  if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
  // Top-row digits are read by physical key (e.code), so Shift+1 still reads as 1. Numpad digits need e.key to be
  // 1–8 too: with NumLock off, or with Shift held, the browser reports navigation keys and nothing should happen.
  const top = /^Digit([1-8])$/.exec(e.code)
  const numpad = /^Numpad[1-8]$/.test(e.code) && /^[1-8]$/.test(e.key)
  if (top || numpad) {
    const slot = top ? +top[1] - 1 : +e.key - 1
    if (e.shiftKey) previewPad(slot)
    else pad(slot)
    return
  }
  const k = e.key.toLowerCase()
  if (k === 'q') {
    type = 'gun'
    selected = null
    audio.playUiTick()
    draw()
  } else if (k === 'w') {
    type = 'slow'
    selected = null
    audio.playUiTick()
    draw()
  } else if (k === 'e') {
    type = 'blast'
    selected = null
    audio.playUiTick()
    draw()
  } else if (k === 'u' && selected !== null && s?.phase === 'playing') {
    send('upgrade', { slot: selected })
  } else if (k === 'p' && s?.phase === 'playing') {
    send('route_power', { lane: $('lane').value })
  } else if (k === 'f' && s?.phase === 'playing') {
    send('cast_skill', { lane: $('lane').value })
  } else if (k === 'r') {
    station.resetCamera()
  } else if (k === 'c') {
    applyCamPreset(camOrder[(camIdx + 1) % camOrder.length])
  } else if (k === 'm') {
    toggleSfx()
  } else if (k === 'escape' && (preview !== null || selected !== null)) {
    preview = null
    selected = null
    draw()
  }
})

function computeGrade(hp: number, won: boolean): string {
  if (!won) return 'F'
  if (hp >= 18) return 'S'
  if (hp >= 14) return 'A'
  if (hp >= 8) return 'B'
  return 'C'
}

function draw(remote = false) {
  if (!s) return
  // The preview lives only while a match is running (the start and the end screens never show it).
  if (s.phase !== 'playing') preview = null
  // The server's flag decides the map once a match has started; before that the player's pick stands.
  const want: StationId = s.phase === 'ready' ? mapId : s.ridge ? 'ridge' : 'ice'
  if (want !== mapId) mountStation(want)
  skip = !s.guided
  station.update({ ...s, skip }, selected, type, preview)

  const ready = s.phase === 'ready'
  const live = s.phase === 'playing'
  const ended = !ready && !live
  const p = s.plan
  const l = s.last
  const t = s.towers.find((v: any) => v.slot === selected)
  const tutorial = live && !skip && (s.tick < 600 || !l)

  // Track wave banners & tactical callouts
  if (live && s.wave !== lastWaveBanner) {
    lastWaveBanner = s.wave
    waveStartTotal = s.wave === 1 ? 16 : 10 + s.wave * 8
    const waveSubtitle = [
      '先鋒偵察隊接近 · 部署下路火力',
      '雙路壓力升溫 · 活用班長改路',
      '警告：重甲單位現蹤 · 建議範圍塔或少放',
      '高強度強襲 · 啟用調電過載增傷',
      stationCopy[mapId].finalWave,
    ][s.wave - 1]
    showBanner(`WAVE 0${s.wave}`, waveSubtitle, s.wave >= 3 ? 'amber' : 'cyan', 3600)
  } else if (ready) {
    lastWaveBanner = 0
  }

  // Danger banner when lane.at_risk arrives
  const riskEv = (s.events || []).find((e: any) => e.event === 'lane.at_risk')
  if (live && riskEv && riskEv.tick > lastDangerTick && s.tick - riskEv.tick < 12) {
    lastDangerTick = riskEv.tick
    showBanner('ALERT 告急', riskEv.text, 'danger', 2800)
  }

  $('retry').hidden = !live || s.wave !== 1
  $('start').hidden = !ready
  $('replay').hidden = !ended
  $('skip').hidden = !tutorial
  $('briefing').hidden = !ready
  $('debrief').hidden = !ended

  if (ended) {
    const won = s.phase === 'won'
    const grade = computeGrade(s.hp, won)
    set('debrief-kicker', won ? stationCopy[mapId].debriefKicker : 'CRITICAL FAILURE // RELAY OFFLINE')
    set('debrief-title', won ? stationCopy[mapId].debriefTitle : '中繼站核心失守')
    set('debrief-rank', grade)
    $('debrief-rank').className = 'debrief-rank' + (won ? '' : ' fail')
    set('debrief-hp', `${s.hp} / 20`)
    set('debrief-kills', s.kills)
    set('debrief-waves', `0${s.wave} / 05`)
    const totalSec = Math.floor((s.tick || 0) / 20)
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0')
    const ss = String(totalSec % 60).padStart(2, '0')
    set('debrief-time', `${mm}:${ss}`)
  }

  // Header telemetry stats & live progress bars
  set('wave', '0' + s.wave + ' / 05')
  set('money', '⬡ ' + s.money)
  set('hp', s.hp + '/20')
  set('kills-sub', `擊破 ${s.kills} · 場上 ${(s.enemies || []).length}`)

  const hpPct = Math.max(0, Math.min(100, (s.hp / 20) * 100))
  const hpBar = $('hp-bar') as HTMLElement | null
  if (hpBar) {
    hpBar.style.width = hpPct + '%'
    hpBar.style.backgroundColor = hpPct > 50 ? '#4ef2d8' : hpPct > 25 ? '#ffb84d' : '#ff5c57'
  }
  const waveBar = $('wave-bar') as HTMLElement | null
  if (waveBar) {
    const activeCount = (s.enemies || []).length
    const cleared = Math.max(0, waveStartTotal - (s.remaining + activeCount))
    const wPct = Math.min(100, ((s.wave - 1) / 5) * 100 + (cleared / Math.max(1, waveStartTotal)) * 20)
    waveBar.style.width = Math.max(4, wPct) + '%'
  }

  // Guide bar hint
  set(
    'hint',
    preview !== null
      ? rangeHint(preview)
      : ready
      ? '守住核心，撐過五波攻勢。點擊「開始防守」啟動 3D 戰術場域。'
      : !live
      ? (s.phase === 'won' ? '防守成功' : '核心失守') + ' · 擊破 ' + s.kills + ' 隻'
      : t
      ? '塔位 ' + (selected! + 1) + '　' + WEAPON_SPECS[t.type as TowerType].name + ' Lv.' + t.level
      : tutorial
      ? !s.towers.length
        ? '點亮點或按 1 蓋塔，班長才放行。'
        : !l
        ? '火力就緒，觀察琥珀虛線變實線。'
        : '下一批試「少放」或「走上路」。'
      : [
          '',
          // Phones have no keyboard, so the shortcut hint is left out below 600 px.
          matchMedia('(max-width: 600px)').matches ? '點 ＋ 建造，點塔升級' : '點 ＋ 建造，點塔升級（快捷鍵 1–8 / Q W E，Shift＋1–8 看射程）',
          stationCopy[mapId].upperHint,
          '重甲出現！喊「少放」分散火力壓力',
          '選路「調電」強化該路所有塔 +30% 傷害',
          '敵人逼近時施放「脈衝」冰封救場',
        ][s.wave]
  )

  set('status', handedOver ? '已移交' : s.manual ? '已接管 · 手動控閘' : s.agentStatus || '規則備援')

  // Gate Plan + Animated Countdown Progress Bar
  const planText = ready
    ? '首波預告　下路先行'
    : !live
    ? '作戰結束'
    : p
    ? (s.guided && !s.towers.length && !l ? '建塔後　' : '計畫　') +
      laneName(p.lane) +
      ' × ' +
      p.batchSize +
      '　／　' +
      Math.max(0, Math.ceil((p.executeAtTick - s.tick) / 20)) +
      ' 秒'
    : s.manual && s.remaining
    ? '手動排程　剩 ' + Math.max(0, Math.ceil((s.deadlineTick - s.tick) / 20)) + ' 秒'
    : '本波已放完 · 清除殘敵'
  set('plan', planText)

  const planBar = $('plan-bar') as HTMLElement | null
  if (planBar) {
    if (live && p && !(s.guided && !s.towers.length && !l)) {
      // Measured from the tick the server opened the gate, so 600-tick Codex openings and early releases fill correctly.
      const pct = planProgressPercent({ tick: s.tick, windowStart: s.openedTick, executeAtTick: p.executeAtTick })
      planBar.style.width = pct + '%'
    } else if (live && s.manual && s.remaining) {
      const pct = planProgressPercent({ tick: s.tick, windowStart: s.openedTick, executeAtTick: s.deadlineTick })
      planBar.style.width = pct + '%'
    } else {
      planBar.style.width = '0%'
    }
  }

  set('last', l ? '━ 已放行　' + laneName(l.lane) + ' × ' + l.batchSize + '　T+' + l.tick : '等待首次放行')
  set('take', s.manual ? '交還班長' : '接管閘門')
  $('take').classList.toggle('active', !!s.manual)
  $('manual').hidden = !s.manual
  $('quick').hidden = s.manual
  set('priority', s.priority === 'first' ? '集火重甲' : '集火前排')

  const skillCd = s.skillReady > s.tick ? Math.ceil((s.skillReady - s.tick) / 20) : 0
  const powerCd = s.powerReady > s.tick ? Math.ceil((s.powerReady - s.tick) / 20) : 0
  set('skill', '脈衝' + (skillCd ? ' ' + skillCd + 's' : ''))
  set('power', (s.power ? (s.power === 'lower' ? '下' : '上') + '⚡' : '調電') + (powerCd ? ' ' + powerCd + 's' : s.power ? '調電' : ''))
  $('power').classList.toggle('active', !!s.power)

  // Rebuild Weapon / Inspector Dock only when relevant state changes
  const affordMask = (Object.keys(WEAPON_SPECS) as TowerType[]).map((v) => (s.money >= WEAPON_SPECS[v].cost ? '1' : '0')).join('')
  const upgAfford = t && t.level < 3 && s.money >= 60 * t.level ? '1' : '0'
  const k = [type, t?.slot, t?.level, affordMask, upgAfford, s.power].join('|')

  if (k !== key && !(remote && dockPressed)) {
    key = k
    if (t) {
      const spec = WEAPON_SPECS[t.type as TowerType]
      const laneOfTower = t.slot < 3 ? 'lower' : 'upper'
      const isPowered = s.power === laneOfTower
      const dmgNow = Math.round(spec.dmg * (1 + 0.75 * (t.level - 1)) * (isPowered ? 1.3 : 1))
      const dmgNext = t.level < 3 ? Math.round(spec.dmg * (1 + 0.75 * t.level) * (isPowered ? 1.3 : 1)) : null
      const upgCost = 60 * t.level
      $('weapons').innerHTML =
        `<div class="inspector-stats">` +
        `<div class="inspector-title"><span>${spec.name}</span><span class="inspector-badge">Lv.${t.level}</span>` +
        (isPowered ? `<span class="inspector-badge powered">⚡ 過載 +30%</span>` : '') +
        `</div>` +
        `<div class="inspector-grid">` +
        `<span>傷害<strong>${dmgNow}${dmgNext ? ' → ' + dmgNext : ''}</strong></span>` +
        `<span>射程<strong>${spec.range}</strong></span>` +
        `<span>射速<strong>${spec.rate}</strong></span>` +
        `</div></div>` +
        `<button type="button" id="upgrade" class="${t.level < 3 && s.money >= upgCost ? 'active' : ''}" ${t.level === 3 ? 'disabled' : ''}>` +
        (t.level === 3 ? '已達滿級 MAX' : `升級 Lv.${t.level + 1} · ⬡ ${upgCost}`) +
        `</button><button type="button" id="back">返回建造</button>`

      $('upgrade').onclick = () => send('upgrade', { slot: t.slot })
      $('back').onclick = () => {
        selected = null
        audio.playUiTick()
        draw()
      }
    } else {
      $('weapons').innerHTML = (Object.keys(WEAPON_SPECS) as TowerType[])
        .map((v) => {
          const sp = WEAPON_SPECS[v]
          const unaff = s.money < sp.cost ? ' unaffordable' : ''
          return (
            `<button type="button" id="${v}" class="weapon-card${type === v ? ' active' : ''}${unaff}" style="--accent:${sp.accent}">` +
            `<div class="weapon-icon">${sp.svg}</div>` +
            `<div class="weapon-info">` +
            `<div class="weapon-top"><span class="weapon-name">${sp.name}</span><span class="weapon-cost">⬡ ${sp.cost}</span></div>` +
            `<div class="weapon-meta"><span>${sp.role} · 射程 ${sp.range}</span><span class="hotkey-cap">${sp.key}</span></div>` +
            `</div></button>`
          )
        })
        .join('')

      for (const v of Object.keys(WEAPON_SPECS) as TowerType[]) {
        $(v).onclick = () => {
          type = v
          audio.unlock()
          audio.playUiTick()
          draw()
        }
      }
    }
  }

  // Update Comms Log
  const eventKey = s.roomId + ':' + s.seq
  if (previous !== eventKey) {
    previous = eventKey
    const list = s.events.map((e: any) => {
      const row = document.createElement('div')
      const b = document.createElement('b')
      b.textContent = e.kind
      b.className = e.kind === '拒絕' ? 'bad' : e.kind === '已執行' ? 'done' : ''
      row.append(b, e.text)
      return row
    })
    if (!list.length) {
      const intro = document.createElement('div')
      const b = document.createElement('b')
      b.textContent = '通訊'
      intro.append(b, stationCopy[mapId].lowerIntro)
      list.push(intro)
    }
    $('log').replaceChildren(...list)

    if (voice && window.speechSynthesis) {
      speechSynthesis.cancel()
      const e =
        s.events.find((x: any) => x.tick >= s.tick - 2 && x.text.includes('告急')) ||
        s.events.find(
          (x: any) => x.tick >= s.tick - 2 && !x.text.startsWith('你｜') && /告急|計畫|通訊/.test(x.kind + x.text)
        )
      if (e) {
        const a = new SpeechSynthesisUtterance(e.text)
        a.lang = 'zh-TW'
        speechSynthesis.speak(a)
      }
    }
  }
}

// Wire primary actions & overlay CTAs
const startWhenReady = startGate(
  () => !handedOver && s?.phase === 'ready' && ws.readyState === WebSocket.OPEN
    ? { station, roomId: s.roomId, socket: ws } : undefined,
  () => send('start', { guided: true, ridge: mapId === 'ridge' }),
  () => {
    mountStation(mapId)
    draw()
    set('briefing-start', '載入失敗，點此重試')
    set('start', '重試開局')
  }
)
const triggerStart = () => {
  selected = null
  preview = null
  type = 'gun'
  audio.unlock()
  audio.playUiTick()
  void startWhenReady()
}
const triggerReplay = () => {
  selected = null
  preview = null
  type = 'gun'
  audio.unlock()
  audio.playUiTick()
  send('replay', {})
}

$('start').onclick = triggerStart

// Map picker in the briefing. Only before the start; switching rebuilds the 3D scene.
document.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((btn) => {
  btn.onclick = () => {
    if (s && s.phase !== 'ready') return
    const id = btn.dataset.map as StationId
    audio.unlock()
    audio.playUiTick()
    sessionStorage.setItem('station-map', id)
    if (id !== mapId) mountStation(id)
    draw()
  }
})
$('briefing-start').onclick = triggerStart
$('replay').onclick = triggerReplay
$('debrief-replay').onclick = triggerReplay
// Back to the briefing on the same connection, so the other map can be picked. The server resets the room to a
// fresh briefing on this map; the screen state below is cleared to match a first visit.
function backToBriefing() {
  selected = null
  type = 'gun'
  key = ''
  previous = ''
  lastWaveBanner = 0
  lastDangerTick = -999
  preview = null
  clearTimeout(bannerTimer)
  const banner = $('banner')
  if (banner) banner.hidden = true
  sessionStorage.setItem('station-map', mapId)
}
$('debrief-switch').onclick = () => {
  audio.unlock()
  audio.playUiTick()
  backToBriefing()
  send('lobby')
}

$('skip').onclick = () => send('skip')
$('retry').onclick = () => {
  selected = null
  preview = null
  type = 'gun'
  send('retry')
}
$('take').onclick = () => send(s.manual ? 'auto' : 'takeover')
$('power').onclick = () => send('route_power', { lane: $('lane').value })
$('skill').onclick = () => send('cast_skill', { lane: $('lane').value })
$('priority').onclick = () => send('set_priority', { priority: s.priority === 'first' ? 'strong' : 'first' })
$('release').onclick = () =>
  send('plan_release', {
    lane: $('lane').value,
    batchSize: +$('size').value,
    waveId: s.wave,
    executeAtTick: Math.min(s.deadlineTick, s.tick + 30),
  })

for (const b of $('quick').children) {
  ;(b as HTMLButtonElement).onclick = () => send('say', { text: b.textContent })
}
document.querySelector('form')!.onsubmit = (e) => {
  e.preventDefault()
  const val = $('msg').value
  if (val.trim()) send('say', { text: val })
  $('msg').value = ''
}

$('voice').onclick = () => {
  if (handedOver) return
  if (!window.speechSynthesis) return set('voice', '無語音')
  voice = !voice
  speechSynthesis.cancel()
  set('voice', voice ? '語音 開' : '語音 關')
  $('voice').classList.toggle('active', voice)
}

// Viewport camera presets, SFX & Bloom toggles
document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
  btn.onclick = () => applyCamPreset(btn.dataset.cam as CameraPreset)
})
$('cam-reset').onclick = () => station.resetCamera()

// SFX button and volume slider share one state: the audio engine owns it and remembers it in localStorage
const volumeSlider = $('volume') as HTMLInputElement

function syncSfx() {
  const on = audio.isEnabled()
  set('sfx-toggle', on ? '音效 開' : '音效 關')
  $('sfx-toggle').classList.toggle('active', on)
  volumeSlider.value = String(audio.volume())
}

function toggleSfx() {
  audio.unlock()
  audio.toggle()
  syncSfx()
}

$('sfx-toggle').onclick = toggleSfx

volumeSlider.addEventListener('input', () => {
  audio.unlock()
  audio.setVolume(Number(volumeSlider.value))
  syncSfx()
})
// Drag and key rules live in src/volume-gesture.ts; this file only forwards the events.
const volumeGesture = new VolumeGesture(audio)
// Release remembers a non-zero volume and plays one short test shot (throttled inside the engine)
volumeSlider.addEventListener('change', () => {
  volumeGesture.changed()
  audio.preview()
})
volumeSlider.addEventListener('pointerdown', (e) => volumeGesture.pointerDown(e.pointerId))
volumeSlider.addEventListener('pointerup', (e) => {
  volumeGesture.pointerUp(e.pointerId)
  volumeSlider.blur()
})
// A cancelled drag (for example a system gesture took the pointer) goes back to the volume it started from
volumeSlider.addEventListener('pointercancel', (e) => {
  volumeGesture.pointerCancel(e.pointerId)
  syncSfx()
  volumeSlider.blur()
})
for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])
  volumeSlider.addEventListener('keydown', (e) => {
    if (e.key === key) volumeGesture.keyDown()
  })
volumeSlider.addEventListener('blur', () => volumeGesture.blur())
syncSfx()

$('bloom-toggle').onclick = () => {
  bloom = !bloom
  station.setBloom(bloom)
  $('bloom-toggle').classList.toggle('active', bloom)
}

// Motion: the button and the stored choice (localStorage.motion = 'full' | 'low') match the 2D version.
// Without a stored choice, the OS "reduce motion" setting decides and follows changes to it.
const reduceMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
function applyMotion(low: boolean) {
  if (low !== motionLow) {
    // Reduced motion starts with the glow off; switching motion back on restores what the player had.
    if (low) {
      bloomBeforeCalm = bloom
      bloom = false
    } else bloom = bloomBeforeCalm
  }
  motionLow = low
  document.documentElement.classList.toggle('calm', low)
  set('motion-toggle', low ? '動態 關' : '動態 開')
  $('motion-toggle').classList.toggle('active', !low)
  station.setBloom(bloom)
  $('bloom-toggle').classList.toggle('active', bloom)
  station.setMotion(low)
}
$('motion-toggle').onclick = () => {
  const low = !motionLow
  localStorage.motion = low ? 'low' : 'full'
  audio.unlock()
  audio.playUiTick()
  applyMotion(low)
}
reduceMotionQuery.addEventListener('change', (e) => {
  if (!localStorage.motion) applyMotion(e.matches)
})
applyMotion(localStorage.motion ? localStorage.motion === 'low' : reduceMotionQuery.matches)

// ?playtest: keep a local, in-memory timing log for this tab. Off by default: nothing is recorded or shown.
const playtestRecord = new URLSearchParams(location.search).has('playtest') ? recorder() : null

// Another tab took this match (server closes with 4001). Stop reconnecting, stop voice, and leave the match to that tab.
function handOver() {
  handedOver = true
  playtestRecord?.(null, playSpeed)
  sessionStorage.removeItem('seat')
  voice = false
  window.speechSynthesis?.cancel()
  set('voice', '語音 關')
  $('voice').classList.remove('active')
  set('net', '已移交')
  set('status', '已移交')
  $('handover').hidden = false
}
$('handover-new').onclick = () => location.reload()

// WebSocket session connection with auto-resume.
// seatGeneration lives only in memory: a reload starts without it, so the server treats the reload as a takeover,
// while an automatic reconnect in the same page sends it back and resumes the seat.
let seatGeneration: number | undefined
function connect() {
  const proto = location.protocol === 'https:' ? 'wss://' : 'ws://'
  ws = new WebSocket(proto + location.host + '/play')
  ws.onopen = () => ws.send(JSON.stringify({ resume: sessionStorage.seat, generation: seatGeneration }))
  ws.onmessage = (e) => {
    const v = JSON.parse(e.data)
    if (v.key) {
      sessionStorage.seat = v.key
      playSpeed = v.speed ?? playSpeed
      seatGeneration = v.generation
      set('net', '● 已連線')
      return
    }
    s = v
    playtestRecord?.(v, playSpeed)
    draw(true)
  }
  ws.onclose = (e) => {
    if (e.code === 4001) return handOver()
    set('net', '重連中')
    window.speechSynthesis?.cancel()
    setTimeout(connect, 600)
  }
}
connect()
