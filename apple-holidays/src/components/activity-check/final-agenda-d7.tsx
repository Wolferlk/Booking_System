'use client'

/**
 * Activity Check → Final Agenda → D-7 Check.
 *
 * The files arriving on one day (default: D-7 from today) counted the way the
 * desk asks for them:
 *
 *   Total files = Client confirmed + called · Client confirmed only ·
 *                 Called only · Waiting for client confirmation ·
 *                 Hotel Only · Flight Only          (Activity Only counted inside)
 *
 * "Client confirmed" = booking status reached Client Confirmed (GT_VERIFIED);
 * "Called" = TE pre-tour call logged, AI reconfirmation call answered, or staff
 * marked it reconfirmed by phone — the same signals as the ops board.
 *
 * Every pending (waiting) file shows the reason the desk recorded for it
 * (booking_reconfirm_delays — "Other — explain" carries the written note), and
 * a reason can be recorded right here through the booking's existing
 * reconfirm-delay API (PUT /api/bookings/:ref/reconfirm-delay).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  CalendarClock, ChevronLeft, ChevronRight, Loader2, FileSpreadsheet, CheckCircle2, PhoneCall, Hourglass,
  BedDouble, Plane, FerrisWheel, FileText, AlertTriangle, PenLine, X, Check, ChevronDown, Users,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Card } from '@/components/ui/card'
import { useFollowSidebarCountry, isSgMyCountry } from '@/hooks/use-country-filter'
import { RECONFIRM_REASONS, REASON_META as DELAY_META, isReconfirmReason } from '@/lib/reconfirm-delay-shared'
import {
  COUNTRY_GROUPS, D7_CLASSES, D7_META, FA_STATUS_META, MARK_META, countryGroup, countryLabel, d7ClassOf, shiftDay,
  type D7Class, type FaDelay, type FaPayload, type FaRow, type Tone,
} from '@/lib/final-agenda-shared'

const colomboToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
const fmtDayLong = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
const fmtStamp = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' }) : '—'

const TILE_TONE: Record<Tone, string> = {
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700', teal: 'border-teal-200 bg-teal-50 text-teal-700',
  sky: 'border-sky-200 bg-sky-50 text-sky-700', rose: 'border-rose-200 bg-rose-50 text-rose-700',
  amber: 'border-amber-200 bg-amber-50 text-amber-700', violet: 'border-violet-200 bg-violet-50 text-violet-700',
  slate: 'border-slate-200 bg-slate-50 text-slate-700', zinc: 'border-zinc-200 bg-zinc-50 text-zinc-600',
  indigo: 'border-indigo-200 bg-indigo-50 text-indigo-700',
}
const D7_ICON: Record<D7Class, React.ComponentType<{ className?: string }>> = {
  CONFIRMED_CALLED: CheckCircle2, CONFIRMED_ONLY: CheckCircle2, CALLED_ONLY: PhoneCall, WAITING: Hourglass,
  HOTEL_ONLY: BedDouble, FLIGHT_ONLY: Plane,
}

type Pick = D7Class | 'ACTIVITY_ONLY' | 'NO_REASON' | null

export default function FinalAgendaD7() {
  const today = colomboToday()
  const [dMinus, setDMinus] = useState(7)
  const date = shiftDay(today, dMinus)
  const [open, setOpen] = useState(true)
  const [data, setData] = useState<FaPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [country, setCountry] = useState('ALL')
  useFollowSidebarCountry(c => setCountry(isSgMyCountry(c) ? 'SG_MY' : c === 'ALL' ? 'ALL' : c))
  const [hideTest, setHideTest] = useState(true)
  const [pick, setPick] = useState<Pick>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setErr(null)
    try {
      const sp = new URLSearchParams({ basis: 'arrival', from: date, to: date })
      const res = await fetch(`/api/activity-check/final-agenda?${sp}`, { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Could not load D-7 files')
      setData(json.data as FaPayload)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load D-7 files')
    } finally { setLoading(false) }
  }, [date])
  useEffect(() => { load() }, [load])

  const scoped = useMemo(() => (data?.rows ?? []).filter(r =>
    (!hideTest || !r.test) && (country === 'ALL' || countryGroup(r.country) === country)), [data, hideTest, country])

  const counts = useMemo(() => {
    const by = Object.fromEntries(D7_CLASSES.map(k => [k, 0])) as Record<D7Class, number>
    for (const r of scoped) by[d7ClassOf(r)]++
    const tours = scoped.length - by.HOTEL_ONLY - by.FLIGHT_ONLY
    const waiting = scoped.filter(r => d7ClassOf(r) === 'WAITING')
    return {
      by,
      total: scoped.length,
      tours,
      activityOnly: scoped.filter(r => r.mark === 'ACTIVITY_ONLY').length,
      clientConfirmed: scoped.filter(r => r.clientConfirmed && !isWaived(r)).length,
      called: scoped.filter(r => r.called && !isWaived(r)).length,
      reconfirmed: by.CONFIRMED_CALLED + by.CONFIRMED_ONLY + by.CALLED_ONLY,
      noReason: waiting.filter(r => !r.delay).length,
      reasons: groupReasons(waiting),
      pax: scoped.reduce((s, r) => s + r.totalPax, 0),
    }
  }, [scoped])

  const list = useMemo(() => {
    const l = scoped.filter(r => !pick ? true
      : pick === 'ACTIVITY_ONLY' ? r.mark === 'ACTIVITY_ONLY'
      : pick === 'NO_REASON' ? d7ClassOf(r) === 'WAITING' && !r.delay
      : d7ClassOf(r) === pick)
    // Pending first (no reason before reason), then the rest by ref.
    const rank = (r: FaRow) => (d7ClassOf(r) === 'WAITING' ? (r.delay ? 1 : 0) : 2)
    return [...l].sort((a, b) => rank(a) - rank(b) || a.ref.localeCompare(b.ref))
  }, [scoped, pick])

  const countryCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of data?.rows ?? []) if (!hideTest || !r.test) m.set(countryGroup(r.country), (m.get(countryGroup(r.country)) ?? 0) + 1)
    return m
  }, [data, hideTest])

  const onSaved = (ref: string, delay: FaDelay | null) => {
    setData(d => d ? { ...d, rows: d.rows.map(r => (r.ref === ref ? { ...r, delay } : r)) } : d)
    setEditing(null)
  }

  const doExport = async () => {
    if (!scoped.length) { toast.error('No files on this day'); return }
    setExporting(true)
    try {
      const { downloadD7Workbook } = await import('@/lib/final-agenda-workbook')
      await downloadD7Workbook({
        rows: scoped, date, dMinus,
        filterLabel: [country === 'ALL' ? 'All countries' : COUNTRY_GROUPS.find(c => c.key === country)?.label ?? country, hideTest ? 'test bookings hidden' : ''].filter(Boolean).join(' · '),
      })
      toast.success(`D-${dMinus} Excel ready — ${scoped.length} files`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Export failed')
    } finally { setExporting(false) }
  }

  const tile = (k: D7Class) => {
    const m = D7_META[k]; const Icon = D7_ICON[k]
    return (
      <button key={k} onClick={() => setPick(p => (p === k ? null : k))} title={m.hint}
        className={cn('rounded-xl border p-3 text-left transition hover:shadow-sm', TILE_TONE[m.tone], pick === k && 'ring-2 ring-offset-1 ring-current')}>
        <span className="flex items-center justify-between"><Icon className="h-4 w-4" /><b className="text-2xl leading-none tabular-nums">{counts.by[k]}</b></span>
        <span className="mt-1.5 block text-[11px] font-semibold leading-tight">{m.label}</span>
      </button>
    )
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-gradient-to-r from-brand-50 via-white to-white px-4 py-3">
        <button onClick={() => setOpen(o => !o)} className="flex items-center gap-2 text-left">
          <span className="rounded-lg bg-brand-600 p-2 text-white"><CalendarClock className="h-4 w-4" /></span>
          <span>
            <span className="block text-sm font-bold text-slate-900">D-{dMinus} Check{dMinus === 7 ? '' : ' (custom)'} — arrivals {fmtDayLong(date)}</span>
            <span className="block text-[11px] text-slate-500">Total files · client confirmed + called · waiting for confirmation · Activity / Flight / Hotel Only · pending reasons</span>
          </span>
          <ChevronDown className={cn('h-4 w-4 text-slate-400 transition', !open && '-rotate-90')} />
        </button>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button onClick={() => setDMinus(d => Math.max(-30, d - 1))} title="Previous arrival day" className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50"><ChevronLeft className="h-3.5 w-3.5" /></button>
          {[10, 7, 5, 3, 1, 0].map(d => (
            <button key={d} onClick={() => setDMinus(d)}
              className={cn('rounded-full px-2.5 py-1 text-[11px] font-bold ring-1', dMinus === d ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-200')}>
              {d === 0 ? 'Today' : `D-${d}`}
            </button>
          ))}
          <button onClick={() => setDMinus(d => Math.min(60, d + 1))} title="Next arrival day" className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50"><ChevronRight className="h-3.5 w-3.5" /></button>
          <input type="date" value={date} onChange={e => { if (e.target.value) setDMinus(Math.round((Date.parse(`${e.target.value}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)) }}
            className="rounded-lg border border-slate-200 px-2 py-1 text-xs" />
          <button onClick={doExport} disabled={exporting || loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />} D-{dMinus} Excel
          </button>
        </div>
      </div>

      {open && (
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {[{ key: 'ALL', label: 'All countries', flag: '🌏' }, ...COUNTRY_GROUPS].map(c => (
              <button key={c.key} onClick={() => setCountry(c.key)}
                className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1',
                  country === c.key ? 'bg-brand-50 text-brand-700 ring-brand-300' : 'bg-white text-slate-600 ring-slate-200')}>
                <span>{c.flag}</span>{c.label}
                <span className="tabular-nums text-slate-400">{c.key === 'ALL' ? Array.from(countryCounts.values()).reduce((s, x) => s + x, 0) : countryCounts.get(c.key) ?? 0}</span>
              </button>
            ))}
            <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
              <input type="checkbox" checked={hideTest} onChange={e => setHideTest(e.target.checked)} /> Hide test bookings
            </label>
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
          </div>

          {err ? <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{err}</p> : (
            <>
              {/* ── The equation ── */}
              <div className="grid gap-3 lg:grid-cols-[180px_1fr]">
                <button onClick={() => setPick(null)}
                  className={cn('rounded-xl border border-slate-300 bg-slate-900 p-4 text-left text-white', !pick && 'ring-2 ring-brand-300 ring-offset-1')}>
                  <FileText className="h-4 w-4 text-slate-400" />
                  <b className="mt-2 block text-4xl leading-none tabular-nums">{counts.total}</b>
                  <span className="mt-1 block text-xs font-semibold">Total files D-{dMinus}</span>
                  <span className="block text-[10px] text-slate-400">{counts.pax} guests · {counts.tours} tours to reconfirm</span>
                </button>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
                  {D7_CLASSES.map(tile)}
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-3">
                <Fact icon={Users} title="Reconfirmed (client confirmed or called)"
                  value={`${counts.reconfirmed} of ${counts.tours}`}
                  sub={counts.tours ? `${Math.round((counts.reconfirmed / counts.tours) * 100)}% · ${counts.clientConfirmed} client confirmed · ${counts.called} called` : 'No tour files'}
                  tone={counts.tours && counts.reconfirmed === counts.tours ? 'emerald' : 'amber'} />
                <button onClick={() => setPick(p => (p === 'ACTIVITY_ONLY' ? null : 'ACTIVITY_ONLY'))} className="text-left">
                  <Fact icon={FerrisWheel} title="Activity Only" value={String(counts.activityOnly)}
                    sub="Counted inside the tiles above — still reconfirmed like any tour" tone="violet" active={pick === 'ACTIVITY_ONLY'} />
                </button>
                <button onClick={() => setPick(p => (p === 'NO_REASON' ? null : 'NO_REASON'))} className="text-left">
                  <Fact icon={AlertTriangle} title="Pending with no reason recorded" value={String(counts.noReason)}
                    sub={counts.by.WAITING ? `${counts.by.WAITING - counts.noReason} of ${counts.by.WAITING} pending have a reason` : 'Nothing pending'}
                    tone={counts.noReason ? 'rose' : 'emerald'} active={pick === 'NO_REASON'} />
                </button>
              </div>

              {counts.by.WAITING > 0 && (
                <div className="rounded-xl border border-rose-100 bg-rose-50/40 p-3">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-rose-700">Why the {counts.by.WAITING} pending files are waiting</p>
                  <div className="flex flex-wrap gap-1.5">
                    {counts.reasons.map(g => (
                      <span key={g.label} title={g.notes.join('\n')}
                        className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1',
                          g.none ? 'bg-rose-100 text-rose-800 ring-rose-200' : 'bg-white text-slate-700 ring-slate-200')}>
                        {g.label}<b className="tabular-nums">{g.n}</b>
                      </span>
                    ))}
                  </div>
                  {counts.reasons.some(g => g.notes.length) && (
                    <ul className="mt-2 space-y-0.5 text-[11px] text-slate-600">
                      {counts.reasons.flatMap(g => g.notes.map((n, i) => <li key={`${g.label}${i}`}>• {n}</li>))}
                    </ul>
                  )}
                </div>
              )}

              {/* ── Files ── */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left">File</th>
                      <th className="px-3 py-2 text-left">Guest</th>
                      <th className="px-3 py-2 text-left">Country / agent</th>
                      <th className="px-3 py-2 text-left">D-7 standing</th>
                      <th className="px-3 py-2 text-center">Client confirmed</th>
                      <th className="px-3 py-2 text-center">Called</th>
                      <th className="px-3 py-2 text-left">Final agenda</th>
                      <th className="px-3 py-2 text-left">Pending reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {list.map(r => {
                      const k = d7ClassOf(r)
                      const waived = isWaived(r)
                      return (
                        <tr key={r.ref} className={cn(k === 'WAITING' && (r.delay ? 'bg-amber-50/30' : 'bg-rose-50/40'))}>
                          <td className="px-3 py-2 align-top">
                            <Link href={`/dashboard/bookings/${encodeURIComponent(r.ref)}`} className="font-bold text-slate-900 hover:text-brand-700 hover:underline">{r.ref}</Link>
                            {r.mark && <MarkChip mark={r.mark} />}
                            {r.test && <span className="ml-1 rounded bg-zinc-100 px-1 text-[9px] text-zinc-500">TEST</span>}
                            <p className="text-[10px] text-slate-400">{[r.isNumber, r.agentBookingId].filter(Boolean).join(' · ') || '—'}</p>
                          </td>
                          <td className="px-3 py-2 align-top"><p className="font-medium text-slate-800">{r.guest}</p><p className="text-[10px] text-slate-400">{r.pax}</p></td>
                          <td className="px-3 py-2 align-top"><p className="text-slate-700">{countryLabel(r.country)} · {r.channel}</p><p className="max-w-[180px] truncate text-[10px] text-slate-400">{r.agent ?? '—'}{r.fileHandler ? ` · ${r.fileHandler}` : ''}</p></td>
                          <td className="px-3 py-2 align-top">
                            <span className={cn('inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ring-1', TILE_TONE[D7_META[k].tone])}>{D7_META[k].label}</span>
                          </td>
                          <td className="px-3 py-2 text-center align-top">{waived ? <Na /> : <Tick on={r.clientConfirmed} title={r.bookingStatus.replace(/_/g, ' ')} />}</td>
                          <td className="px-3 py-2 text-center align-top">
                            {waived ? <Na /> : <Tick on={r.called} title={r.called ? `${r.calledVia} · ${fmtStamp(r.calledAt)}` : 'No call logged'} />}
                            {r.called && !waived && <p className="text-[9px] text-slate-400">{r.calledVia}</p>}
                          </td>
                          <td className="px-3 py-2 align-top text-[11px] text-slate-600">{FA_STATUS_META[r.status].short}</td>
                          <td className="px-3 py-2 align-top">
                            {editing === r.ref ? (
                              <ReasonEditor row={r} onCancel={() => setEditing(null)} onSaved={d => onSaved(r.ref, d)} />
                            ) : r.delay ? (
                              <div className="max-w-[280px]">
                                <p className="font-semibold text-slate-800">{r.delay.label}{r.delay.stale && <span className="ml-1 rounded bg-amber-100 px-1 text-[9px] text-amber-800">STALE</span>}</p>
                                {r.delay.note && <p className="text-[11px] text-slate-600">{r.delay.note}</p>}
                                <p className="text-[10px] text-slate-400">{r.delay.recordedBy ?? '—'} · {fmtStamp(r.delay.recordedAt)}
                                  <button onClick={() => setEditing(r.ref)} className="ml-2 font-semibold text-brand-700 hover:underline">Change</button>
                                </p>
                              </div>
                            ) : k === 'WAITING' ? (
                              <button onClick={() => setEditing(r.ref)} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50">
                                <PenLine className="h-3 w-3" /> No reason — record
                              </button>
                            ) : <span className="text-slate-300">—</span>}
                          </td>
                        </tr>
                      )
                    })}
                    {!list.length && (
                      <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-400">{loading ? 'Loading…' : 'No files for this day / filter.'}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="text-[10px] text-slate-400">
                Client confirmed = status reached “Client Confirmed”. Called = TE pre-tour call logged, AI reconfirmation call answered, or staff marked “reconfirmed by phone”.
                Hotel Only / Flight Only need no guest reconfirmation. Reasons are the same ones the booking page, ops board and daily report show.
              </p>
            </>
          )}
        </div>
      )}
    </Card>
  )
}

const isWaived = (r: FaRow) => r.mark === 'HOTEL_ONLY' || r.mark === 'FLIGHT_ONLY'

function groupReasons(waiting: FaRow[]): { label: string; n: number; none: boolean; notes: string[] }[] {
  const m = new Map<string, { label: string; n: number; none: boolean; notes: string[] }>()
  for (const r of waiting) {
    const label = r.delay ? r.delay.label : 'No reason recorded'
    const g = m.get(label) ?? { label, n: 0, none: !r.delay, notes: [] }
    g.n++
    if (r.delay?.note) g.notes.push(`${r.ref}: ${r.delay.note}`)
    m.set(label, g)
  }
  return Array.from(m.values()).sort((a, b) => Number(b.none) - Number(a.none) || b.n - a.n)
}

function Fact({ icon: Icon, title, value, sub, tone, active }: { icon: React.ComponentType<{ className?: string }>; title: string; value: string; sub: string; tone: Tone; active?: boolean }) {
  return (
    <div className={cn('flex h-full items-start gap-3 rounded-xl border p-3', TILE_TONE[tone], active && 'ring-2 ring-current ring-offset-1')}>
      <Icon className="mt-0.5 h-4 w-4 flex-shrink-0" />
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-wider">{title}</p>
        <p className="text-xl font-bold leading-tight tabular-nums">{value}</p>
        <p className="text-[11px] opacity-80">{sub}</p>
      </div>
    </div>
  )
}

function MarkChip({ mark }: { mark: NonNullable<FaRow['mark']> }) {
  return <span className={cn('ml-1 rounded px-1 py-0.5 text-[9px] font-bold ring-1', TILE_TONE[MARK_META[mark].tone])}>{MARK_META[mark].label.toUpperCase()}</span>
}

const Tick = ({ on, title }: { on: boolean; title: string }) => (
  <span title={title} className={cn('inline-flex h-5 w-5 items-center justify-center rounded-full', on ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-50 text-rose-400')}>
    {on ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
  </span>
)
const Na = () => <span className="text-[10px] font-semibold text-slate-300">N/A</span>

function ReasonEditor({ row, onCancel, onSaved }: { row: FaRow; onCancel: () => void; onSaved: (d: FaDelay) => void }) {
  const [reason, setReason] = useState<string>(row.delay && isReconfirmReason(row.delay.reason) ? row.delay.reason : 'OTHER')
  const [note, setNote] = useState(row.delay?.note ?? '')
  const [saving, setSaving] = useState(false)
  const needsNote = isReconfirmReason(reason) && !!DELAY_META[reason].requiresNote
  const save = async () => {
    if (needsNote && !note.trim()) { toast.error('“Other” needs a written explanation'); return }
    setSaving(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(row.ref)}/reconfirm-delay`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason, note }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Could not save the reason')
      const d = json.data.delay as { reason: string; reasonLabel: string; note: string | null; recordedBy: string | null; recordedAt: string; stale: boolean }
      onSaved({ reason: d.reason, label: d.reasonLabel, note: d.note, recordedBy: d.recordedBy, recordedAt: d.recordedAt, stale: d.stale })
      toast.success(json.message || 'Reason recorded')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the reason')
    } finally { setSaving(false) }
  }
  return (
    <div className="w-[280px] space-y-1.5 rounded-lg border border-brand-200 bg-white p-2 shadow-sm">
      <select value={reason} onChange={e => setReason(e.target.value)} className="w-full rounded border border-slate-200 px-1.5 py-1 text-[11px]">
        {RECONFIRM_REASONS.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
      </select>
      <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={600}
        placeholder={needsNote ? 'Explain the reason (required for Other)' : 'Note (optional)'}
        className={cn('w-full rounded border px-1.5 py-1 text-[11px]', needsNote && !note.trim() ? 'border-rose-300' : 'border-slate-200')} />
      <div className="flex justify-end gap-1.5">
        <button onClick={onCancel} className="rounded px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100">Cancel</button>
        <button onClick={save} disabled={saving} className="inline-flex items-center gap-1 rounded bg-brand-600 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50">
          {saving && <Loader2 className="h-3 w-3 animate-spin" />} Save reason
        </button>
      </div>
    </div>
  )
}
