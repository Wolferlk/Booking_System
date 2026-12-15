'use client'

/**
 * SANTA'S FLY-BY — the sleigh from the TravelQuoteGPT screen flies across the
 * whole OPS window now and then (first pass ~25 s after load, then every
 * 4–7 minutes), each pass on a different route from a shuffled deck:
 *
 *   skyline  – the classic pass along the top band
 *   swoop    – dives down into the middle of the screen and climbs back out
 *   loop     – a full loop-the-loop over the middle of the page
 *   dive     – starts small and far away, comes closer down to the bottom
 *   rainbow  – rises from the bottom edge, arcs over everything, drops back
 *   moon     – a moon fades in; Santa crosses it as a silhouette
 *   gifts    – drops three presents that tumble to the bottom
 *   zoom     – a big, fast, close fly-by across the lower half
 *
 * Gold stardust trails every pass; sometimes a "Ho ho ho!" pops out.
 * "Call Santa" in the header chip sends the next route at once.
 *
 * SOUND (santa-sound.ts, `sound` prop): stereo sleigh bells, wind, Doppler and
 * a per-route signature that follow the sleigh left↔right across the speakers.
 * Silent until the person has clicked once (browser rule) or if switched off.
 *
 * A fixed full-screen layer under modals (z 45 < 50) with no pointer events:
 * it never blocks a click. One transformed element per frame plus short-lived
 * dust/gift elements. Reduced motion → no Santa. Hidden tab → rAF sleeps, the
 * timer just waits.
 */
import { useEffect, useRef } from 'react'
import { armSantaSound, santaVoice, type SantaVoice } from './santa-sound'

const FIRST_MS = 25_000
const GAP_MS: [number, number] = [4 * 60_000, 7 * 60_000]
const ROUTES = ['skyline', 'swoop', 'loop', 'dive', 'rainbow', 'moon', 'gifts', 'zoom'] as const
type RouteName = (typeof ROUTES)[number]

type Pt = { x: number; y: number; s: number; o?: number }
type Route = {
  dir: 1 | -1
  speed: number // px per ms along the path
  at: (u: number) => Pt
  free?: boolean // may turn all the way round (the loop)
  silhouette?: boolean
  moon?: { x: number; y: number }
  gifts?: number[] // u values at which a present is dropped
  hoho?: boolean
  dustMs?: number
}

const rand = (a: number, b: number) => a + Math.random() * (b - a)

function makeRoute(name: RouteName, W: number, H: number, sw: number, dir: 1 | -1): Route {
  const L = dir > 0 ? -sw : W + sw
  const R = dir > 0 ? W + sw : -sw
  const lin = (u: number) => L + (R - L) * u
  const hoho = Math.random() < 0.3
  switch (name) {
    case 'swoop': {
      const depth = H * rand(0.38, 0.58)
      return { dir, speed: 0.38, hoho, at: u => ({ x: lin(u), y: 50 + depth * Math.sin(Math.PI * u), s: 0.9 + 0.35 * Math.sin(Math.PI * u) }) }
    }
    case 'loop': {
      const y0 = H * rand(0.3, 0.45)
      const rad = Math.max(70, Math.min(130, H * 0.16))
      return {
        dir, speed: 0.34, free: true, hoho,
        at: u => {
          const v = (u - 0.39) / 0.22
          const inLoop = v > 0 && v < 1
          const ox = inLoop ? dir * rad * Math.sin(2 * Math.PI * v) : 0
          const oy = inLoop ? -rad * (1 - Math.cos(2 * Math.PI * v)) : 0
          return { x: lin(u) + ox, y: y0 + oy + Math.sin(u * Math.PI * 3) * 14, s: 1.05 }
        },
      }
    }
    case 'dive':
      return {
        dir, speed: 0.3, hoho,
        at: u => ({ x: lin(u), y: 40 + H * 0.82 * Math.pow(u, 1.8), s: 0.5 + 0.85 * Math.pow(u, 1.3), o: 0.7 + 0.3 * u }),
      }
    case 'rainbow': {
      const a = dir > 0 ? W * 0.06 : W * 0.94
      const b = dir > 0 ? W * 0.94 : W * 0.06
      const low = H + sw * 0.6
      return { dir, speed: 0.36, hoho, at: u => ({ x: a + (b - a) * u, y: low - (H * 0.78 + sw * 0.6) * Math.sin(Math.PI * u), s: 1.1 }) }
    }
    case 'moon': {
      const mx = W * rand(0.3, 0.7)
      const my = Math.max(120, H * 0.24)
      const um = (mx - L) / (R - L)
      return {
        dir, speed: 0.2, silhouette: true, moon: { x: mx, y: my },
        at: u => ({ x: lin(u), y: my - 46 * (Math.sin(Math.PI * u) - Math.sin(Math.PI * um)), s: 0.62 }),
      }
    }
    case 'gifts': {
      const y0 = H * rand(0.16, 0.28)
      return { dir, speed: 0.3, hoho: true, gifts: [0.3, 0.5, 0.7], at: u => ({ x: lin(u), y: y0 + Math.sin(u * Math.PI * 2) * 18, s: 1 }) }
    }
    case 'zoom': {
      const y0 = H * rand(0.55, 0.72)
      return { dir, speed: 0.75, dustMs: 25, at: u => ({ x: lin(u), y: y0 - Math.sin(Math.PI * u) * 40, s: 1.6 }) }
    }
    default: {
      const y0 = 36 + rand(0, 30)
      return { dir, speed: 0.32, hoho, at: u => ({ x: lin(u), y: y0 + Math.sin(u * Math.PI * 4) * 7 - Math.sin(u * Math.PI) * 10, s: 1 }) }
    }
  }
}

const GIFT_COLORS = ['#dc2626', '#16a34a', '#2563eb', '#db2777', '#d97706']

export default function FestiveSanta({ call = 0, sound = false }: { call?: number; sound?: boolean }) {
  const layerRef = useRef<HTMLDivElement>(null)
  const santaRef = useRef<HTMLImageElement>(null)
  const flyRef = useRef<() => void>(() => {})
  const soundRef = useRef(sound)
  soundRef.current = sound

  useEffect(() => { if (sound) armSantaSound() }, [sound])

  useEffect(() => {
    const layer = layerRef.current
    const santa = santaRef.current
    if (!layer || !santa) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

    let raf = 0
    let timer = 0
    let flying = false
    let alive = true
    let deck: RouteName[] = []
    let last: RouteName | null = null
    let voice: SantaVoice | null = null

    // Shuffled deck, so every route shows up before any repeats.
    const nextRoute = (): RouteName => {
      if (!deck.length) {
        deck = [...ROUTES].sort(() => Math.random() - 0.5)
        if (deck[0] === last) deck.push(deck.shift()!)
      }
      last = deck.shift()!
      return last
    }

    const add = (cls: string, css: string) => {
      const el = document.createElement('span')
      el.className = cls
      el.style.cssText = css
      layer.appendChild(el)
      return el
    }

    const dust = (x: number, y: number, s: number) => {
      const z = (3 + Math.random() * 4) * Math.max(0.7, s)
      const d = add('ops-xmas-dust', `left:${x + (Math.random() - 0.5) * 18 * s}px;top:${y + (Math.random() - 0.5) * 12 * s}px;width:${z}px;height:${z}px;`)
      d.addEventListener('animationend', () => d.remove(), { once: true })
    }

    const dropGift = (x: number, y: number, dir: number, n: number, v: SantaVoice | null) => {
      const H = window.innerHeight
      const g = add('ops-xmas-gift', `left:0;top:0;--gift:${GIFT_COLORS[n % GIFT_COLORS.length]};`)
      const fall = H + 60 - y
      const drift = dir * rand(60, 140)
      const spin = (Math.random() < 0.5 ? -1 : 1) * rand(220, 480)
      const ms = 1100 + Math.sqrt(Math.max(fall, 0)) * 40
      v?.gift(x, x + drift, ms)
      const anim = g.animate(
        [
          { transform: `translate(${x}px, ${y}px) rotate(0deg) scale(.6)`, opacity: 0 },
          { transform: `translate(${x + drift * 0.15}px, ${y + 6}px) rotate(${spin * 0.1}deg) scale(1)`, opacity: 1, offset: 0.08 },
          { transform: `translate(${x + drift}px, ${y + fall}px) rotate(${spin}deg) scale(1)`, opacity: 1 },
        ],
        { duration: ms, easing: 'cubic-bezier(.4,0,.85,.55)', fill: 'forwards' },
      )
      anim.onfinish = () => g.remove()
    }

    const hoho = (x: number, y: number) => {
      const h = add('ops-xmas-hoho', `left:${x}px;top:${y}px;`)
      h.textContent = 'Ho ho ho!'
      h.addEventListener('animationend', () => h.remove(), { once: true })
    }

    const showMoon = (x: number, y: number) => {
      const m = document.createElement('div')
      m.className = 'ops-xmas-moon'
      m.style.left = `${x}px`
      m.style.top = `${y}px`
      layer.insertBefore(m, santa)
      requestAnimationFrame(() => m.classList.add('on'))
      return () => {
        m.classList.remove('on')
        window.setTimeout(() => m.remove(), 1200)
      }
    }

    const fly = () => {
      if (flying || !alive) return
      flying = true
      const W = window.innerWidth
      const H = window.innerHeight
      const sw = santa.offsetWidth || 132
      const dir: 1 | -1 = Math.random() < 0.5 ? -1 : 1
      const name = nextRoute()
      const route = makeRoute(name, W, H, sw, dir)

      // Duration from the real path length, so every route keeps its own pace.
      let len = 0
      let p = route.at(0)
      for (let i = 1; i <= 80; i++) {
        const q = route.at(i / 80)
        len += Math.hypot(q.x - p.x, q.y - p.y)
        p = q
      }
      const dur = Math.min(16_000, Math.max(3_500, len / route.speed))
      voice = soundRef.current ? santaVoice(name, W, H, dir, { dur, moonX: route.moon?.x }) : null

      santa.classList.toggle('is-silhouette', !!route.silhouette)
      const hideMoon = route.moon ? showMoon(route.moon.x, route.moon.y) : null
      const gifts = [...(route.gifts ?? [])]
      let saidHo = !route.hoho
      let start = 0
      let lastDust = 0
      let ang = 0
      let first = true

      const step = (t: number) => {
        if (!start) start = t
        const u = Math.min(1, (t - start) / dur)
        const pt = route.at(u)
        const a = route.at(Math.max(0, u - 0.003))
        const b = route.at(Math.min(1, u + 0.003))
        // Heading from the path: the sleigh noses up on a climb, down on a dive.
        let want = Math.atan2(dir * (b.y - a.y), dir * (b.x - a.x))
        if (!route.free) want = Math.max(-0.55, Math.min(0.55, want))
        let diff = want - ang
        diff = Math.atan2(Math.sin(diff), Math.cos(diff))
        ang = first ? want : ang + diff * 0.35
        first = false

        santa.style.opacity = String(pt.o ?? 1)
        santa.style.transform = `translate(${pt.x}px, ${pt.y}px) translate(-50%, -50%) rotate(${ang}rad) scale(${dir * pt.s}, ${pt.s})`
        if (voice && !soundRef.current) { voice.end(); voice = null }
        voice?.move(pt.x, pt.y, pt.s, pt.o ?? 1, t)

        // Stardust streams from the back of the sleigh.
        if (t - lastDust > (route.dustMs ?? 45)) {
          lastDust = t
          const back = sw * pt.s * 0.45
          dust(pt.x - Math.cos(ang) * dir * back, pt.y - Math.sin(ang) * dir * back + 6 * pt.s, pt.s)
        }
        while (gifts.length && u >= gifts[0]) {
          gifts.shift()
          if (pt.x > 0 && pt.x < W) dropGift(pt.x, pt.y + 10 * pt.s, dir, Math.floor(Math.random() * 10), voice)
        }
        if (!saidHo && u >= 0.5) {
          saidHo = true
          if (pt.x > 40 && pt.x < W - 40 && pt.y > 40 && pt.y < H - 20) { hoho(pt.x, pt.y - 34 * pt.s); voice?.hoho() }
        }

        if (u < 1 && alive) raf = requestAnimationFrame(step)
        else {
          santa.style.opacity = '0'
          voice?.end()
          voice = null
          hideMoon?.()
          flying = false
          schedule(GAP_MS[0] + Math.random() * (GAP_MS[1] - GAP_MS[0]))
        }
      }
      raf = requestAnimationFrame(step)
    }

    const schedule = (ms: number) => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        // Not worth flying past nobody: wait for the tab to be seen again.
        if (document.hidden) { schedule(30_000); return }
        fly()
      }, ms)
    }

    flyRef.current = () => { window.clearTimeout(timer); fly() }
    schedule(FIRST_MS)
    return () => { alive = false; cancelAnimationFrame(raf); window.clearTimeout(timer); voice?.end(); flyRef.current = () => {} }
  }, [])

  useEffect(() => { if (call > 0) flyRef.current() }, [call])

  return (
    <div ref={layerRef} aria-hidden="true" className="ops-xmas-santa-layer">
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative static art */}
      <img ref={santaRef} src="/seasonal/xmas/santa-sleigh.webp" alt="" className="ops-xmas-santa" draggable={false} />
    </div>
  )
}
