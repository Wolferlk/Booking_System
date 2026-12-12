'use client'

/**
 * SANTA'S FLY-BY — the sleigh from the TravelQuoteGPT screen crosses the top
 * band of the OPS window now and then (first pass ~25 s after load, then every
 * 6–9 minutes), trailing gold stardust, alternating direction each pass.
 * "Call Santa" in the header chip sends him at once.
 *
 * A fixed layer under modals (z 45 < 50), no pointer events, one transformed
 * element per frame; the stardust is a handful of short-lived dots.
 * Reduced motion → no Santa. Hidden tab → rAF sleeps, the timer just waits.
 */
import { useEffect, useRef } from 'react'

const SPEED = 0.32 // px per ms
const FIRST_MS = 25_000
const GAP_MS: [number, number] = [6 * 60_000, 9 * 60_000]

export default function FestiveSanta({ call = 0 }: { call?: number }) {
  const layerRef = useRef<HTMLDivElement>(null)
  const santaRef = useRef<HTMLImageElement>(null)
  const flyRef = useRef<() => void>(() => {})

  useEffect(() => {
    const layer = layerRef.current
    const santa = santaRef.current
    if (!layer || !santa) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

    let raf = 0
    let timer = 0
    let flying = false
    let dir = -1 // -1: right → left first, like the TravelQuoteGPT map
    let alive = true

    const dust = (x: number, y: number) => {
      const d = document.createElement('span')
      d.className = 'ops-xmas-dust'
      const s = 3 + Math.random() * 4
      d.style.cssText = `left:${x + (Math.random() - 0.5) * 18}px;top:${y + (Math.random() - 0.5) * 12}px;width:${s}px;height:${s}px;`
      layer.appendChild(d)
      d.addEventListener('animationend', () => d.remove(), { once: true })
    }

    const fly = () => {
      if (flying || !alive) return
      flying = true
      const W = window.innerWidth
      const sw = santa.offsetWidth || 130
      const y0 = 14 + Math.random() * 30
      const x0 = dir < 0 ? W + sw : -sw
      const x1 = dir < 0 ? -sw : W + sw
      const dur = Math.abs(x1 - x0) / SPEED
      let start = 0
      let lastDust = 0
      santa.style.opacity = '1'

      const step = (t: number) => {
        if (!start) start = t
        const u = Math.min(1, (t - start) / dur)
        const x = x0 + (x1 - x0) * u
        const y = y0 + Math.sin(u * Math.PI * 4) * 7 - Math.sin(u * Math.PI) * 10
        const tilt = Math.cos(u * Math.PI * 4) * 0.05
        santa.style.transform = `translate(${x}px, ${y}px) translateX(-50%) scaleX(${dir < 0 ? -1 : 1}) rotate(${tilt}rad)`
        // Stardust streams from the back of the sleigh.
        if (t - lastDust > 45) {
          lastDust = t
          dust(x - dir * sw * 0.42, y + sw * 0.2)
        }
        if (u < 1 && alive) raf = requestAnimationFrame(step)
        else {
          santa.style.opacity = '0'
          flying = false
          dir = -dir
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
    return () => { alive = false; cancelAnimationFrame(raf); window.clearTimeout(timer); flyRef.current = () => {} }
  }, [])

  useEffect(() => { if (call > 0) flyRef.current() }, [call])

  return (
    <div ref={layerRef} aria-hidden="true" className="ops-xmas-santa-layer">
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative static art */}
      <img ref={santaRef} src="/seasonal/xmas/santa-sleigh.webp" alt="" className="ops-xmas-santa" draggable={false} />
    </div>
  )
}
