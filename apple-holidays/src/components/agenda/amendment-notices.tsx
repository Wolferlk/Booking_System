'use client'

/**
 * "Amended after agenda confirm" — the loud surfaces, all fed by
 * GET /api/agenda-amendments (lib/agenda-amendment-alert.ts):
 *
 *   <AmendmentPopup>        Agenda Confirmation desk: a popup on arrival while
 *                           anything is un-acknowledged ("Remind me later" =
 *                           15 min; a NEW amendment brings it back at once).
 *   <AmendmentSideNotices>  Agenda Confirmation desk: a stack of cards on the
 *                           right edge, one per un-acknowledged booking.
 *                           Popup + cards also show on EVERY other dashboard
 *                           page (components/layout/amendment-global-notices.tsx,
 *                           2026-12-18); there "Open" goes to the desk.
 *   <AmendmentPoster>       All Bookings: a poster across the top listing every
 *                           confirmed booking that needs updating. Test bookings
 *                           are left out; its "Show tests" switch (off by
 *                           default, kept per browser) brings them in here only.
 *
 * Acknowledge everywhere = POST /api/bookings/[ref]/agenda/confirm {action:'ack'}.
 * After that the booking leaves the popup and the side stack, and moves to the
 * "update" column of the poster until it is done or the agenda is re-confirmed.
 */
import { useUiPrefs } from '@/lib/ui-prefs-client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  AlertTriangle, ArrowRight, BellRing, CheckCheck, ChevronDown, ChevronUp, CloudDownload, Eye, FlaskConical, Lock,
  RefreshCw, X,
} from 'lucide-react'
import type { AmendFeedItem, AmendFeedPayload } from '@/lib/agenda-amendments-shared'

const POLL_MS = 60_000

// ─── data ────────────────────────────────────────────────────────────────────

export function useAmendmentFeed(includeTests = false) {
  const [data, setData] = useState<AmendFeedPayload>({ items: [], canAck: false })
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  // Only the newest request may set the list, so a slow answer from before the
  // tests switch was flipped cannot overwrite the new one.
  const latest = useRef(0)
  const load = useCallback(async () => {
    const mine = ++latest.current
    try {
      const res = await fetch(`/api/agenda-amendments${includeTests ? '?tests=include' : ''}`, { cache: 'no-store' })
      const json = await res.json()
      if (json?.success && mine === latest.current) setData(json.data as AmendFeedPayload)
    } catch { /* quiet — the next poll tries again */ } finally { setLoaded(true) }
  }, [includeTests])

  useEffect(() => {
    void load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, POLL_MS)
    const onChange = () => { void load() }
    window.addEventListener('ops:amendments-changed', onChange)
    return () => { clearInterval(t); window.removeEventListener('ops:amendments-changed', onChange) }
  }, [load])

  const ack = useCallback(async (ref: string) => {
    setBusy(ref)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(ref)}/agenda/confirm`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ack' }),
      })
      const json = await res.json()
      if (!json?.success) throw new Error(json?.error || 'Could not acknowledge')
      toast.success(`${ref} acknowledged`, { description: 'Next: update the booking / agenda from the booking page or the Movement Chart.' })
      window.dispatchEvent(new CustomEvent('ops:amendments-changed'))
      await load()
      return true
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not acknowledge')
      return false
    } finally {
      setBusy(null)
    }
  }, [load])

  const fresh = useMemo(() => data.items.filter(i => i.fresh > 0), [data.items])
  const toUpdate = useMemo(() => data.items.filter(i => i.fresh === 0), [data.items])
  return { ...data, fresh, toUpdate, loaded, busy, ack, reload: load }
}

export type AmendmentFeed = ReturnType<typeof useAmendmentFeed>

// ─── bits ────────────────────────────────────────────────────────────────────

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} d ago`
}
const shortDate = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })

function DBadge({ d }: { d: number }) {
  const cls = d < 0 ? 'bg-violet-600 text-white'
    : d <= 1 ? 'bg-rose-600 text-white'
    : d <= 3 ? 'bg-orange-500 text-white'
    : d <= 7 ? 'bg-amber-400 text-amber-950'
    : 'bg-slate-200 text-slate-700'
  return (
    <span className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10px] font-black tabular-nums ${cls}`}>
      {d < 0 ? 'ON TOUR' : d === 0 ? 'TODAY' : `D-${d}`}
    </span>
  )
}

function Changes({ item, max = 3 }: { item: AmendFeedItem; max?: number }) {
  const list = item.latest.changes.slice(0, max)
  if (!list.length) return null
  return (
    <div className="mt-1 space-y-0.5 text-[10.5px] text-slate-600">
      {list.map((c, i) => (
        <div key={i} className="truncate">
          <span className="text-slate-400">{c.field}:</span>{' '}
          <span className="text-slate-400 line-through">{c.from || '—'}</span>{' '}
          <ArrowRight className="inline h-2.5 w-2.5 text-slate-400" />{' '}
          <span className="font-semibold text-slate-800">{c.to || '—'}</span>
        </div>
      ))}
    </div>
  )
}

// ─── popup (desk) ────────────────────────────────────────────────────────────

const SNOOZE_KEY = 'amend-popup-snooze:v1'
const SNOOZE_MS = 15 * 60_000

export function AmendmentPopup({ feed, onOpen }: { feed: AmendmentFeed; onOpen: (ref: string) => void }) {
  const [shown, setShown] = useState(false)
  const lastIds = useRef<string>('')
  // Own choice in My Profile; the desk's list and side cards are separate.
  const allowed = useUiPrefs().may('agendaAmended.popup')

  useEffect(() => {
    if (!feed.loaded) return
    const ids = feed.fresh.map(i => i.latest.id).sort().join(',')
    if (!feed.fresh.length) { setShown(false); lastIds.current = ids; return }
    let snooze: { until: number; ids: string[] } | null = null
    try { snooze = JSON.parse(sessionStorage.getItem(SNOOZE_KEY) || 'null') } catch { /* none */ }
    const somethingNew = feed.fresh.some(i => !snooze?.ids.includes(i.latest.id))
    if (!snooze || Date.now() > snooze.until || somethingNew) {
      if (ids !== lastIds.current || !shown) setShown(true)
    }
    lastIds.current = ids
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed.loaded, feed.fresh])

  function later() {
    try {
      sessionStorage.setItem(SNOOZE_KEY, JSON.stringify({ until: Date.now() + SNOOZE_MS, ids: feed.fresh.map(i => i.latest.id) }))
    } catch { /* ignore */ }
    setShown(false)
  }

  if (!allowed || !shown || !feed.fresh.length) return null
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-amber-200">
        <div className="relative overflow-hidden bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 px-6 py-5 text-white">
          <div className="absolute -right-6 -top-6 h-28 w-28 rounded-full bg-white/10" />
          <div className="absolute -right-2 top-10 h-16 w-16 rounded-full bg-white/10" />
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white/20 ring-1 ring-white/40">
              <BellRing className="h-6 w-6 animate-[wiggle_1s_ease-in-out_infinite]" />
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-white/80">Confirmed agendas · booking amended</p>
              <h2 className="text-xl font-black leading-tight">
                {feed.fresh.length} booking{feed.fresh.length === 1 ? '' : 's'} changed after the agenda was confirmed
              </h2>
            </div>
          </div>
          <p className="mt-2 text-[12.5px] text-white/90">
            The locked agendas were <b>not</b> updated automatically. Acknowledge each one, then update the booking / agenda.
          </p>
        </div>

        <ul className="max-h-[50vh] divide-y divide-slate-100 overflow-y-auto">
          {feed.fresh.map(i => (
            <li key={i.bookingRef} className="flex items-start gap-3 px-5 py-3 hover:bg-amber-50/50">
              <DBadge d={i.dMinus} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 text-sm">
                  <span className="font-black text-slate-900">{i.bookingRef}</span>
                  <span className="truncate text-slate-600">{i.guest ?? '—'}</span>
                  <span className="text-[11px] text-slate-400">{shortDate(i.arrival)} → {shortDate(i.departure)}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-800">{i.latest.source}</span>
                  <span className="font-medium text-slate-800">{i.latest.summary}</span>
                </div>
                <Changes item={i} />
                <p className="mt-1 text-[10px] text-slate-400">
                  <Lock className="mr-0.5 inline h-3 w-3" />Confirmed by {i.confirmedBy ?? 'Travel Experience'} · changed {ago(i.latest.lastAt)}
                  {i.fresh > 1 ? ` · ${i.fresh} changes` : ''}
                  {i.asPending && <span className="ml-1 font-semibold text-rose-600">· Apple System update waiting</span>}
                </p>
              </div>
              <div className="flex shrink-0 flex-col gap-1.5">
                {feed.canAck && (
                  <button type="button" disabled={feed.busy === i.bookingRef} onClick={() => void feed.ack(i.bookingRef)}
                    className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-amber-700 disabled:opacity-50">
                    <Eye className="h-3 w-3" />{feed.busy === i.bookingRef ? '…' : 'Acknowledge'}
                  </button>
                )}
                <button type="button" onClick={() => { onOpen(i.bookingRef); later() }}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
                  Open <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">
          <p className="text-[11px] text-slate-500">
            {feed.canAck ? 'This comes back until every booking is acknowledged.' : 'Travel Experience acknowledges these — you can open them to look.'}
          </p>
          <button type="button" onClick={later}
            className="rounded-full border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
            Remind me in 15 min
          </button>
        </div>
      </div>
      <style>{`@keyframes wiggle{0%,100%{transform:rotate(0)}20%{transform:rotate(-14deg)}40%{transform:rotate(12deg)}60%{transform:rotate(-8deg)}80%{transform:rotate(5deg)}}`}</style>
    </div>
  )
}

// ─── side notifications (desk) ───────────────────────────────────────────────

export function AmendmentSideNotices({ feed, onOpen }: { feed: AmendmentFeed; onOpen: (ref: string) => void }) {
  const [collapsed, setCollapsed] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const seen = useRef<Set<string> | null>(null)
  const [arriving, setArriving] = useState<Set<string>>(new Set())

  // A booking that turns up while the page is open slides in with a flash.
  useEffect(() => {
    if (!feed.loaded) return
    const now = new Set(feed.fresh.map(i => i.latest.id))
    if (seen.current) {
      const added = Array.from(now).filter(id => !seen.current!.has(id))
      if (added.length) {
        setCollapsed(false)
        setArriving(new Set(added))
        const t = setTimeout(() => setArriving(new Set()), 4000)
        seen.current = now
        return () => clearTimeout(t)
      }
    }
    seen.current = now
  }, [feed.loaded, feed.fresh])

  if (!feed.fresh.length) return null

  if (collapsed) {
    return (
      <button type="button" onClick={() => setCollapsed(false)}
        className="fixed right-4 top-16 z-[60] inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-amber-500 to-rose-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-rose-200 ring-2 ring-white hover:brightness-105">
        <span className="relative flex h-2.5 w-2.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-white" />
        </span>
        {feed.fresh.length} amended after confirm — not acknowledged
      </button>
    )
  }

  const list = showAll ? feed.fresh : feed.fresh.slice(0, 3)
  return (
    <div className="fixed right-4 top-16 z-[60] flex max-h-[calc(100vh-5rem)] w-[340px] flex-col gap-2 overflow-y-auto pb-2">
      <div className="flex items-center justify-between rounded-xl bg-slate-900/90 px-3 py-1.5 text-[11px] font-semibold text-white shadow-lg backdrop-blur">
        <span className="inline-flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
          {feed.fresh.length} amended after agenda confirm
        </span>
        <button type="button" onClick={() => setCollapsed(true)} title="Minimise — the pill stays until they are acknowledged"
          className="rounded p-0.5 text-white/70 hover:bg-white/10 hover:text-white"><X className="h-3.5 w-3.5" /></button>
      </div>
      {list.map(i => (
        <div key={i.bookingRef}
          className={`overflow-hidden rounded-xl border bg-white shadow-xl transition-all duration-500 ${
            arriving.has(i.latest.id) ? 'translate-x-0 border-rose-400 ring-4 ring-rose-200' : 'border-amber-200'
          } animate-[slidein_.45s_ease-out]`}>
          <div className="flex">
            <div className="w-1.5 shrink-0 bg-gradient-to-b from-amber-400 to-rose-500" />
            <div className="min-w-0 flex-1 p-3">
              <div className="flex items-center gap-2">
                <DBadge d={i.dMinus} />
                <span className="text-sm font-black text-slate-900">{i.bookingRef}</span>
                <span className="ml-auto text-[10px] text-slate-400">{ago(i.latest.lastAt)}</span>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-slate-500">{i.guest ?? '—'} · confirmed by {i.confirmedBy ?? 'TE'}</p>
              <p className="mt-1 line-clamp-2 text-[11.5px] font-medium text-slate-800">
                <span className="mr-1 rounded bg-amber-100 px-1 py-px text-[9.5px] font-bold text-amber-800">{i.latest.source}</span>
                {i.latest.summary}
              </p>
              <div className="mt-2 flex items-center gap-1.5">
                {feed.canAck && (
                  <button type="button" disabled={feed.busy === i.bookingRef} onClick={() => void feed.ack(i.bookingRef)}
                    className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-amber-700 disabled:opacity-50">
                    <Eye className="h-3 w-3" />{feed.busy === i.bookingRef ? '…' : 'Acknowledge'}
                  </button>
                )}
                <button type="button" onClick={() => onOpen(i.bookingRef)}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-2.5 py-1 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-50">
                  Open <ArrowRight className="h-3 w-3" />
                </button>
                {i.asPending && <span className="ml-auto inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-600"><CloudDownload className="h-3 w-3" />AS waiting</span>}
              </div>
            </div>
          </div>
        </div>
      ))}
      {feed.fresh.length > 3 && (
        <button type="button" onClick={() => setShowAll(v => !v)}
          className="self-end rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-slate-600 shadow ring-1 ring-slate-200 hover:bg-slate-50">
          {showAll ? 'Show fewer' : `+${feed.fresh.length - 3} more`}
        </button>
      )}
      <style>{`@keyframes slidein{from{opacity:0;transform:translateX(40px)}to{opacity:1;transform:translateX(0)}}`}</style>
    </div>
  )
}

// ─── poster (All Bookings) ───────────────────────────────────────────────────

const POSTER_KEY = 'amend-poster-folded:v1'
const POSTER_TESTS_KEY = 'amend-poster-tests:v1'

/** Show / hide test bookings in the poster. `plain` = on the light bar, not the coloured header. */
function TestsSwitch({ on, count, onChange, plain }: { on: boolean; count: number; onChange: (v: boolean) => void; plain?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)}
      title={on ? 'Test bookings are shown in this notice. Switch off to hide them.' : 'Test bookings are hidden from this notice. Switch on to show them.'}
      className={`inline-flex h-8 items-center gap-2 rounded-lg px-2.5 text-[11px] font-bold ring-1 ${plain
        ? 'bg-white text-violet-700 ring-violet-200 hover:bg-violet-50'
        : 'bg-white/15 text-white ring-white/30 hover:bg-white/25'}`}>
      <FlaskConical className="h-3.5 w-3.5" />
      Show tests ({count})
      <span className={`relative h-4 w-7 rounded-full transition-colors ${on ? 'bg-emerald-500' : plain ? 'bg-slate-300' : 'bg-black/30'}`}>
        <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all ${on ? 'left-3.5' : 'left-0.5'}`} />
      </span>
    </button>
  )
}

export function AmendmentPoster() {
  const [showTests, setShowTests] = useState(false)
  useEffect(() => { try { setShowTests(localStorage.getItem(POSTER_TESTS_KEY) === '1') } catch { /* ignore */ } }, [])
  const toggleTests = (v: boolean) => { setShowTests(v); try { localStorage.setItem(POSTER_TESTS_KEY, v ? '1' : '0') } catch { /* ignore */ } }
  const feed = useAmendmentFeed(showTests)
  const testCount = feed.testCount ?? 0
  const [folded, setFolded] = useState(false)
  useEffect(() => { try { setFolded(localStorage.getItem(POSTER_KEY) === '1') } catch { /* ignore */ } }, [])
  const fold = (v: boolean) => { setFolded(v); try { localStorage.setItem(POSTER_KEY, v ? '1' : '0') } catch { /* ignore */ } }

  if (!feed.items.length) {
    // Only test bookings are open: no poster, just the way to see them.
    if (!testCount) return null
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50/60 px-4 py-2">
        <p className="text-[12px] text-violet-900">No confirmed agendas to update. {testCount} test booking{testCount === 1 ? ' is' : 's are'} hidden.</p>
        <TestsSwitch plain on={showTests} count={testCount} onChange={toggleTests} />
      </div>
    )
  }
  const hot = feed.fresh.length > 0

  return (
    <div className={`relative overflow-hidden rounded-2xl border shadow-sm ${hot ? 'border-amber-300' : 'border-indigo-200'}`}>
      {/* poster header */}
      <div className={`relative px-5 py-4 text-white ${hot
        ? 'bg-[linear-gradient(120deg,#f59e0b_0%,#f97316_45%,#e11d48_100%)]'
        : 'bg-[linear-gradient(120deg,#4f46e5_0%,#7c3aed_100%)]'}`}>
        <div className="pointer-events-none absolute inset-0 opacity-20 [background-image:repeating-linear-gradient(135deg,rgba(255,255,255,.35)_0_2px,transparent_2px_14px)]" />
        <div className="relative flex flex-wrap items-center gap-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/20 ring-1 ring-white/40">
            {hot ? <BellRing className="h-6 w-6" /> : <RefreshCw className="h-6 w-6" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[10.5px] font-bold uppercase tracking-[0.2em] text-white/80">Notice · confirmed agendas</p>
            <h3 className="text-lg font-black leading-tight sm:text-xl">
              {hot ? 'Bookings changed after the agenda was confirmed' : 'Acknowledged — these confirmed bookings still need updating'}
            </h3>
            <p className="mt-0.5 text-[12px] text-white/90">
              Travel Experience confirmed and locked these agendas, then the booking changed. Acknowledge, then update (Apple System update / agenda).
            </p>
          </div>
          <div className="flex items-center gap-2">
            {feed.fresh.length > 0 && (
              <div className="rounded-xl bg-white px-3 py-1.5 text-center text-rose-600 shadow">
                <div className="text-xl font-black leading-none tabular-nums">{feed.fresh.length}</div>
                <div className="text-[9.5px] font-bold uppercase tracking-wide">to acknowledge</div>
              </div>
            )}
            {feed.toUpdate.length > 0 && (
              <div className="rounded-xl bg-white/90 px-3 py-1.5 text-center text-indigo-700 shadow">
                <div className="text-xl font-black leading-none tabular-nums">{feed.toUpdate.length}</div>
                <div className="text-[9.5px] font-bold uppercase tracking-wide">to update</div>
              </div>
            )}
            {testCount > 0 && <TestsSwitch on={showTests} count={testCount} onChange={toggleTests} />}
            <button type="button" onClick={() => fold(!folded)}
              className="grid h-8 w-8 place-items-center rounded-lg bg-white/15 text-white ring-1 ring-white/30 hover:bg-white/25"
              title={folded ? 'Show the bookings' : 'Fold — the counts stay'}>
              {folded ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>

      {!folded && (
        <div className="flex gap-3 overflow-x-auto bg-gradient-to-b from-amber-50/60 to-white p-3">
          {feed.items.map(i => {
            const isFresh = i.fresh > 0
            return (
              <div key={i.bookingRef}
                className={`relative flex w-[270px] shrink-0 flex-col rounded-xl border bg-white p-3 shadow-sm ${isFresh ? 'border-amber-300' : 'border-indigo-200'}`}>
                {/* corner ribbon */}
                <span className={`absolute right-0 top-0 rounded-bl-xl rounded-tr-xl px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-white ${isFresh ? 'bg-rose-600' : 'bg-indigo-600'}`}>
                  {isFresh ? 'Acknowledge' : 'Update'}
                </span>
                <div className="flex items-center gap-2 pr-16">
                  <DBadge d={i.dMinus} />
                  <Link href={`/dashboard/bookings/${encodeURIComponent(i.bookingRef)}`} className="text-sm font-black text-slate-900 hover:underline">
                    {i.bookingRef}
                  </Link>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-500">
                  {i.isTest && <span className="mr-1 rounded bg-violet-600 px-1.5 py-px text-[9px] font-black uppercase tracking-wide text-white">Test</span>}
                  {i.guest ?? '—'}{i.isNumber ? ` · ${i.isNumber}` : ''}
                </p>
                <p className="mt-1.5 line-clamp-2 text-[11.5px] font-semibold text-slate-800" title={i.latest.summary}>{i.latest.summary}</p>
                <div className="mt-1 flex flex-wrap gap-1 text-[9.5px] font-bold">
                  <span className="rounded bg-amber-100 px-1.5 py-px text-amber-800">{i.latest.source}</span>
                  {i.open > 1 && <span className="rounded bg-slate-100 px-1.5 py-px text-slate-600">{i.open} changes</span>}
                  {i.asPending && <span className="rounded bg-rose-100 px-1.5 py-px text-rose-700">Apple System update waiting</span>}
                </div>
                <p className="mt-1.5 text-[10px] text-slate-400">
                  <Lock className="mr-0.5 inline h-2.5 w-2.5" />{i.confirmedBy ?? 'TE'} · {ago(i.latest.lastAt)}
                  {!isFresh && i.ackedBy && <> · seen by {i.ackedBy}</>}
                </p>
                <div className="mt-auto flex items-center gap-1.5 pt-2">
                  {isFresh && feed.canAck ? (
                    <button type="button" disabled={feed.busy === i.bookingRef} onClick={() => void feed.ack(i.bookingRef)}
                      className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-amber-700 disabled:opacity-50">
                      <Eye className="h-3 w-3" />{feed.busy === i.bookingRef ? '…' : 'Acknowledge'}
                    </button>
                  ) : !isFresh ? (
                    <Link href={`/dashboard/bookings/${encodeURIComponent(i.bookingRef)}${i.asPending ? '?asReview=1' : ''}`}
                      className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-indigo-700">
                      <CheckCheck className="h-3 w-3" />Update
                    </Link>
                  ) : null}
                  <Link href={`/dashboard/bookings/${encodeURIComponent(i.bookingRef)}/agenda`}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-2.5 py-1 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-50">
                    Chart <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
