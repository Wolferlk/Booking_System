'use client'

/**
 * Agenda Confirmation desk — /dashboard/agenda-confirmation
 *
 *   left   · the D-10 arrival queue + last-minute files, smart views, filters
 *   middle · the selected Movement Chart: read view, pre-confirm checks,
 *            slide to confirm (TE seal) — or the full editor framed in
 *   right  · WhatsApp, daily plan, AI calls, D-7/D-3/D-1 rail, booking
 *
 * Reads only; the one write is the existing seal (POST agenda/confirm), and
 * edits happen inside the framed Movement Chart page.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  ShieldCheck, RefreshCw, PanelRightClose, PanelRightOpen, FastForward, AlertTriangle, Zap, CalendarCheck2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useFollowSidebarCountry, isSgMyCountry } from '@/hooks/use-country-filter'
import QueuePanel, {
  DEFAULT_FILTERS, applyQueueFilters, baseFilter,
  type QueueFilters, type WindowPreset,
} from '@/components/agenda-confirmation/queue-panel'
import AgendaViewer from '@/components/agenda-confirmation/agenda-viewer'
import ActivityPanel from '@/components/agenda-confirmation/activity-panel'
import { DEFAULT_AHEAD_DAYS, isUrgent, stageOf, type QueuePayload, type QueueRow } from '@/lib/agenda-confirmation/shared'
import { AmendmentPopup, AmendmentSideNotices, useAmendmentFeed } from '@/components/agenda/amendment-notices'

const PREFS_KEY = 'agenda-confirmation:prefs:v1'
const DAY = 86_400_000
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
/** Colombo date — the same "today" the API uses. */
const colomboToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)

function rangeFor(p: WindowPreset, today: string, custom: { from: string; to: string }) {
  switch (p) {
    case 'today':    return { from: today, to: today }
    case 'tomorrow': return { from: shift(today, 1), to: shift(today, 1) }
    case '3':        return { from: today, to: shift(today, 3) }
    case '7':        return { from: today, to: shift(today, 7) }
    case '14':       return { from: today, to: shift(today, 14) }
    case 'custom':   return custom
    default:         return { from: today, to: shift(today, DEFAULT_AHEAD_DAYS) }
  }
}

interface Prefs { filters: QueueFilters; preset: WindowPreset; autoAdvance: boolean; rightOpen: boolean }

export default function AgendaConfirmationPage() {
  const today = useMemo(colomboToday, [])
  const [filters, setFilters] = useState<QueueFilters>(DEFAULT_FILTERS)
  const [preset, setPreset] = useState<WindowPreset>('10')
  const [custom, setCustom] = useState({ from: today, to: shift(today, DEFAULT_AHEAD_DAYS) })
  const [autoAdvance, setAutoAdvance] = useState(true)
  const [rightOpen, setRightOpen] = useState(true)
  const [prefsReady, setPrefsReady] = useState(false)

  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [payload, setPayload] = useState<QueuePayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [mode, setMode] = useState<'view' | 'edit'>('view')
  const [activityKey, setActivityKey] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)

  // ── prefs + deep link ──
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PREFS_KEY)
      if (raw) {
        const p = JSON.parse(raw) as Partial<Prefs>
        if (p.filters) setFilters({ ...DEFAULT_FILTERS, ...p.filters, text: '' })
        if (p.preset && p.preset !== 'custom') setPreset(p.preset)
        if (typeof p.autoAdvance === 'boolean') setAutoAdvance(p.autoAdvance)
        if (typeof p.rightOpen === 'boolean') setRightOpen(p.rightOpen)
      }
    } catch { /* ignore */ }
    const ref = new URLSearchParams(window.location.search).get('ref')
    if (ref) setSelected(ref.trim().toUpperCase())
    setPrefsReady(true)
  }, [])
  // Start from the sidebar country and follow it (runs after the saved prefs
  // above, so it wins over a saved country); the queue chips still narrow this page.
  useFollowSidebarCountry(c => setFilters(f => ({
    ...f,
    countries: c === 'ALL' ? [] : isSgMyCountry(c) ? ['SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA'] : [c],
  })))
  useEffect(() => {
    if (!prefsReady) return
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ filters, preset, autoAdvance, rightOpen } satisfies Prefs)) } catch { /* ignore */ }
  }, [filters, preset, autoAdvance, rightOpen, prefsReady])
  useEffect(() => {
    if (!selected) return
    const url = new URL(window.location.href)
    url.searchParams.set('ref', selected)
    window.history.replaceState(null, '', url.toString())
  }, [selected])

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300)
    return () => clearTimeout(t)
  }, [search])

  // ── data ──
  const range = useMemo(() => rangeFor(preset, today, custom), [preset, today, custom])
  // A search that looks like a booking id goes to the server (every date);
  // anything shorter just narrows the list already loaded.
  const serverQuery = debounced.length >= 3 ? debounced : ''

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams(serverQuery ? { q: serverQuery } : { from: range.from, to: range.to })
      const res = await fetch(`/api/agenda-confirmation?${qs}`, { cache: 'no-store' })
      const json = await res.json()
      if (!json?.success) throw new Error(json?.error ?? 'Could not load the queue')
      setPayload(json.data as QueuePayload)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the queue')
    } finally {
      setLoading(false)
    }
  }, [range.from, range.to, serverQuery])

  useEffect(() => { if (prefsReady) void load() }, [load, prefsReady])
  // Quiet refresh every 2 minutes while the tab is visible.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(true) }, 120_000)
    return () => clearInterval(t)
  }, [load])

  const rows = useMemo(() => payload?.rows ?? [], [payload])
  const effectiveFilters = useMemo(() => ({ ...filters, text: serverQuery ? '' : search }), [filters, search, serverQuery])
  const visible = useMemo(() => applyQueueFilters(rows, effectiveFilters), [rows, effectiveFilters])

  // First load: pick the first booking that needs work.
  useEffect(() => {
    if (selected || !visible.length) return
    const first = visible.find(r => stageOf(r) === 'needs') ?? visible[0]
    setSelected(first.ref)
  }, [visible, selected])

  const selectedRow = useMemo(() => rows.find(r => r.ref.toUpperCase() === selected?.toUpperCase()) ?? null, [rows, selected])

  // A deep link (?ref=) to a file outside the window: look it up once by search.
  const deepLinkChecked = useRef(false)
  useEffect(() => {
    if (deepLinkChecked.current || !payload || payload.mode !== 'window' || !selected) return
    deepLinkChecked.current = true
    if (!payload.rows.some(r => r.ref.toUpperCase() === selected.toUpperCase())) setSearch(selected)
  }, [payload, selected])

  const select = useCallback((ref: string) => {
    setSelected(ref)
    setMode('view')
    requestAnimationFrame(() => {
      document.querySelector(`#agenda-queue-list [data-ref="${CSS.escape(ref)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }, [])

  // ── amended after confirm: popup + side notifications until acknowledged ──
  const amendFeed = useAmendmentFeed()
  const openAmended = useCallback((ref: string) => {
    select(ref)
    // Outside the loaded dates? Look it up by search, like a deep link.
    if (!rows.some(r => r.ref.toUpperCase() === ref.toUpperCase())) setSearch(ref)
  }, [rows, select])
  // An acknowledge anywhere on the page (popup, side card, seal card) → fresh queue badges.
  useEffect(() => {
    const onChange = () => { void load(true) }
    window.addEventListener('ops:amendments-changed', onChange)
    return () => window.removeEventListener('ops:amendments-changed', onChange)
  }, [load])

  // ── seal changes from the middle panel ──
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const autoRef = useRef(autoAdvance)
  autoRef.current = autoAdvance
  const onSealChange = useCallback((ref: string, sealed: boolean, byUser: boolean) => {
    setPayload(p => p && ({
      ...p,
      rows: p.rows.map(r => r.ref === ref
        ? { ...r, sealed: sealed ? (r.sealed ?? { by: 'You', at: new Date().toISOString() }) : null }
        : r),
    }))
    if (!byUser) return
    setActivityKey(k => k + 1)
    void load(true)
    if (!sealed || !autoRef.current) return
    const list = visibleRef.current
    const at = list.findIndex(r => r.ref === ref)
    const next = [...list.slice(at + 1), ...list.slice(0, Math.max(0, at))]
      .find(r => r.ref !== ref && stageOf(r) === 'needs')
    if (next) {
      toast.success(`${ref} confirmed`, { description: `Next up: ${next.ref} · ${next.guest}` })
      setTimeout(() => select(next.ref), 900)
    } else {
      toast.success(`${ref} confirmed`, { description: 'Nothing else is waiting in this view 🎉' })
    }
  }, [load, select])

  // ── keyboard ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
        if (e.key === 'Escape') (el as HTMLInputElement).blur()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const list = visibleRef.current
      const at = list.findIndex(r => r.ref === selected)
      if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); const n = list[Math.min(list.length - 1, at + 1)]; if (n) select(n.ref) }
      else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); const n = list[Math.max(0, at - 1)]; if (n) select(n.ref) }
      else if (e.key === '/') { e.preventDefault(); searchRef.current?.focus() }
      else if (e.key === 'e' || e.key === 'E') setMode(m => (m === 'edit' ? 'view' : 'edit'))
      else if (e.key === ']') setRightOpen(o => !o)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, select])

  // ── headline numbers ──
  // "X of Y confirmed" follows the country / channel / agent / advanced
  // filters (not the smart view or the text box) and counts only files
  // ARRIVING inside the chosen dates — last-minute files pulled in from later
  // dates are left out — with test files never counted. That is the same rule
  // (needsAgendaConfirm; DRAFT is dropped by the API) the daily report's
  // "Agenda confirms" tile, the Ops Board gauge and the MC Report tile use, so
  // D-7 here (tomorrow → +7) reads the same number as all three.
  const stats = useMemo(() => {
    const base = baseFilter(rows, { ...effectiveFilters, text: '' })
    const live = base.filter(r => !r.cancelled && !r.hotelOnly && !r.flightOnly)
    const inWindow = (r: QueueRow) => payload?.mode !== 'window' || (r.arrival >= payload.from && r.arrival <= payload.to)
    const counted = live.filter(r => !r.isTest && inWindow(r))
    const confirmed = counted.filter(r => stageOf(r) === 'confirmed').length
    return {
      total: counted.length,
      confirmed,
      urgent: live.filter(isUrgent).length,
      lastMinute: live.filter(r => r.lastMinute && stageOf(r) !== 'confirmed').length,
      pct: counted.length ? Math.round((confirmed / counted.length) * 100) : 0,
      filtered: effectiveFilters.countries.length > 0 || effectiveFilters.channel !== 'ALL' || (effectiveFilters.agents?.length ?? 0) > 0
        || effectiveFilters.onlyNew || effectiveFilters.replied || effectiveFilters.silent,
    }
  }, [rows, effectiveFilters, payload])

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-slate-200 bg-white px-5 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm shadow-indigo-200">
            <CalendarCheck2 className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-[15px] font-bold leading-tight text-slate-900">Agenda Confirmation</h1>
            <p className="text-[11px] text-slate-500">
              {payload?.mode === 'search' ? 'Search results across every date'
                : `Arrivals ${new Date(`${range.from}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })} → ${new Date(`${range.to}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })} + last-minute files`}
            </p>
          </div>
        </div>

        {/* Progress */}
        <div className="flex min-w-[220px] items-center gap-3">
          <div className="flex-1">
            <div className="flex items-baseline justify-between text-[11px]">
              <span className="font-semibold text-slate-600"
                title="Files arriving in the chosen dates that need an agenda confirm — no Draft, cancelled, Hotel / Flight Only or test files. Follows the country, channel and agent filters.">
                <ShieldCheck className="mr-0.5 inline h-3.5 w-3.5 text-emerald-500" />{stats.confirmed} of {stats.total} confirmed
                {stats.filtered && <span className="ml-1 font-normal text-indigo-500">· filtered</span>}
              </span>
              <span className="font-bold text-emerald-600">{stats.pct}%</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-500 transition-all duration-700" style={{ width: `${stats.pct}%` }} />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {stats.urgent > 0 && (
            <button type="button" onClick={() => setFilters(f => ({ ...f, view: 'urgent' }))}
              className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100">
              <AlertTriangle className="h-3.5 w-3.5" />{stats.urgent} urgent ≤ D-3
            </button>
          )}
          {amendFeed.fresh.length > 0 && (
            <button type="button" onClick={() => openAmended(amendFeed.fresh[0].bookingRef)}
              title="Bookings changed after the agenda was confirmed — not acknowledged yet"
              className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm ring-1 ring-amber-600 hover:bg-amber-600">
              <AlertTriangle className="h-3.5 w-3.5" />{amendFeed.fresh.length} amended after confirm
            </button>
          )}
          {stats.lastMinute > 0 && (
            <button type="button" onClick={() => setFilters(f => ({ ...f, view: 'last_minute' }))}
              className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-1 text-[11px] font-bold text-orange-700 ring-1 ring-orange-200 hover:bg-orange-100">
              <Zap className="h-3.5 w-3.5" />{stats.lastMinute} last minute open
            </button>
          )}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" onClick={() => setAutoAdvance(a => !a)}
            title="After you confirm, jump to the next booking that needs confirming"
            className={cn('inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition',
              autoAdvance ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-500')}>
            <FastForward className="h-3.5 w-3.5" /> Auto-next {autoAdvance ? 'on' : 'off'}
          </button>
          <button type="button" onClick={() => load()} title="Reload the queue"
            className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50">
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </button>
          <button type="button" onClick={() => setRightOpen(o => !o)} title="Show / hide the guest contact panel ( ] )"
            className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50">
            {rightOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {error && (
        <div className="border-b border-rose-200 bg-rose-50 px-5 py-1.5 text-[12px] text-rose-700">{error}</div>
      )}

      {/* Three panels */}
      <div className="flex min-h-0 flex-1">
        <div className="w-[340px] shrink-0 xl:w-[360px]">
          <QueuePanel
            ref={searchRef}
            rows={rows}
            visible={visible}
            loading={loading}
            selected={selected}
            onSelect={select}
            filters={filters}
            setFilters={setFilters}
            preset={preset}
            setPreset={p => { if (p === 'custom') setCustom(range); setPreset(p) }}
            range={range}
            setRange={setCustom}
            search={search}
            setSearch={setSearch}
            mode={payload?.mode ?? 'window'}
          />
        </div>

        <main className="min-w-0 flex-1">
          {selected ? (
            <AgendaViewer
              key={selected}
              row={selectedRow}
              bookingRef={selected}
              mode={mode}
              setMode={setMode}
              onSealChange={onSealChange}
            />
          ) : (
            <div className="grid h-full place-items-center text-center">
              <div>
                <div className="mx-auto grid h-16 w-16 place-items-center rounded-3xl bg-indigo-50 text-indigo-500"><CalendarCheck2 className="h-8 w-8" /></div>
                <div className="mt-3 text-base font-semibold text-slate-800">{loading ? 'Loading the queue…' : 'Pick a booking'}</div>
                <p className="mt-1 text-sm text-slate-500">Choose a file on the left to review and confirm its agenda.</p>
              </div>
            </div>
          )}
        </main>

        {rightOpen && selected && (
          <div className="w-[360px] shrink-0 2xl:w-[400px]">
            <ActivityPanel bookingRef={selected} refreshKey={activityKey} />
          </div>
        )}
      </div>

      <AmendmentPopup feed={amendFeed} onOpen={openAmended} />
      <AmendmentSideNotices feed={amendFeed} onOpen={openAmended} />
    </div>
  )
}
