'use client'

/**
 * "SIC pickup by hotel" — the booking's hotel stays as a row of cards on the
 * agenda page (QA #24, lib/no-sic-stays.ts). One tap marks a stay "No SIC
 * pickup": its agenda lines stop offering SIC Tour / SIC Transfer, the lines
 * already booked as SIC are counted, and one button switches them to the
 * private alternative in the draft (the operator still presses Save).
 * Hovering a card lights up that stay's agenda lines below.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { BusFront, Ban, Check, CalendarDays, Loader2, Repeat2, X, Info } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { formatDate } from '@/lib/utils'
import { mergeMarks } from '@/lib/agenda-settings'
import {
  isSicPickupType, noSicSwapFor, orphanMarks, stayKeyOf, staysForRow,
  type MovementLike, type NoSicStayMark, type StayLike,
} from '@/lib/no-sic-stays'

// ─── data hook ───────────────────────────────────────────────────────────────

export function useNoSicStays(bookingRef: string | undefined) {
  const [manual, setMarks] = useState<NoSicStayMark[]>([])
  /** Stays at a hotel on the Agenda Settings no-SIC list (only while that rule is ON). */
  const [listMarks, setListMarks] = useState<NoSicStayMark[]>([])
  const [version, setVersion] = useState(0)
  const [canMark, setCanMark] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  useEffect(() => {
    if (!bookingRef) return
    let alive = true
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/no-sic-stays`)
      .then(r => r.json())
      .then(json => {
        if (!alive || !json.success) return
        setMarks(Array.isArray(json.data?.marks) ? json.data.marks : [])
        setListMarks(Array.isArray(json.data?.listMarks) ? json.data.listMarks : [])
        setCanMark(!!json.data?.canMark)
      })
      .catch(() => { /* nothing hidden — every SIC option stays on offer */ })
    return () => { alive = false }
  }, [bookingRef, version])

  /** Agenda Settings were saved. */
  const reload = useCallback(() => setVersion(v => v + 1), [])
  const marks = useMemo(() => mergeMarks(manual, listMarks), [manual, listMarks])

  const save = useCallback(async (key: string, body: Record<string, unknown>) => {
    if (!bookingRef) return false
    setBusyKey(key)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/no-sic-stays`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        toast.error(json.error || 'Could not save — nothing was changed')
        return false
      }
      setMarks(Array.isArray(json.data?.marks) ? json.data.marks : [])
      return true
    } catch {
      toast.error('Could not reach the server — nothing was changed')
      return false
    } finally {
      setBusyKey(null)
    }
  }, [bookingRef])

  const mark = useCallback((stay: StayLike, note = '') =>
    save(stayKeyOf(stay), { hotel: stay.hotel, checkIn: String(stay.checkIn).slice(0, 10), noSic: true, note }), [save])
  const clear = useCallback((key: string) => save(key, { key, noSic: false }), [save])

  return { marks, canMark, busyKey, mark, clear, reload }
}

export type NoSicStaysState = ReturnType<typeof useNoSicStays>

// ─── panel ───────────────────────────────────────────────────────────────────

interface Row extends MovementLike { serviceType: string }

interface Props<S extends StayLike> {
  stays: S[]
  items: Row[]
  state: NoSicStaysState
  /** Lights up the hovered stay's agenda lines (null = none). */
  onHover: (stayKey: string | null) => void
  /** Switch this stay's SIC lines to the private alternative, in the draft. */
  onSwitch: (stayKey: string) => void
}

export default function NoSicStaysPanel<S extends StayLike>({ stays, items, state, onHover, onSwitch }: Props<S>) {
  const { marks, canMark, busyKey, mark, clear } = state
  const [noteFor, setNoteFor] = useState<string | null>(null)
  const [noteText, setNoteText] = useState('')
  const [open, setOpen] = useState<boolean | null>(null)

  const byKey = useMemo(() => new Map(marks.map(m => [m.key, m])), [marks])
  const orphans = useMemo(() => orphanMarks(marks.filter(m => !m.fromList), stays), [marks, stays])

  /** Per stay: its agenda lines, and the ones still booked as SIC. */
  const stats = useMemo(() => {
    const out = new Map<string, { lines: number; sic: number; swappable: number }>()
    for (const s of stays) out.set(stayKeyOf(s), { lines: 0, sic: 0, swappable: 0 })
    for (const it of items) {
      for (const s of staysForRow(it, stays)) {
        const st = out.get(stayKeyOf(s))
        if (!st) continue
        st.lines++
        if (isSicPickupType(it.serviceType)) {
          st.sic++
          if (noSicSwapFor(it.serviceType)) st.swappable++
        }
      }
    }
    return out
  }, [items, stays])

  const markedCount = stays.filter(s => byKey.has(stayKeyOf(s))).length
  const toFix = stays.reduce((n, s) => n + (byKey.has(stayKeyOf(s)) ? stats.get(stayKeyOf(s))?.sic ?? 0 : 0), 0)
  // Open by default when something is marked or needs attention; folded otherwise.
  const expanded = open ?? (markedCount > 0 || orphans.length > 0)

  if (!stays.length) return null

  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center flex-shrink-0">
            <BusFront className="w-4 h-4" />
          </span>
          <div className="text-left min-w-0">
            <p className="text-sm font-semibold text-slate-800">SIC pickup by hotel</p>
            <p className="text-[11px] text-slate-500 truncate">
              Mark a stay where the shared coach does not stop. Its agenda lines then offer private options only.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {markedCount > 0 ? (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
              {markedCount} of {stays.length} stay{stays.length === 1 ? '' : 's'}: no SIC
            </span>
          ) : (
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              SIC at every hotel
            </span>
          )}
          {toFix > 0 && (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 animate-pulse">
              {toFix} line{toFix === 1 ? '' : 's'} to change
            </span>
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-slate-100 px-4 py-3 space-y-3">
          {/* The trip's stays, in order, as a timeline of cards. */}
          <div className="flex gap-3 overflow-x-auto pb-1">
            {stays.map((s, idx) => {
              const key = stayKeyOf(s)
              const m = byKey.get(key)
              const st = stats.get(key) ?? { lines: 0, sic: 0, swappable: 0 }
              const busy = busyKey === key
              const nights = Math.max(0, Math.round((Date.parse(String(s.checkOut).slice(0, 10)) - Date.parse(String(s.checkIn).slice(0, 10))) / 86_400_000))
              return (
                <div key={key + idx} className="flex items-stretch">
                  {idx > 0 && <div className="w-3 self-center border-t-2 border-dashed border-slate-200 -ml-3 mr-0" aria-hidden />}
                  <div
                    onMouseEnter={() => onHover(key)}
                    onMouseLeave={() => onHover(null)}
                    className={`w-64 flex-shrink-0 rounded-xl border p-3 transition-all ${
                      m
                        ? 'border-rose-300 bg-gradient-to-br from-rose-50 to-white shadow-sm'
                        : 'border-slate-200 bg-white hover:border-sky-300 hover:shadow-sm'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate" title={s.hotel}>{s.hotel}</p>
                        <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                          <CalendarDays className="w-3 h-3" />
                          {formatDate(s.checkIn)} → {formatDate(s.checkOut)} · {nights}N{s.city ? ` · ${s.city}` : ''}
                        </p>
                      </div>
                      <span className={`relative w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${m ? 'bg-rose-100 text-rose-600' : 'bg-emerald-50 text-emerald-600'}`}>
                        <BusFront className="w-4 h-4" />
                        {m && <Ban className="w-8 h-8 absolute inset-0 text-rose-500/80" strokeWidth={1.5} />}
                      </span>
                    </div>

                    {/* Two-way switch: SIC available / No SIC pickup */}
                    <div className="mt-2.5 grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                      <button
                        type="button"
                        disabled={!canMark || busy || !m || m.fromList}
                        title={m?.fromList ? 'This hotel is on the no-SIC list in Agenda settings (gear at the top)' : undefined}
                        onClick={() => m && void clear(key).then(ok => ok && toast.success(`${s.hotel}: SIC options are back on its agenda lines`))}
                        className={`flex items-center justify-center gap-1 rounded-md py-1 transition-colors ${
                          !m ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                        } disabled:cursor-default`}
                      >
                        <Check className="w-3 h-3" /> SIC available
                      </button>
                      <button
                        type="button"
                        disabled={!canMark || busy || !!m}
                        onClick={() => {
                          void mark(s).then(ok => {
                            if (!ok) return
                            toast.success(`${s.hotel}: no SIC pickup`, {
                              description: st.sic
                                ? `${st.sic} line${st.sic === 1 ? ' is' : 's are'} still booked as SIC, use "Switch to private"`
                                : 'SIC Tour and SIC Transfer are no longer offered on its agenda lines',
                            })
                            setNoteFor(key); setNoteText('')
                          })
                        }}
                        className={`flex items-center justify-center gap-1 rounded-md py-1 transition-colors ${
                          m ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-500 hover:text-rose-600'
                        } disabled:cursor-default`}
                      >
                        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Ban className="w-3 h-3" />} No SIC pickup
                      </button>
                    </div>

                    {/* What it means for this stay's lines */}
                    <div className="mt-2 text-[11px] text-slate-500 flex items-center justify-between gap-2">
                      <span>{st.lines} agenda line{st.lines === 1 ? '' : 's'}{st.sic ? ` · ${st.sic} SIC` : ''}</span>
                      {m && st.swappable > 0 && canMark && (
                        <button
                          type="button"
                          onClick={() => onSwitch(key)}
                          className="inline-flex items-center gap-1 font-semibold text-amber-700 hover:text-amber-900"
                          title="SIC Tour → Private Transfer + SIC Tour, SIC Transfer → Private Transfer (draft, then Save)"
                        >
                          <Repeat2 className="w-3 h-3" /> Switch {st.swappable} to private
                        </button>
                      )}
                    </div>

                    {m && (
                      noteFor === key && canMark ? (
                        <form
                          className="mt-2 flex gap-1"
                          onSubmit={e => {
                            e.preventDefault()
                            void mark(s, noteText).then(ok => ok && setNoteFor(null))
                          }}
                        >
                          <input
                            autoFocus
                            value={noteText}
                            onChange={e => setNoteText(e.target.value)}
                            placeholder="Why? e.g. outside the pickup zone"
                            className="form-input text-[11px] py-1 flex-1"
                            maxLength={300}
                          />
                          <button type="submit" className="text-[11px] font-semibold text-rose-700 px-1.5">Save</button>
                          <button type="button" onClick={() => setNoteFor(null)} className="text-slate-400 px-1"><X className="w-3 h-3" /></button>
                        </form>
                      ) : (
                        <p className="mt-2 text-[10px] text-slate-400 leading-snug">
                          {m.note && <span className="block text-rose-700 italic">“{m.note}”</span>}
                          {m.fromList ? `From Agenda settings${m.by ? `, added by ${m.by}` : ''}` : m.by ? `Marked by ${m.by}` : 'Marked'}{m.at ? ` · ${formatDate(m.at)}` : ''}
                          {canMark && !m.fromList && (
                            <button type="button" onClick={() => { setNoteFor(key); setNoteText(m.note) }} className="ml-1.5 text-slate-500 underline-offset-2 hover:underline">
                              {m.note ? 'edit reason' : 'add reason'}
                            </button>
                          )}
                        </p>
                      )
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Marks whose stay an amendment changed (other hotel or check-in). */}
          {orphans.map(o => (
            <div key={o.key} className="flex items-center justify-between gap-2 text-[11px] rounded-lg bg-slate-50 border border-dashed border-slate-300 px-3 py-1.5 text-slate-500">
              <span className="flex items-center gap-1.5">
                <Info className="w-3 h-3" />
                Earlier mark: {o.hotel} (check-in {formatDate(o.checkIn)}). That stay is no longer on the booking, so it hides nothing.
              </span>
              {canMark && (
                <button type="button" onClick={() => void clear(o.key)} className="font-semibold text-slate-600 hover:text-slate-900">Clear</button>
              )}
            </div>
          ))}

          {!canMark && (
            <p className="text-[11px] text-slate-400">Only roles that can edit the agenda can change these marks.</p>
          )}
        </div>
      )}
    </Card>
  )
}
