'use client'

/**
 * Settings → Leisure Days.
 *
 * 1. Auto-mark switch (default ON): every way a movement chart is built — AI
 *    Generate, the 1-minute auto-build, email intake, Excel MC, OPS AI, and
 *    typing in the editor — marks a "Day at leisure at the Hotel!" row as a
 *    leisure day, so it leaves the driver count instead of sitting "pending".
 * 2. Try it: type a movement title and see the verdict, live.
 * 3. Mark existing charts: preview every saved movement in a date range that
 *    reads as a free day but is not marked, untick any you disagree with, and
 *    mark the rest in one go. Rows with a driver are never touched.
 *
 * Server side: lib/leisure-auto.ts, /api/admin/leisure-auto.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  CheckCircle2, ExternalLink, FlaskConical, Loader2, Palmtree, Search, Sparkles, UserCheck, UserX, Wand2,
} from 'lucide-react'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import { matchLeisureDay } from '@/lib/leisure-day'
import { SERVICE_TYPE_LABELS, SERVICE_TYPE_VALUES } from '@/lib/service-types'

type Settings = { enabled: boolean; updatedAt: string | null; updatedBy: string | null }

type Row = {
  id: string
  bookingRef: string
  bookingStatus: string
  country: string | null
  date: string
  location: string
  fromPoint: string | null
  toPoint: string | null
  serviceType: string
  phrase: string | null
  via: string | null
  isLeisure: boolean | null
  assigned: string | null
  unmarkedBy: string | null
}

type Scan = {
  from: string; to: string | null
  scanned: number; truncated: boolean
  rows: Row[]
  markable: number; assigned: number; unmarkedBefore: number
}

const DAY = 86_400_000
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const today = () => ymd(new Date())
const plus = (days: number) => ymd(new Date(Date.now() + days * DAY))
const fmt = (n: number) => n.toLocaleString('en-US')
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

const PRESETS: { label: string; from: () => string; to: () => string }[] = [
  { label: 'Next 7 days',  from: today, to: () => plus(7) },
  { label: 'Next 30 days', from: today, to: () => plus(30) },
  { label: 'All upcoming', from: today, to: () => '' },
]

const EXAMPLES = [
  'Day at leisure at the Hotel!',
  'Free day in Hoi An',
  'Relax at the resort',
  'Hotel → Ba Na Hills, then free time',
  'Airport pick-up, rest of the day at leisure',
]

const COVERS = [
  'AI Generate', 'Auto-build (1 min after intake)', 'Create Missing Agendas', 'Email / TC intake',
  'Excel MC Generate + auto-update', 'OPS AI', 'Typing in the movement chart',
]

function Switch({ on, busy, onChange }: { on: boolean; busy?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label="Auto-mark leisure days" disabled={busy}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${on ? 'bg-amber-500' : 'bg-slate-300'}`}>
      <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  )
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'good' | 'warn' | 'accent' | 'muted' }) {
  const color = tone === 'good' ? 'text-emerald-600' : tone === 'warn' ? 'text-rose-600' : tone === 'accent' ? 'text-amber-600' : 'text-slate-800'
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
      <div className={`text-lg font-bold tabular-nums ${color}`}>{fmt(value)}</div>
      <div className="text-[11px] text-slate-500 leading-tight">{label}</div>
    </div>
  )
}

export default function LeisureAutoCard() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [saving, setSaving]     = useState(false)

  const [tryTitle, setTryTitle] = useState(EXAMPLES[0])
  const [tryType, setTryType]   = useState('OWN_ARRANGEMENT')

  const [from, setFrom]         = useState(today())
  const [to, setTo]             = useState(plus(30))
  const [scan, setScan]         = useState<Scan | null>(null)
  const [scanning, setScanning] = useState(false)
  const [picked, setPicked]     = useState<Set<string>>(new Set())
  const [applying, setApplying] = useState(false)

  useEffect(() => {
    fetch('/api/admin/leisure-auto').then(r => r.json()).then(j => {
      if (j.success) setSettings(j.data.settings)
      else toast.error(j.error ?? 'Could not load Leisure Days settings')
    }).catch(() => toast.error('Could not load Leisure Days settings'))
  }, [])

  async function toggle(enabled: boolean) {
    setSaving(true)
    try {
      const j = await fetch('/api/admin/leisure-auto', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
      }).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setSettings(j.data)
      toast.success(j.message ?? 'Saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  const runScan = useCallback(async () => {
    setScanning(true)
    try {
      const q = new URLSearchParams({ from, ...(to && { to }) })
      const j = await fetch(`/api/admin/leisure-auto?${q}`).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      const s = j.data.scan as Scan
      setScan(s)
      // Ticked by default: rows nobody is allocated to and nobody un-marked before.
      setPicked(new Set(s.rows.filter(r => !r.assigned && !r.unmarkedBy).map(r => r.id)))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not scan')
    } finally {
      setScanning(false)
    }
  }, [from, to])

  async function apply() {
    if (!picked.size) return
    const n = picked.size
    const ok = window.confirm(
      `Mark ${fmt(n)} movement${n === 1 ? '' : 's'} as leisure day${n === 1 ? '' : 's'}?\n\n` +
      `• No driver will be allocated to them; they leave the driver count\n` +
      `• Each row is re-checked first; rows with a driver are skipped\n` +
      `• Logged on every booking; undo per row with the "Leisure Day" button`,
    )
    if (!ok) return
    setApplying(true)
    try {
      const j = await fetch('/api/admin/leisure-auto', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: Array.from(picked) }),
      }).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      toast.success(j.message ?? 'Done')
      if (j.data?.skipped?.length) toast.message(`${j.data.skipped.length} skipped — ${j.data.skipped[0].reason}${j.data.skipped.length > 1 ? ' …' : ''}`)
      await runScan()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not mark movements')
    } finally {
      setApplying(false)
    }
  }

  const verdict = useMemo(() => {
    const m = matchLeisureDay({ toPoint: tryTitle, serviceType: tryType }, { broad: settings?.enabled !== false })
    return m
  }, [tryTitle, tryType, settings?.enabled])

  const selectable = useMemo(() => (scan?.rows ?? []).filter(r => !r.assigned), [scan])
  const allPicked = selectable.length > 0 && selectable.every(r => picked.has(r.id))
  const on = settings?.enabled !== false

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between w-full gap-3">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Palmtree className="w-4 h-4 text-amber-500" /> Leisure Days — auto-mark
          </h3>
          {settings && (
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${on ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-500'}`}>
              {on ? 'ON' : 'OFF'}
            </span>
          )}
        </div>
      </CardHeader>
      <CardBody className="p-5 space-y-6">

        {/* ── 1. Switch ─────────────────────────────────────────────────── */}
        <div className={`rounded-xl border p-4 ${on ? 'border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50/40' : 'border-slate-200 bg-slate-50'}`}>
          <div className="flex items-start gap-3">
            <Switch on={on} busy={saving || !settings} onChange={toggle} />
            <div className="min-w-0 space-y-2">
              <p className="text-sm font-semibold text-slate-800">Mark free days as “It’s Leisure Day” automatically</p>
              <p className="text-xs text-slate-600 leading-relaxed">
                A movement like <em>“Day at leisure at the Hotel!”</em> needs no driver. With this on, every new or rebuilt
                movement chart marks such rows as a <strong>leisure day</strong> straight away: no driver is asked for, and the row
                leaves the <em>Drivers x/y</em> count. A title that <em>starts</em> with a free-day phrase counts even if the row was
                typed as a transfer. Tours, tickets, meals, spas and flights never do. A row someone set by hand is left alone.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {COVERS.map(c => (
                  <span key={c} className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${on ? 'border-amber-200 bg-white text-amber-700' : 'border-slate-200 bg-white text-slate-400'}`}>
                    {c}
                  </span>
                ))}
              </div>
              {settings?.updatedAt && (
                <p className="text-[11px] text-slate-400">
                  Last changed {new Date(settings.updatedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  {settings.updatedBy ? ` by ${settings.updatedBy}` : ''}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* ── 2. Try it ─────────────────────────────────────────────────── */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <FlaskConical className="w-3.5 h-3.5 text-violet-500" /> Try it — type a movement title
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input value={tryTitle} onChange={e => setTryTitle(e.target.value)}
              className="flex-1 min-w-[240px] px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-300" />
            <select value={tryType} onChange={e => setTryType(e.target.value)}
              className="px-2 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-700">
              {SERVICE_TYPE_VALUES.map(v => <option key={v} value={v}>{SERVICE_TYPE_LABELS[v]}</option>)}
            </select>
            <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg border ${
              verdict.leisure ? 'bg-amber-100 border-amber-300 text-amber-800' : 'bg-slate-100 border-slate-200 text-slate-600'}`}>
              {verdict.leisure
                ? <><Palmtree className="w-3.5 h-3.5" /> Leisure day{verdict.phrase ? ` · “${verdict.phrase}”` : ''}</>
                : <><UserCheck className="w-3.5 h-3.5" /> Needs a driver</>}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map(x => (
              <button key={x} onClick={() => setTryTitle(x)}
                className="text-[11px] px-2 py-0.5 rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50">
                {x}
              </button>
            ))}
          </div>
        </div>

        {/* ── 3. Mark existing charts ───────────────────────────────────── */}
        <div className="space-y-3 border-t border-slate-100 pt-5">
          <div>
            <p className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
              <Wand2 className="w-4 h-4 text-amber-500" /> Mark existing charts
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              Charts saved before this switch (or built another way) can still have free days left unmarked. Scan a movement-date
              range, untick anything you disagree with, then mark the rest. Nothing changes until you press <strong>Mark</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs text-slate-500 space-y-1">
              <span className="block font-medium">Movement date from</span>
              <input type="date" value={from} onChange={e => setFrom(e.target.value)}
                className="px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white text-slate-700" />
            </label>
            <label className="text-xs text-slate-500 space-y-1">
              <span className="block font-medium">to (empty = no end)</span>
              <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)}
                className="px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white text-slate-700" />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map(p => (
                <button key={p.label} onClick={() => { setFrom(p.from()); setTo(p.to()) }}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                  {p.label}
                </button>
              ))}
            </div>
            <button onClick={() => void runScan()} disabled={scanning || !from}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 text-white hover:bg-slate-900 disabled:opacity-50">
              {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />} Scan
            </button>
          </div>

          {scan && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Stat label="Read as leisure, not marked" value={scan.rows.length} tone="accent" />
                <Stat label="Can be marked" value={scan.markable} tone="good" />
                <Stat label="Driver allocated (left alone)" value={scan.assigned} tone="muted" />
                <Stat label="Un-marked by someone before" value={scan.unmarkedBefore} tone={scan.unmarkedBefore ? 'warn' : 'muted'} />
              </div>
              {scan.truncated && (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Only the first {fmt(scan.scanned)} candidate movements were read — narrow the date range to see the rest.
                </p>
              )}

              {scan.rows.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  <CheckCircle2 className="w-4 h-4" /> Every free day in this range is already marked.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                      <input type="checkbox" checked={allPicked}
                        onChange={e => setPicked(e.target.checked ? new Set(selectable.map(r => r.id)) : new Set())} />
                      Select all markable ({fmt(selectable.length)})
                    </label>
                    <button onClick={apply} disabled={applying || picked.size === 0}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-50">
                      {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Palmtree className="w-3.5 h-3.5" />}
                      Mark {fmt(picked.size)} as leisure day{picked.size === 1 ? '' : 's'}
                    </button>
                  </div>

                  <div className="max-h-[420px] overflow-auto rounded-xl border border-slate-200">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-slate-500">
                        <tr>
                          <th className="w-8 px-2 py-2" />
                          <th className="px-2 py-2 text-left font-medium">Booking</th>
                          <th className="px-2 py-2 text-left font-medium">Date</th>
                          <th className="px-2 py-2 text-left font-medium">Movement</th>
                          <th className="px-2 py-2 text-left font-medium">Why</th>
                          <th className="px-2 py-2 text-left font-medium">Note</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {scan.rows.map(r => {
                          const locked = Boolean(r.assigned)
                          return (
                            <tr key={r.id} className={locked ? 'bg-slate-50/70 text-slate-400' : 'hover:bg-amber-50/40'}>
                              <td className="px-2 py-1.5 text-center">
                                <input type="checkbox" disabled={locked} checked={picked.has(r.id)}
                                  onChange={e => setPicked(prev => {
                                    const n = new Set(prev)
                                    if (e.target.checked) n.add(r.id); else n.delete(r.id)
                                    return n
                                  })} />
                              </td>
                              <td className="px-2 py-1.5 whitespace-nowrap">
                                <a href={`/dashboard/bookings/${encodeURIComponent(r.bookingRef)}/agenda`} target="_blank" rel="noreferrer"
                                  className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:underline">
                                  {r.bookingRef} <ExternalLink className="w-3 h-3" />
                                </a>
                              </td>
                              <td className="px-2 py-1.5 whitespace-nowrap">{dayLabel(r.date)}</td>
                              <td className="px-2 py-1.5">
                                <div className="text-slate-700">{r.toPoint || r.location}</div>
                                <div className="text-[10px] text-slate-400">
                                  {r.location}{r.fromPoint ? ` · from ${r.fromPoint}` : ''} · {SERVICE_TYPE_LABELS[r.serviceType] ?? r.serviceType}
                                </div>
                              </td>
                              <td className="px-2 py-1.5">
                                {r.phrase && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                                    <Sparkles className="w-2.5 h-2.5" /> “{r.phrase}”{r.via === 'details' ? ' (details)' : ''}
                                  </span>
                                )}
                              </td>
                              <td className="px-2 py-1.5 text-[11px]">
                                {r.assigned
                                  ? <span className="inline-flex items-center gap-1"><UserCheck className="w-3 h-3" /> {r.assigned}</span>
                                  : r.unmarkedBy
                                    ? <span className="inline-flex items-center gap-1 text-rose-600"><UserX className="w-3 h-3" /> un-marked by {r.unmarkedBy}</span>
                                    : r.isLeisure === null ? <span className="text-slate-400">never decided</span> : null}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </CardBody>
    </Card>
  )
}
