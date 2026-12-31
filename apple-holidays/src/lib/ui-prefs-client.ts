'use client'

/**
 * Browser side of ui-prefs.ts: one store per tab, shared by the header, the
 * pop-ups, the sidebar and the profile page.
 *
 *  - Loaded once per page load; the last known copy is kept in localStorage
 *    under the person's own id, so the menu does not jump and two people on one
 *    computer never get each other's choices.
 *  - `ready` is false until either copy is known. Pop-ups wait for it, so a
 *    pop-up somebody switched off cannot flash up on a new computer. If loading
 *    fails it becomes ready with everything ON: an alarm must fail loud.
 *  - `loaded` means the server's copy is in hand. The settings screen needs it
 *    before it may save, or defaults could overwrite saved choices.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { useSession } from 'next-auth/react'
import { DEFAULT_UI_PREFS, isOn, parseUiPrefs, type UiPrefs } from '@/lib/ui-prefs'

export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

interface State {
  userId: string | null
  prefs: UiPrefs
  ready: boolean
  loaded: boolean
  loadFailed: boolean
  save: SaveState
}

const EMPTY: State = { userId: null, prefs: DEFAULT_UI_PREFS, ready: false, loaded: false, loadFailed: false, save: 'idle' }
const URL_ = '/api/profile/preferences'
const cacheKey = (id: string) => `ui-prefs:${id}`

let state: State = EMPTY
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | null = null
let dirty = false
let sending = false

function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  listeners.forEach(l => l())
}

function cache() {
  if (!state.userId) return
  try { localStorage.setItem(cacheKey(state.userId), JSON.stringify(state.prefs)) } catch { /* private mode */ }
}

async function load(userId: string) {
  set({ loadFailed: false })
  try {
    const res = await fetch(URL_, { cache: 'no-store' })
    const json = await res.json()
    if (!json?.success) throw new Error(json?.error)
    if (state.userId !== userId) return
    set({ prefs: parseUiPrefs(json.data), ready: true, loaded: true })
    cache()
  } catch {
    if (state.userId === userId) set({ ready: true, loadFailed: true })
  }
}

function ensure(userId: string) {
  if (state.userId === userId) return
  let known: UiPrefs | null = null
  try {
    const raw = localStorage.getItem(cacheKey(userId))
    if (raw) known = parseUiPrefs(raw)
  } catch { /* private mode */ }
  dirty = false
  set({ ...EMPTY, userId, prefs: known ?? DEFAULT_UI_PREFS, ready: !!known })
  void load(userId)
}

/** One request at a time, always with the newest choice, so a slow save cannot undo a later one. */
async function flush(leaving = false) {
  if (timer) { clearTimeout(timer); timer = null }
  if (!dirty || (sending && !leaving)) return
  dirty = false
  sending = true
  const userId = state.userId
  try {
    const res = await fetch(URL_, {
      method: 'PUT', keepalive: leaving,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state.prefs),
    })
    const json = await res.json().catch(() => null)
    if (!json?.success) throw new Error(json?.error)
    if (state.userId === userId && !dirty) set({ save: 'saved' })
  } catch {
    if (state.userId === userId) { dirty = true; set({ save: 'error' }) }
    sending = false
    return
  }
  sending = false
  if (dirty) void flush()
}

export function changeUiPrefs(fn: (p: UiPrefs) => UiPrefs) {
  if (!state.loaded) return
  dirty = true
  set({ prefs: parseUiPrefs(fn(state.prefs)), save: 'saving' })
  cache()
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void flush(), 600)
}

export function setAlertOn(id: string, on: boolean) {
  changeUiPrefs(p => ({ ...p, off: on ? p.off.filter(x => x !== id) : [...p.off, id] }))
}

export const retrySave = () => { set({ save: 'saving' }); void flush() }
export const retryLoad = () => { if (state.userId) void load(state.userId) }

/** For code outside React (chat callbacks). */
export const alertIsOn = (id: string) => isOn(state.prefs, id)

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => void flush(true))
  // Another tab of the same person changed something.
  window.addEventListener('storage', e => {
    if (!state.userId || e.key !== cacheKey(state.userId) || !e.newValue || dirty) return
    set({ prefs: parseUiPrefs(e.newValue), ready: true })
  })
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export function useUiPrefs() {
  const { data: session } = useSession()
  const userId = session?.user?.id ?? null
  const s = useSyncExternalStore(subscribe, () => state, () => EMPTY)
  useEffect(() => { if (userId) ensure(userId) }, [userId])
  const mine = userId && s.userId === userId ? s : EMPTY
  return {
    ...mine,
    /** Switch position (for icons and the settings screen). */
    on: (id: string) => isOn(mine.prefs, id),
    /** May interrupt right now: choices known, and not switched off. */
    may: (id: string) => mine.ready && isOn(mine.prefs, id),
  }
}
