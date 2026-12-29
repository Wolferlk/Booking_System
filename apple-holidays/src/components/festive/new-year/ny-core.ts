/**
 * MIDNIGHT GOLD — the New Year look's moving parts, plain DOM so that the ERP
 * runs the very same code (its public/js/newyear.js is compiled from this file).
 * Each mount fills an empty host element and returns how to take it down.
 *
 *   mountRail    the sidebar: stars, small fireworks, and a night skyline of the
 *                places we sell (Petronas Towers, Lotus Tower, Landmark 81,
 *                Marina Bay). Its windows light up one by one through the
 *                evening, the last of them at midnight.
 *   mountLights  a garland of gold stars and warm bulbs under the page header
 *   mountSky     gold confetti and faint fireworks behind the cards
 *   mountShow    over the page, never clickable: a little plane towing a banner,
 *                the last ten seconds, and the midnight fireworks
 *
 * Reduced motion: no confetti, fireworks or plane; the midnight words still show.
 *
 * After a change here, refresh the ERP's copies (new-year.css too) from this folder's app root:
 *   npx esbuild src/components/festive/new-year/ny-core.ts --bundle --format=iife --global-name=NewYear \
 *     --target=es2018 --charset=utf8 --outfile="<erp>/public/js/newyear-core.js"
 */
export * from '@/lib/new-year'
import { nyMidnight, nyNow, nyPhase, nyYear, NY_START_HOUR } from '@/lib/new-year'

const GOLD = ['#f5c451', '#ffe9b0', '#ff8f70', '#b79cff', '#5fd6c4']
const PAPER = ['#e0a92e', '#f0c766', '#d98a6a', '#a58be0', '#59b8a8']

const rand = (a: number, b: number) => a + Math.random() * (b - a)
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)]
const seeded = (n: number) => { const x = Math.sin(n * 9301 + 49297) * 233280; return x - Math.floor(x) }
const still = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/* ── confetti and fireworks on one canvas ────────────────────────────────── */

type Paper = { x: number; y: number; s: number; vy: number; amp: number; f: number; p: number; rot: number; spin: number; c: string; burst: boolean }
type Rocket = { x: number; y: number; vy: number; top: number; c: string; power: number }
type Spark = { x: number; y: number; vx: number; vy: number; age: number; life: number; c: string; size: number }

interface SkyOptions {
  /** steady pieces of confetti: one per `density` px², `max` at most */
  confetti?: { density: number; max: number }
  /** seconds between fireworks; none when left out */
  every?: [number, number]
  /** size of a burst, px per second */
  power?: number
  /** how strongly it all shows, 0–1 */
  strength?: number
  /** on a dark ground sparks add up to light */
  dark?: boolean
}

export interface Sky { launch: (n?: number) => void; shower: (n: number) => void; destroy: () => void }

export function createSky(host: HTMLElement, o: SkyOptions): Sky {
  const none: Sky = { launch: () => {}, shower: () => {}, destroy: () => {} }
  if (still()) return none
  const canvas = document.createElement('canvas')
  canvas.className = 'ny-canvas'
  const ctx = canvas.getContext('2d')
  if (!ctx) return none
  host.appendChild(canvas)

  const power = o.power ?? 170
  const strength = o.strength ?? 1
  let w = 0, h = 0, last = 0, raf = 0
  let wait = o.every ? rand(1, 4) : Infinity
  let papers: Paper[] = []
  let rockets: Rocket[] = []
  let sparks: Spark[] = []
  const due: number[] = []

  const paper = (anywhere: boolean, burst = false): Paper => ({
    x: Math.random() * w, y: anywhere ? Math.random() * h : -10 - Math.random() * (burst ? h * 0.7 : 40),
    s: rand(4, 8), vy: rand(14, 30) * (burst ? 3.4 : 1), amp: rand(8, 22), f: rand(0.4, 1), p: rand(0, 6.28),
    rot: rand(0, 6.28), spin: rand(-1.6, 1.6), c: pick(PAPER), burst,
  })

  const fit = () => {
    const r = host.getBoundingClientRect()
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    w = Math.max(1, r.width)
    h = Math.max(1, r.height)
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.lineCap = 'round'
    const want = o.confetti ? Math.min(o.confetti.max, Math.round((w * h) / o.confetti.density)) : 0
    const steady = papers.filter(p => !p.burst).slice(0, want)
    while (steady.length < want) steady.push(paper(true))
    papers = [...steady, ...papers.filter(p => p.burst)]
  }

  const send = () => {
    const top = h * rand(0.1, 0.45)
    rockets.push({ x: w * rand(0.1, 0.9), y: h, vy: -Math.sqrt(840 * (h - top)), top, c: pick(GOLD), power: power * rand(0.7, 1.2) })
  }

  const burst = (r: Rocket) => {
    const ring = Math.random() < 0.25
    const willow = !ring && Math.random() < 0.35
    const second = pick(GOLD)
    const n = ring ? 34 : 60
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2
      const v = ring ? r.power : r.power * Math.sqrt(Math.random())
      sparks.push({
        x: r.x, y: r.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: (willow ? 2.1 : 1.2) + Math.random() * 0.5,
        c: willow ? GOLD[0] : i % 3 ? r.c : second, size: rand(1.1, 2.1),
      })
    }
  }

  const frame = (t: number) => {
    const dt = Math.min(0.05, last ? (t - last) / 1000 : 0)
    last = t
    if (o.every && (wait -= dt) <= 0) { send(); wait = rand(o.every[0], o.every[1]) }
    for (let i = due.length - 1; i >= 0; i -= 1) if ((due[i] -= dt) <= 0) { due.splice(i, 1); send() }

    ctx.clearRect(0, 0, w, h)
    ctx.globalCompositeOperation = 'source-over'
    papers = papers.filter(p => {
      p.y += p.vy * dt
      p.rot += p.spin * dt
      if (p.y < h + 12) return true
      if (!p.burst) Object.assign(p, paper(false))
      return !p.burst
    })
    ctx.globalAlpha = 0.75 * strength
    for (const p of papers) {
      ctx.save()
      ctx.translate(p.x + Math.sin((t / 1000) * p.f + p.p) * p.amp, p.y)
      ctx.rotate(p.rot)
      // it turns over as it falls: thin when edge-on
      ctx.scale(1, Math.abs(Math.cos((t / 1000) * p.f * 2 + p.p)) * 0.9 + 0.1)
      ctx.fillStyle = p.c
      ctx.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * 0.66)
      ctx.restore()
    }

    if (o.dark) ctx.globalCompositeOperation = 'lighter'
    rockets = rockets.filter(r => {
      r.y += r.vy * dt
      r.vy += 420 * dt
      ctx.globalAlpha = 0.6 * strength
      ctx.strokeStyle = r.c
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(r.x, r.y)
      ctx.lineTo(r.x, r.y - r.vy * 0.04)
      ctx.stroke()
      if (r.y > r.top && r.vy < -20) return true
      burst(r)
      return false
    })
    sparks = sparks.filter(s => (s.age += dt) < s.life)
    const slow = Math.exp(-1.9 * dt)
    for (const s of sparks) {
      const { x, y } = s
      s.vx *= slow
      s.vy = s.vy * slow + 60 * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      ctx.globalAlpha = (1 - s.age / s.life) * strength
      ctx.strokeStyle = s.c
      ctx.lineWidth = s.size
      ctx.beginPath()
      ctx.moveTo(s.x, s.y)
      ctx.lineTo(x - s.vx * 0.03 + 0.01, y - s.vy * 0.03)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    // Nothing steady to draw: sleep until the next launch.
    const idle = !o.every && !o.confetti && !papers.length && !rockets.length && !sparks.length && !due.length
    raf = idle ? 0 : requestAnimationFrame(frame)
  }
  const wake = () => { if (!raf) { last = 0; raf = requestAnimationFrame(frame) } }

  const ro = new ResizeObserver(fit)
  ro.observe(host)
  fit()
  wake()
  return {
    launch: (n = 1) => { for (let i = 0; i < n; i += 1) due.push(i * 0.28); wake() },
    shower: n => { for (let i = 0; i < n; i += 1) papers.push(paper(false, true)); wake() },
    destroy: () => { cancelAnimationFrame(raf); ro.disconnect(); canvas.remove() },
  }
}

/* ── the skyline ─────────────────────────────────────────────────────────── */

/** Four landmarks among plain blocks, 260 × 140, with a grid of windows. */
function skyline(): string {
  const back: string[] = []
  const front: string[] = []
  const windows: string[] = []
  const block = (list: string[], x: number, top: number, w: number) => list.push(`<rect x="${x}" y="${top}" width="${w}" height="${140 - top}"/>`)
  const panes = (x: number, top: number, w: number, bottom = 134) => {
    for (let y = top + 5; y < bottom; y += 7)
      for (let i = x + 3; i < x + w - 3; i += 5)
        // --i: when in the evening this window comes on, 0–1
        windows.push(`<rect x="${i}" y="${y}" width="2.2" height="3.2" data-i="${seeded(i * 7 + y * 13).toFixed(2)}"/>`)
  }
  for (let i = 0; i < 13; i += 1) block(back, i * 21 - 4, 84 + seeded(i + 5) * 26, 19)
  ;([[0, 104, 20], [62, 112, 18], [104, 106, 20], [150, 110, 20], [246, 104, 16]] as const).forEach(([x, top, w]) => { block(front, x, top, w); panes(x, top, w) })

  // Petronas Towers, Kuala Lumpur
  for (const x of [24, 44]) {
    front.push(`<path d="M${x} 140V78l2-6v-9l2.5-6v-8l2-5 .5-13 .5 13 2 5v8l2.5 6v9l2 6v62z"/>`)
    panes(x - 1, 78, 16)
  }
  front.push('<rect x="37" y="92" width="8" height="2.4"/>')
  // Lotus Tower, Colombo
  front.push('<path d="M90.6 140 92 62h4l1.4 78zM94 14l.7 26h-1.4zM84 56c0-9 5-16 10-16s10 7 10 16c-3 4-6 6-10 7-4-1-7-3-10-7z"/>')
  // Landmark 81, Ho Chi Minh City
  front.push('<path d="M126 140V82h4V66h4V50h3V38h2.2l.8-16 .8 16h2.2v12h3v16h4v16h4v58z"/>')
  panes(127, 82, 26)
  // Marina Bay Sands, Singapore
  for (const x of [178, 198, 218]) { front.push(`<path d="M${x} 140l3-60h10l3 60z"/>`); panes(x + 2, 82, 13) }
  front.push('<path d="M172 80q34-8 68-3l-3 5q-30-3-61 2z"/>')

  return `<svg class="ny-city" viewBox="0 0 260 140" preserveAspectRatio="xMidYMax slice">
    <g class="ny-city__back">${back.join('')}</g><g class="ny-city__front">${front.join('')}</g>
    <g class="ny-city__win">${windows.join('')}</g>
    <circle class="ny-city__beacon" cx="94" cy="14" r="1.8"/><circle class="ny-city__beacon" cx="140" cy="22" r="1.6"/>
    <path class="ny-city__lotus" d="M84 56c0-9 5-16 10-16s10 7 10 16c-3 4-6 6-10 7-4-1-7-3-10-7z"/></svg>`
}

export function mountRail(host: HTMLElement): () => void {
  const stars = Array.from({ length: 22 }, (_, i) => {
    const z = 1.2 + seeded(i + 300) * 1.8
    return `<i class="ny-star" style="left:${4 + seeded(i + 100) * 92}%;top:${2 + seeded(i + 200) * 66}%;width:${z}px;height:${z}px;animation-delay:${-seeded(i + 400) * 5}s"></i>`
  }).join('')
  host.innerHTML = `<span class="ny-haze ny-haze--a"></span><span class="ny-haze ny-haze--b"></span>${stars}<div class="ny-rail__sky"></div>${skyline()}`
  const sky = createSky(host.querySelector<HTMLElement>('.ny-rail__sky')!, { every: [5, 11], power: 85, strength: 0.55, dark: true })

  const wins = Array.from(host.querySelectorAll<SVGElement>('.ny-city__win rect'))
  const light = () => {
    const now = nyNow()
    const started = new Date(nyYear(now) - 1, 11, 31, NY_START_HOUR).getTime()
    const part = nyPhase(now) === 'countdown' ? 0.12 + 0.7 * ((now.getTime() - started) / (nyMidnight(now) - started)) : 1
    for (const el of wins) el.classList.toggle('on', Number(el.dataset.i) < part)
  }
  light()
  const timer = window.setInterval(light, 5000)
  return () => { window.clearInterval(timer); sky.destroy(); host.innerHTML = '' }
}

/* ── the garland ─────────────────────────────────────────────────────────── */

export function mountLights(host: HTMLElement): () => void {
  const P = 54
  let drawn = 0
  const draw = () => {
    const n = Math.ceil(host.getBoundingClientRect().width / P) + 1
    if (n === drawn) return
    drawn = n
    const wire = Array.from({ length: n }, (_, i) => `M${i * P} 0Q${i * P + P / 2} 13 ${(i + 1) * P} 0`).join('')
    host.innerHTML = `<svg width="${n * P}" height="16"><path d="${wire}"/></svg>` + Array.from({ length: n }, (_, i) =>
      `<i class="${i % 3 === 1 ? 'ny-hang ny-hang--star' : 'ny-hang'}" style="left:${i * P + P / 2}px;animation-delay:${(i % 10) * 0.2}s"></i>`).join('')
  }
  const ro = new ResizeObserver(draw)
  ro.observe(host)
  draw()
  return () => { ro.disconnect(); host.innerHTML = '' }
}

/* ── behind the page ─────────────────────────────────────────────────────── */

export function mountSky(host: HTMLElement, confetti: { density: number; max: number } | null): Sky {
  return createSky(host, { confetti: confetti ?? undefined, every: [9, 18], power: 190, strength: 0.6 })
}

/* ── over the page ───────────────────────────────────────────────────────── */

const PLANE = `<svg class="ny-plane__jet" viewBox="0 0 92 40" aria-hidden="true">
  <path d="M10 6h9l11 13H15z" fill="#c62f45"/><path d="M6 19h58c14 0 24 4 24 8s-9 7-22 7H24C13 34 6 27 6 19z" fill="#fff"/>
  <path d="M9 27c3 4 8 7 15 7h42c12 0 21-3 22-7z" fill="#e6b13a"/><path d="M34 27h20L36 39h-8z" fill="#c62f45"/>
  <path d="M73 21c5 1 9 2 11 4H74z" fill="#1c2350"/><g fill="#1c2350"><circle cx="30" cy="24" r="1.7"/><circle cx="38" cy="24" r="1.7"/><circle cx="46" cy="24" r="1.7"/><circle cx="54" cy="24" r="1.7"/><circle cx="62" cy="24" r="1.7"/></g></svg>`

export interface Show { celebrate: () => void; fly: () => void; destroy: () => void }

export function mountShow(host: HTMLElement, plane: boolean): Show {
  const quiet = still()
  const sky = createSky(host, { power: 300 })
  const timers = new Set<number>()
  const after = (ms: number, run: () => void) => {
    const id = window.setTimeout(() => { timers.delete(id); run() }, ms)
    timers.add(id)
  }
  const add = (cls: string, html: string) => {
    const el = document.createElement('div')
    el.className = cls
    el.innerHTML = html
    host.appendChild(el)
    return el
  }

  /* the plane and its banner */
  let flying = false
  const fly = () => {
    if (quiet || flying) return
    flying = true
    const now = nyNow()
    const y = nyYear(now)
    const words = nyPhase(now) === 'countdown' ? [`Next stop: ${y}`, `Last boarding call for ${y - 1}`] : [`Happy New Year ${y}`, `Welcome aboard ${y}`]
    const el = add('ny-plane', `<span class="ny-plane__bob"><b class="ny-plane__banner">${pick(words)}</b><i class="ny-plane__rope"></i>${PLANE}</span>`)
    el.style.top = `${rand(12, 42)}%`
    after(23_000, () => { el.remove(); flying = false })
  }
  const planes = (ms: number) => after(ms, () => { if (!document.hidden) fly(); planes(rand(5, 8) * 60_000) })
  if (plane) planes(20_000)

  /* the last ten seconds, then midnight */
  let dial: HTMLElement | null = null
  let shown = 0
  const midnight = (y: number) => {
    sky.launch(26)
    sky.shower(160)
    const el = add('ny-happy', `<p>Happy New Year</p><strong>${y}</strong>`)
    after(10_000, () => el.classList.add('ny-out'))
    after(11_000, () => el.remove())
  }
  const tick = () => {
    const now = nyNow()
    const counting = nyPhase(now) === 'countdown'
    const left = nyMidnight(now) - now.getTime()
    if (counting && left <= 10_000) {
      const n = Math.ceil(left / 1000)
      dial ??= add('ny-dial', '<span></span>')
      if (n !== shown) {
        shown = n
        dial.style.setProperty('--part', String(n / 10))
        dial.innerHTML = `<span>${n}</span>`
      }
    } else if (dial) {
      dial.remove()
      dial = null
      // A laptop that slept through midnight gets no late finale.
      if (!counting && now.getTime() - nyMidnight(now) < 60_000) midnight(nyYear(now))
    }
    if (counting) after(left <= 11_000 ? 50 : Math.min(left - 10_500, 30_000), tick)
  }
  tick()

  return {
    celebrate: () => { sky.launch(6); sky.shower(40) },
    fly,
    destroy: () => { timers.forEach(id => window.clearTimeout(id)); sky.destroy(); host.innerHTML = '' },
  }
}

/** A paper party hat for the logo. */
export const HAT_SVG = `<svg viewBox="0 0 40 46"><path d="M20 7 35 41Q20 47 5 41z" fill="#33307a"/><path d="M15.6 17l10.6 5 3 6.6L12 25.3zM9.3 31.4l22.5 3 2.6 6-27.4-3.5z" fill="#f2b632"/><circle cx="20" cy="6.5" r="5" fill="#ff8f70"/><circle cx="18.5" cy="5" r="1.6" fill="#ffd9c9"/></svg>`

/** One for each day, round and round. */
export const WISHES = [
  'New year, same crew, better stories.',
  'May every flight land early and every guest land smiling.',
  'May every hotel confirm on the first ask.',
  'Somebody’s best holiday of the year starts at your desk.',
  'May every voucher match every booking.',
  'May the tea be hot and the traffic kind.',
  'Go somewhere this year that you’ve only ever booked for others.',
]
