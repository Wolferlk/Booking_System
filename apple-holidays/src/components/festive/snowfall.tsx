'use client'

/**
 * FALLING SNOW — one canvas filling its positioned parent (ported from the
 * TravelQuoteGPT Christmas screen, seasonal/christmas/Snowfall.jsx).
 *
 * The flakes are generated artwork, not dots: /seasonal/xmas/snow-atlas-*.webp
 * (row 0 six ice crystals, row 1 six soft flakes, 96px cells). Three depths —
 * far soft flakes, mid crystals, a few big near crystals that turn as they fall.
 *
 * `flurry` (a counter) adds a short burst of extra snow each time it changes —
 * the "Let it snow" button in the header chip.
 *
 * Reduced motion → drawn once, still. requestAnimationFrame sleeps in hidden tabs.
 */
import { useEffect, useRef } from 'react'

const CELL = 96
const BLURRED = [1, 3, 5]
const ALL = [0, 1, 2, 3, 4, 5]

type Layer = [share: number, row: number, kinds: number[], size: [number, number], fall: [number, number], alpha: [number, number]]

const LAYERS: Record<'light' | 'dark', Layer[]> = {
  light: [
    [0.5, 1, BLURRED, [6, 11], [16, 26], [0.5, 0.75]],
    [0.32, 0, ALL, [11, 17], [24, 36], [0.75, 0.9]],
    [0.18, 0, ALL, [19, 28], [34, 50], [0.85, 1]],
  ],
  dark: [
    [0.5, 1, BLURRED, [4, 8], [14, 24], [0.35, 0.6]],
    [0.35, 0, ALL, [9, 14], [22, 32], [0.7, 0.9]],
    [0.15, 0, ALL, [15, 22], [28, 42], [0.8, 1]],
  ],
}

interface Flake {
  row: number; kind: number; s: number; x: number; y: number; vy: number
  amp: number; freq: number; phase: number; rot: number; spin: number; a: number
  /** Burst flakes are not replaced when they leave the screen. */
  temp?: boolean
}

const rand = (a: number, b: number) => a + Math.random() * (b - a)

function newFlake(w: number, h: number, layers: Layer[], anywhere: boolean, temp = false): Flake {
  let r = Math.random()
  let L = layers[layers.length - 1]
  for (const layer of layers) { if (r < layer[0]) { L = layer; break } r -= layer[0] }
  const [, row, kinds, size, fall, alpha] = L
  const s = rand(size[0], size[1])
  return {
    row,
    kind: kinds[Math.floor(Math.random() * kinds.length)],
    s,
    x: Math.random() * w,
    y: anywhere ? Math.random() * h : -s - Math.random() * (temp ? h * 0.6 : 60),
    vy: rand(fall[0], fall[1]) * (temp ? 1.6 : 1),
    amp: rand(6, 18) * (s / 20),
    freq: rand(0.25, 0.6),
    phase: Math.random() * Math.PI * 2,
    rot: Math.random() * Math.PI * 2,
    spin: row === 0 ? rand(-0.6, 0.6) : rand(-0.15, 0.15),
    a: rand(alpha[0], alpha[1]),
    temp,
  }
}

export default function Snowfall({
  tone = 'light', density = 20000, max = 80, flurry = 0, className = '',
}: {
  tone?: 'light' | 'dark'
  /** px² of area per flake (smaller = more snow) */
  density?: number
  max?: number
  flurry?: number
  className?: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const burstRef = useRef<(n: number) => void>(() => {})

  useEffect(() => {
    const canvas = ref.current
    const host = canvas?.parentElement
    if (!canvas || !host) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const layers = LAYERS[tone]
    const sheet = new Image()
    sheet.src = tone === 'dark' ? '/seasonal/xmas/snow-atlas-dark.webp' : '/seasonal/xmas/snow-atlas-light.webp'
    let ready = false
    const still = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let w = 0, h = 0, dpr = 1
    let flakes: Flake[] = []
    let raf = 0, last = 0, alive = true

    const draw = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (!ready) return
      for (const f of flakes) {
        ctx.globalAlpha = f.a
        const c = Math.cos(f.rot), s = Math.sin(f.rot)
        ctx.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * f.x, dpr * f.y)
        ctx.drawImage(sheet, f.kind * CELL, f.row * CELL, CELL, CELL, -f.s / 2, -f.s / 2, f.s, f.s)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.globalAlpha = 1
    }

    const size = () => {
      const rect = host.getBoundingClientRect()
      w = Math.max(1, Math.round(rect.width))
      h = Math.max(1, Math.round(rect.height))
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      const want = Math.min(max, Math.round((w * h) / density))
      const steady = flakes.filter(f => !f.temp)
      const temp = flakes.filter(f => f.temp)
      if (steady.length > want) steady.length = want
      while (steady.length < want) steady.push(newFlake(w, h, layers, true))
      flakes = [...steady, ...temp]
      for (const f of flakes) { if (f.x > w) f.x = Math.random() * w; if (f.y > h) f.y = Math.random() * h }
      if (still) draw()
    }

    burstRef.current = (n: number) => {
      if (still || !w) return
      for (let i = 0; i < n; i += 1) flakes.push(newFlake(w, h, layers, false, true))
    }

    const tick = (t: number) => {
      const dt = Math.min(0.05, last ? (t - last) / 1000 : 0)
      last = t
      const now = t / 1000
      for (let i = flakes.length - 1; i >= 0; i -= 1) {
        const f = flakes[i]
        f.y += f.vy * dt
        f.x += Math.sin(now * f.freq + f.phase) * f.amp * dt
        f.rot += f.spin * dt
        if (f.y - f.s > h || f.x < -40 || f.x > w + 40) {
          if (f.temp) flakes.splice(i, 1)
          else flakes[i] = newFlake(w, h, layers, false)
        }
      }
      draw()
      raf = requestAnimationFrame(tick)
    }

    sheet.onload = () => { if (!alive) return; ready = true; if (still) draw() }

    const ro = new ResizeObserver(size)
    ro.observe(host)
    size()
    if (!still) raf = requestAnimationFrame(tick)
    return () => { alive = false; cancelAnimationFrame(raf); ro.disconnect(); burstRef.current = () => {} }
  }, [tone, density, max])

  useEffect(() => {
    if (flurry > 0) burstRef.current(Math.min(260, Math.round(max * 2.2)))
  }, [flurry, max])

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 block h-full w-full ${className}`}
    />
  )
}
