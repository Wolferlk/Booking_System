'use client'

/**
 * Online-time beacon for Team Performance.
 *
 * While this tab is visible and the keyboard / mouse / touch was used in the
 * last 5 minutes, tell the server once per 5-minute slot. Renders nothing.
 * If the server answers { on: false } (tracking switched off in Settings, or
 * not signed in) the beacon stops for the rest of the session.
 */
import { useEffect } from 'react'

const SLOT_MS = 5 * 60_000
const IDLE_MS = 5 * 60_000

export default function PresenceBeacon() {
  useEffect(() => {
    let lastInput = Date.now()
    let lastSlot = -1
    let stopped = false
    const touch = () => { lastInput = Date.now() }
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const
    events.forEach(e => window.addEventListener(e, touch, { passive: true }))

    const ping = async () => {
      if (stopped || document.visibilityState !== 'visible') return
      if (Date.now() - lastInput > IDLE_MS) return
      const slot = Math.floor(Date.now() / SLOT_MS)
      if (slot === lastSlot) return
      lastSlot = slot
      try {
        const res = await fetch('/api/team-performance/presence', { method: 'POST', keepalive: true })
        const j = await res.json().catch(() => ({ on: true }))
        if (j?.on === false) stopped = true
      } catch { /* offline — try next slot */ }
    }

    const first = setTimeout(ping, 20_000)
    const timer = setInterval(ping, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') { touch(); void ping() } }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      events.forEach(e => window.removeEventListener(e, touch))
    }
  }, [])
  return null
}
