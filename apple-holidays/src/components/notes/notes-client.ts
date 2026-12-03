'use client'

/**
 * Staff Notes — browser-side API helpers and a tiny change bus, so the header
 * icon, the popover and the /dashboard/notes board all refresh together when
 * any one of them changes a note.
 */
import type { NoteBox, NotePerson, NotesSummary, NoteView } from '@/lib/notes/note-types'

const EVENT = 'ops-notes:changed'

export function emitNotesChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(EVENT))
}

export function onNotesChanged(cb: () => void): () => void {
  window.addEventListener(EVENT, cb)
  return () => window.removeEventListener(EVENT, cb)
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success) throw new Error(json?.error ?? `Request failed (${res.status})`)
  return json.data as T
}

export const notesApi = {
  list: (box: NoteBox) => call<{ ready: boolean; notes: NoteView[] }>(`/api/notes?box=${box}`),
  summary: () => call<NotesSummary>('/api/notes/summary'),
  create: (input: Record<string, unknown>) =>
    call<NoteView>('/api/notes', { method: 'POST', body: JSON.stringify(input) }),
  act: (id: string, action: string, args: Record<string, unknown> = {}) =>
    call<NoteView | null>(`/api/notes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ action, ...args }),
    }),
}

// The staff list barely changes — fetch it once per page load.
let peopleCache: Promise<{ me: string; people: NotePerson[] }> | null = null
export function loadPeople() {
  if (!peopleCache) {
    peopleCache = call<{ me: string; people: NotePerson[] }>('/api/notes/people')
    peopleCache.catch(() => { peopleCache = null })
  }
  return peopleCache
}

/** A short two-tone chime for reminders. Silently does nothing if the browser blocks audio. */
export function playChime() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const tone = (freq: number, start: number) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + start)
      gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + 0.45)
      osc.connect(gain).connect(ctx.destination)
      osc.start(ctx.currentTime + start)
      osc.stop(ctx.currentTime + start + 0.5)
    }
    tone(880, 0)
    tone(1318.5, 0.16)
    setTimeout(() => ctx.close().catch(() => {}), 1200)
  } catch { /* audio is a nicety */ }
}
