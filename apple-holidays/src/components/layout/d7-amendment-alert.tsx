'use client'

/**
 * D-7 amendment alarm — the twin of the last-minute booking alarm
 * (last-minute-alert.tsx), for bookings that CHANGED inside the last 7 days
 * before arrival (or during the tour). Server side: lib/d7-amendments.ts.
 *
 * Same behaviour on purpose, so the team reads both the same way:
 *  • a header chip with the count, on every dashboard page;
 *  • a popup with sound — the harsh alarm when the guest arrives today /
 *    tomorrow / is on tour, the soft chime further out;
 *  • closing only snoozes (shorter the nearer the guest); it comes back until
 *    somebody acknowledges ("I've got this"), which is team-wide and recorded;
 *  • a NEW change on an acknowledged booking alerts again.
 *
 * Sound and mute use the same per-browser preferences as the last-minute
 * alert (Settings → Last-minute alert), so one switch quiets both pop-ups.
 * Fails soft: a polling error never breaks the header.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSession } from 'next-auth/react'
import Link from 'next/link'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { AlertTriangle, ArrowRight, BellOff, Check, CheckCheck, Clock, FilePenLine, Loader2, Volume2, VolumeX, X } from 'lucide-react'
import { readApiResponse } from '@/lib/utils'
import { useUiPrefs, setAlertOn } from '@/lib/ui-prefs-client'
import {
  MUTE_CHOICES, isMuted, muteAlert, onAlertPrefsChange, readAlertPrefs, setAlertSound, type LastMinuteAlertPrefs,
} from '@/lib/last-minute-alert-prefs'
// Type-only, so the Prisma-backed module stays out of the client bundle.
import type { D7AmendmentFeed, D7Tier } from '@/lib/d7-amendments'

const POLL_MS = 60_000
const TICK_MS = 15_000
const SNOOZE_MS: Record<D7Tier, number> = { CRITICAL: 5 * 60_000, URGENT: 10 * 60_000, NOTICE: 20 * 60_000 }

const TIER_META: Record<D7Tier, { label: string; badge: string; band: string; glow: string; harsh: boolean }> = {
  CRITICAL: { label: 'Today / tomorrow / on tour', badge: 'bg-red-600 text-white border-red-700', band: 'bg-gradient-to-br from-rose-500 via-red-600 to-red-700', glow: 'ring-red-500/30 shadow-[0_0_60px_-12px_rgba(225,29,72,0.85)]', harsh: true },
  URGENT:   { label: '2–3 days out', badge: 'bg-orange-100 text-orange-800 border-orange-300', band: 'bg-gradient-to-br from-amber-500 via-orange-500 to-orange-600', glow: 'ring-orange-500/30 shadow-[0_0_60px_-12px_rgba(249,115,22,0.8)]', harsh: true },
  NOTICE:   { label: '4–7 days out', badge: 'bg-violet-100 text-violet-800 border-violet-300', band: 'bg-gradient-to-br from-violet-500 via-indigo-600 to-indigo-700', glow: 'ring-violet-500/30 shadow-[0_0_60px_-12px_rgba(99,102,241,0.8)]', harsh: false },
}

function fmtDate(iso: string): string {
  const d = new Date(iso)
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
}
function fmtWhen(iso: string): string {
  const d = new Date(iso)
  return isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}
function arrivalLine(days: number, onTour: boolean): string {
  if (onTour) return 'guest is on tour now'
  if (days === 0) return 'arrives today'
  if (days === 1) return 'arrives tomorrow'
  return `arrives in ${days} days`
}
const dLabel = (days: number, onTour: boolean) => (onTour ? 'ON TOUR' : `D-${Math.max(0, days)}`)

export default function D7AmendmentAlert() {
  const { data: session, status } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role
  const reduceMotion = useReducedMotion()

  const [feed, setFeed] = useState<D7AmendmentFeed | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [prefs, setPrefs] = useState<LastMinuteAlertPrefs>({ soundOn: true, muteUntil: 0 })
  const [tick, setTick] = useState(0)
  const [muteMenu, setMuteMenu] = useState(false)

  const snoozeUntilRef = useRef(0)
  const audioCtxRef = useRef<AudioContext | null>(null)
  /** Change ids already announced, so the same poll result stays quiet. */
  const announcedRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const sync = () => setPrefs(readAlertPrefs())
    sync()
    return onAlertPrefsChange(sync)
  }, [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const mutedHere = useMemo(() => isMuted(prefs), [prefs, tick])
  // My Profile → Notifications: this person's own switches. The chip always stays.
  const ui = useUiPrefs()
  const popupOff = !ui.on('d7.popup')
  const muted = mutedHere || popupOff
  const soundOn = prefs.soundOn && ui.on('d7.sound')

  const alerts = useMemo(() => feed?.alerts ?? [], [feed])
  const count = alerts.length
  const worst: D7Tier = alerts.some(a => a.tier === 'CRITICAL') ? 'CRITICAL' : alerts.some(a => a.tier === 'URGENT') ? 'URGENT' : 'NOTICE'

  const play = useCallback((harsh: boolean) => {
    if (!soundOn || muted) return
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      const ctx = audioCtxRef.current ?? (audioCtxRef.current = new AC())
      if (ctx.state === 'suspended') void ctx.resume()
      const t0 = ctx.currentTime
      // A different voice from the last-minute alarm, so the ear can tell them apart:
      // three quick pings (harsh) or a falling pair (soft).
      const notes: [number, number][] = harsh
        ? [[987.77, 0], [987.77, 0.18], [1318.5, 0.36]]
        : [[783.99, 0], [587.33, 0.18]]
      for (const [f, dt] of notes) {
        const osc = ctx.createOscillator(), gain = ctx.createGain()
        osc.type = harsh ? 'square' : 'triangle'; osc.frequency.value = f
        const t = t0 + dt
        gain.gain.setValueAtTime(0, t)
        gain.gain.linearRampToValueAtTime(harsh ? 0.18 : 0.24, t + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3)
        osc.connect(gain); gain.connect(ctx.destination)
        osc.start(t); osc.stop(t + 0.32)
      }
    } catch { /* audio blocked — the popup still shows */ }
  }, [soundOn, muted])

  useEffect(() => {
    const unlock = () => {
      try {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        const ctx = audioCtxRef.current ?? (audioCtxRef.current = new AC())
        if (ctx.state === 'suspended') void ctx.resume()
      } catch { /* nothing to unlock */ }
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    return () => window.removeEventListener('pointerdown', unlock)
  }, [])

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/bookings/d7-amendments')
      const json = await readApiResponse<D7AmendmentFeed>(res)
      if (json.success && json.data) setFeed(json.data)
    } catch { /* keep the last known state */ }
  }, [])

  useEffect(() => {
    if (status !== 'authenticated' || role === 'CLIENT') return
    load()
    const iv = setInterval(load, POLL_MS)
    return () => clearInterval(iv)
  }, [status, role, load])

  useEffect(() => {
    const iv = setInterval(() => setTick(t => t + 1), TICK_MS)
    return () => clearInterval(iv)
  }, [])

  // Open when something is outstanding and no snooze is running; a change never
  // announced before jumps the snooze. A mute suppresses the popup (chip stays).
  useEffect(() => {
    if (count === 0) { setOpen(false); return }
    if (open || !ui.ready) return
    const ids = alerts.flatMap(a => a.items.map(i => i.id))
    if (muted) { ids.forEach(id => announcedRef.current.add(id)); return }
    const freshAlerts = alerts.filter(a => a.items.some(i => !announcedRef.current.has(i.id)))
    if (Date.now() < snoozeUntilRef.current && freshAlerts.length === 0) return
    const loudest: D7Tier = freshAlerts.length
      ? (freshAlerts.some(a => a.tier === 'CRITICAL') ? 'CRITICAL' : freshAlerts.some(a => a.tier === 'URGENT') ? 'URGENT' : 'NOTICE')
      : worst
    ids.forEach(id => announcedRef.current.add(id))
    setOpen(true)
    play(TIER_META[loudest].harsh)
  }, [alerts, count, open, worst, play, muted, ui.ready, tick])

  // Count in the tab title too, like the last-minute alert, so someone working
  // in another tab still sees it. Only ever strips its OWN prefix (never restores
  // a saved title), so it cannot wipe the last-minute prefix or be wiped by it for
  // long — the 15 s tick re-applies it after a page change or the other alert.
  useEffect(() => {
    const strip = (t: string) => t.replace(/\(\d+\) ✎ D-7 amended — /g, '')
    if (count === 0) { document.title = strip(document.title); return }
    document.title = `(${count}) ✎ D-7 amended — ${strip(document.title)}`
    return () => { document.title = strip(document.title) }
  }, [count, tick])

  const snooze = useCallback(() => {
    snoozeUntilRef.current = Date.now() + SNOOZE_MS[worst]
    setMuteMenu(false)
    setOpen(false)
  }, [worst])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // The last-minute popup sits on top when both are open: Escape closes that
      // one only, so this one is still seen.
      if (document.getElementById('last-minute-alert-title')) return
      if (muteMenu) { setMuteMenu(false); return }
      snooze()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, muteMenu, snooze])

  /** Mute for `hours`, or with no argument until switched back on (shared with the last-minute alert). */
  const applyMute = useCallback((hours?: number) => {
    muteAlert(hours)
    setMuteMenu(false)
    setOpen(false)
  }, [])

  const acknowledge = useCallback(async (payload: { bookingRef?: string; all?: boolean }) => {
    setBusy(payload.all ? '__all__' : payload.bookingRef ?? null)
    setError(null)
    try {
      const res = await fetch('/api/bookings/d7-amendments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await readApiResponse<{ acknowledged: string[] }>(res)
      if (!json.success) { setError(json.error ?? 'Could not save the acknowledgement. Please try again.'); return }
      const done = new Set(json.data?.acknowledged ?? [])
      setFeed(prev => prev ? { ...prev, alerts: prev.alerts.filter(a => !done.has(a.bookingRef)) } : prev)
      void load()
    } catch {
      setError('Could not reach the server. The amendment is still unacknowledged.')
    } finally {
      setBusy(null)
    }
  }, [load])

  if (status !== 'authenticated' || role === 'CLIENT') return null

  const critical = alerts.filter(a => a.tier === 'CRITICAL').length
  const snoozeMinutes = Math.round(SNOOZE_MS[worst] / 60_000)

  return (
    <>
      {count > 0 && (
        <motion.button
          layout
          initial={reduceMotion ? false : { opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          onClick={() => { snoozeUntilRef.current = 0; setOpen(true) }}
          title={`${count} booking${count === 1 ? '' : 's'} amended inside D-7 awaiting acknowledgement${popupOff ? ' — pop-ups are off in My Profile' : muted ? ' — pop-ups muted on this browser' : ''}`}
          className={`relative flex items-center gap-1.5 pl-2 pr-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
            muted ? 'bg-slate-100 text-slate-500 border-slate-300 hover:bg-slate-200'
              : critical > 0 ? 'bg-red-600 text-white border-red-700 hover:bg-red-700'
              : 'bg-violet-100 text-violet-800 border-violet-300 hover:bg-violet-200'
          }`}
        >
          {muted ? <BellOff className="w-3.5 h-3.5" /> : <FilePenLine className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">D-7 amended</span>
          <span className={`min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center ${muted ? 'bg-slate-300/70 text-slate-700' : 'bg-white/30'}`}>
            {count}
          </span>
        </motion.button>
      )}

      {/* Drawn on <body>, not in the header: the header's `backdrop-blur` makes it
          the frame for `position: fixed`, which squeezed this popup into the
          header strip and cut its top off (QA, 2026-12-31). */}
      {feed && createPortal(
      <AnimatePresence>
        {open && count > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[74] flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 10 }}
              transition={{ type: 'spring', stiffness: 320, damping: 27 }}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="d7-amend-alert-title"
              className={`relative w-full max-w-2xl bg-white rounded-3xl overflow-hidden flex flex-col max-h-[88vh] ring-1 ${TIER_META[worst].glow}`}
            >
              <div className={`relative shrink-0 px-6 py-5 ${TIER_META[worst].band}`}>
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 shrink-0 rounded-2xl bg-white/20 flex items-center justify-center">
                    <FilePenLine className="w-5 h-5 text-white" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/70">Amendment · inside D-7</p>
                    <h2 id="d7-amend-alert-title" className="text-white font-bold text-lg leading-tight mt-0.5">
                      {count === 1 ? '1 booking changed in the last week before arrival' : `${count} bookings changed in the last week before arrival`}
                    </h2>
                    <p className="text-white/80 text-xs mt-1">
                      {critical > 0
                        ? `${critical} of them ${critical === 1 ? 'arrives' : 'arrive'} today / tomorrow or ${critical === 1 ? 'is' : 'are'} on tour. Check hotels, drivers, tickets and the agenda now.`
                        : 'Suppliers, drivers and the agenda may still be on the old version — check and update them.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      onClick={() => { setAlertSound(!soundOn); if (!soundOn) setAlertOn('d7.sound', true) }}
                      aria-label={soundOn ? 'Mute the alert sound' : 'Unmute the alert sound'}
                      title={soundOn ? 'Mute the alert sound on this browser' : 'Unmute the alert sound on this browser'}
                      className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/15 transition-colors"
                    >
                      {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                    </button>
                    <div className="relative">
                      <button
                        onClick={() => setMuteMenu(v => !v)}
                        aria-label="Mute these alerts for a while"
                        aria-expanded={muteMenu}
                        title="Stop these pop-ups for a while on this browser"
                        className={`p-1.5 rounded-lg transition-colors ${muteMenu ? 'bg-white/25 text-white' : 'text-white/70 hover:text-white hover:bg-white/15'}`}
                      >
                        <BellOff className="w-4 h-4" />
                      </button>
                      {muteMenu && (
                        <div className="absolute right-0 top-full mt-2 w-60 rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10 p-2 z-10">
                          <p className="px-2 pt-1 pb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Mute pop-ups on this browser</p>
                          {MUTE_CHOICES.map(h => (
                            <button
                              key={h}
                              onClick={() => applyMute(h)}
                              className="w-full text-left px-2 py-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
                            >
                              For {h} hour{h === 1 ? '' : 's'}
                            </button>
                          ))}
                          <button
                            onClick={() => applyMute()}
                            className="w-full text-left px-2 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 transition-colors"
                          >
                            Turn off until I switch it back on
                          </button>
                          <p className="px-2 pt-2 text-[10px] text-slate-400 leading-snug border-t border-slate-100 mt-1">
                            Only this browser, and only the pop-ups (also mutes the last-minute alert). The header count stays.
                          </p>
                        </div>
                      )}
                    </div>
                    <button
                      onClick={snooze}
                      aria-label={`Close — reminds you again in ${snoozeMinutes} minutes`}
                      title={`Close. Comes back in ${snoozeMinutes} min until somebody acknowledges.`}
                      className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/15 transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {/* How many in each group, same as the last-minute popup. */}
                <div className="mt-3 flex items-center gap-1.5 flex-wrap">
                  {(['CRITICAL', 'URGENT', 'NOTICE'] as D7Tier[]).map(t => {
                    const n = alerts.filter(a => a.tier === t).length
                    return n > 0 && (
                      <span key={t} className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-semibold text-white">
                        <span className="font-bold tabular-nums">{n}</span> {TIER_META[t].label}
                      </span>
                    )
                  })}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {alerts.map(a => {
                  const meta = TIER_META[a.tier]
                  return (
                    <div key={a.bookingRef} className="px-6 py-4 hover:bg-slate-50/70 transition-colors">
                      <div className="flex items-start gap-3">
                        <span className={`mt-0.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border shrink-0 ${meta.badge}`}>
                          {dLabel(a.daysToArrival, a.onTour)}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Link
                              href={`/dashboard/bookings/${a.bookingRef}`}
                              target="_blank"
                              rel="noopener"
                              className="font-mono font-bold text-sm text-slate-900 hover:text-brand-600"
                            >
                              {a.bookingRef}
                            </Link>
                            {a.leadName && <span className="text-xs text-slate-600 truncate">{a.leadName}</span>}
                            {a.agent && <span className="text-[11px] text-slate-400 truncate">· {a.agent}</span>}
                          </div>
                          <p className="text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {fmtDate(a.arrivalDate)} — {arrivalLine(a.daysToArrival, a.onTour)}
                          </p>
                          <ul className="space-y-1 pt-0.5">
                            {a.items.slice(0, 4).map(i => (
                              <li key={i.id} className="text-[11px] leading-snug text-slate-600">
                                <span className="font-semibold text-slate-800">{i.source}</span>
                                <span className="text-slate-400"> · {fmtWhen(i.at)}{i.by ? ` · by ${i.by}` : ''}{i.times > 1 ? ` · seen ${i.times}×` : ''}</span>
                                <div>{i.summary}</div>
                                {i.changes.length > 0 && (
                                  <div className="text-[10px] text-slate-500">
                                    {i.changes.slice(0, 4).map(c => `${c.field}: ${c.from ?? '—'} → ${c.to ?? '—'}`).join(' · ')}
                                  </div>
                                )}
                              </li>
                            ))}
                            {a.items.length > 4 && <li className="text-[10px] text-slate-400">+{a.items.length - 4} more change{a.items.length - 4 === 1 ? '' : 's'}</li>}
                          </ul>
                        </div>
                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <button
                            onClick={() => acknowledge({ bookingRef: a.bookingRef })}
                            disabled={busy !== null}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 shadow-sm"
                          >
                            {busy === a.bookingRef ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                            I&apos;ve got this
                          </button>
                          <Link
                            href={`/dashboard/bookings/${a.bookingRef}`}
                            target="_blank"
                            rel="noopener"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800"
                          >
                            Open <ArrowRight className="w-3 h-3" />
                          </Link>
                        </div>
                      </div>
                    </div>
                  )
                })}
                {feed?.truncated && (
                  <p className="px-6 py-3 text-[11px] text-slate-500">Only the nearest bookings were checked. Acknowledge these to see the rest.</p>
                )}
              </div>

              <div className="px-6 py-4 bg-white border-t border-slate-100 space-y-2">
                {error && (
                  <p className="text-[11px] text-rose-600 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" /> {error}
                  </p>
                )}
                <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2 sm:justify-between">
                  <button onClick={snooze} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-700 px-2 py-2">
                    <BellOff className="w-3.5 h-3.5" /> Remind me in {snoozeMinutes} min
                  </button>
                  <button
                    onClick={() => acknowledge({ all: true })}
                    disabled={busy !== null}
                    className="flex items-center justify-center gap-1.5 px-5 py-2.5 text-sm font-semibold text-white bg-gradient-to-br from-slate-800 to-slate-900 hover:from-slate-700 hover:to-slate-800 rounded-xl shadow-lg disabled:opacity-60"
                  >
                    {busy === '__all__' ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCheck className="w-4 h-4" />}
                    Acknowledge all {count}
                  </button>
                </div>
                <p className="text-[10px] text-slate-400">
                  Acknowledging clears this for the whole team and is recorded against your name. A new change on the
                  booking alerts again. Sound and mute follow the Last-minute alert settings on this browser.
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>,
        document.body,
      )}
    </>
  )
}
