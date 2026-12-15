'use client'

/**
 * FESTIVE THEME — the Christmas dressing for the OPS shell.
 *
 * Reads the admin switch (/api/festive-theme, Settings → Festive Theme,
 * DEFAULT OFF) and, only when it is on and in season, puts `ops-xmas` and
 * `data-xmas-scene` on <html>; festive.css keys everything off those, so with
 * the class gone the OPS screens are exactly the everyday ones.
 *
 * Decoration never covers data: the page snow is a fixed canvas at z-index -1
 * (it shows in the gaps between cards, never on them), the sidebar art sits
 * under its links, the header lights hang in the header's empty edge, and
 * nothing takes a pointer event. Each person can hide it for themselves from
 * the header chip (localStorage), whatever the admin switch says.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  DEFAULT_FESTIVE_THEME, SNOW_DENSITY, festiveActive, resolveScene,
  type FestiveScene, type FestiveTheme,
} from '@/lib/festive-theme'
import Snowfall from './snowfall'
import FestiveSanta from './festive-santa'
import './festive.css'

const CACHE_KEY = 'ops-festive-theme'
const MUTE_KEY = 'ops-festive-mute'
const SOUND_KEY = 'ops-festive-sound'
/** Settings card → every open festive layer in this tab, instantly. */
export const FESTIVE_UPDATE_EVENT = 'ops-festive-update'
const POLL_MS = 5 * 60_000

interface FestiveCtx {
  /** The admin switch says on, and it is in season. */
  active: boolean
  /** active, and this person has not hidden it. Render decorations on this. */
  on: boolean
  theme: FestiveTheme
  scene: FestiveScene
  muted: boolean
  setMuted: (m: boolean) => void
  flurry: number
  letItSnow: () => void
  santaCall: number
  callSanta: () => void
  /** This person's own Santa sound switch (on unless they turned it off). */
  sound: boolean
  setSound: (s: boolean) => void
}

const OFF: FestiveCtx = {
  active: false, on: false, theme: DEFAULT_FESTIVE_THEME, scene: 'pine', muted: false,
  setMuted: () => {}, flurry: 0, letItSnow: () => {}, santaCall: 0, callSanta: () => {},
  sound: true, setSound: () => {},
}

const Ctx = createContext<FestiveCtx>(OFF)

/** Safe anywhere: outside the provider it simply reports "off". */
export const useFestive = () => useContext(Ctx)

export function FestiveProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<FestiveTheme>(DEFAULT_FESTIVE_THEME)
  const [muted, setMutedState] = useState(false)
  const [flurry, setFlurry] = useState(0)
  const [santaCall, setSantaCall] = useState(0)
  const [sound, setSoundState] = useState(true)
  const [now, setNow] = useState(() => new Date())

  // Last known switch first (no flash on the next page load), then the server.
  useEffect(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY)
      if (cached) setTheme({ ...DEFAULT_FESTIVE_THEME, ...JSON.parse(cached) })
      setMutedState(localStorage.getItem(MUTE_KEY) === '1')
      setSoundState(localStorage.getItem(SOUND_KEY) !== '0')
    } catch { /* private mode etc. */ }

    let stop = false
    const load = () => {
      fetch('/api/festive-theme', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(j => {
          if (stop || !j?.success || !j.data) return
          setTheme(j.data)
          try { localStorage.setItem(CACHE_KEY, JSON.stringify(j.data)) } catch { /* ignore */ }
        })
        .catch(() => { /* offline → keep what we have */ })
      setNow(new Date())
    }
    load()
    const iv = window.setInterval(load, POLL_MS)
    const onUpdate = (e: Event) => {
      const t = (e as CustomEvent<FestiveTheme>).detail
      if (!t) return
      setTheme(t)
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(t)) } catch { /* ignore */ }
    }
    window.addEventListener(FESTIVE_UPDATE_EVENT, onUpdate)
    return () => { stop = true; window.clearInterval(iv); window.removeEventListener(FESTIVE_UPDATE_EVENT, onUpdate) }
  }, [])

  const setMuted = useCallback((m: boolean) => {
    setMutedState(m)
    try { localStorage.setItem(MUTE_KEY, m ? '1' : '0') } catch { /* ignore */ }
  }, [])

  const setSound = useCallback((v: boolean) => {
    setSoundState(v)
    try { localStorage.setItem(SOUND_KEY, v ? '1' : '0') } catch { /* ignore */ }
  }, [])

  const active = festiveActive(theme, now)
  const on = active && !muted
  const scene = resolveScene(theme.scene, now)

  // The one switch the stylesheet listens to.
  useEffect(() => {
    const root = document.documentElement
    if (on) {
      root.classList.add('ops-xmas')
      root.dataset.xmasScene = scene
    } else {
      root.classList.remove('ops-xmas')
      delete root.dataset.xmasScene
    }
    return () => { root.classList.remove('ops-xmas'); delete root.dataset.xmasScene }
  }, [on, scene])

  const value = useMemo<FestiveCtx>(() => ({
    active, on, theme, scene, muted, setMuted,
    flurry, letItSnow: () => setFlurry(n => n + 1),
    santaCall, callSanta: () => setSantaCall(n => n + 1),
    sound, setSound,
  }), [active, on, theme, scene, muted, setMuted, flurry, santaCall, sound, setSound])

  const snow = theme.snow !== 'off' ? SNOW_DENSITY[theme.snow] : null

  return (
    <Ctx.Provider value={value}>
      {children}
      {on && (
        <>
          {/* Behind everything (z -1): only seen in the gaps between cards. */}
          <div aria-hidden="true" className="ops-xmas-pagesnow">
            <span className="ops-xmas-pageglow" />
            {snow
              ? <Snowfall tone="light" density={snow.page[0]} max={snow.page[1]} flurry={flurry} />
              // Snow switched off: no steady snow, but "Let it snow" still works.
              : flurry > 0 && <Snowfall tone="light" density={1e12} max={60} flurry={flurry} />}
          </div>
          {theme.santa && <FestiveSanta call={santaCall} sound={theme.santaSound && sound} />}
        </>
      )}
    </Ctx.Provider>
  )
}
