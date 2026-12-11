'use client'

/**
 * Trip Journey board — every trip in a window, by stage of the new flow.
 * Funnel of stage counts on top (click to filter), then one row per booking
 * with its 8-step strip, what to do next, who confirmed it and what is late.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { AlertTriangle, RefreshCw, Search, Settings2, UserCheck } from 'lucide-react'
import Modal from '@/components/ui/modal'
import { cn, readApiResponse } from '@/lib/utils'
import {
  STAGE_META, type JourneySettings, type StageKey, type TripJourney,
} from '@/lib/trip-journey'
import { GateStrip, StageChip, fmtDay, fmtWhen } from './journey-ui'
import { useFollowSidebarCountry, isSgMyCountry } from '@/hooks/use-country-filter'

interface Row {
  ref: string
  isNumber: string | null
  agent: string | null
  country: string | null
  lead: string | null
  arrival: string
  departure: string
  journey: TripJourney
}

interface Board {
  from: string
  to: string
  rows: Row[]
  truncated: boolean
  counts: Record<StageKey, number>
  late: number
  warned: number
  tests: number
  settings: JourneySettings
  canManage: boolean
}

const FUNNEL: StageKey[] = ['DRAFT', 'CONFIRMED', 'RECONFIRMED', 'QC1', 'QC2', 'READY', 'ON_GROUND', 'FEEDBACK_DONE', 'PENDING_REVIEW', 'TRIP_COMPLETED', 'CANCELLING']

const COUNTRIES: { v: string; label: string }[] = [
  { v: 'ALL', label: 'All' }, { v: 'VIETNAM', label: 'VN' }, { v: 'SRILANKA', label: 'SL' }, { v: 'SINGAPORE_MALAYSIA', label: 'SG & MY' },
]

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

const PRESETS: { key: string; label: string; range: () => [string, string] }[] = [
  { key: 'next7', label: 'Next 7 days', range: () => [today(), shift(today(), 7)] },
  { key: 'next14', label: 'Next 14 days', range: () => [today(), shift(today(), 14)] },
  { key: 'next30', label: 'Next 30 days', range: () => [today(), shift(today(), 30)] },
  { key: 'now', label: 'On ground today', range: () => [today(), today()] },
  { key: 'past7', label: 'Last 7 days', range: () => [shift(today(), -7), shift(today(), -1)] },
]

export default function JourneyBoard() {
  const [preset, setPreset] = useState('next14')
  const [range, setRange] = useState<[string, string]>(PRESETS[1].range())
  const [country, setCountry] = useState('ALL')
  // Start from the sidebar country and follow it; the chips still narrow this page.
  useFollowSidebarCountry(c => setCountry(isSgMyCountry(c) ? 'SINGAPORE_MALAYSIA' : c))
  const [board, setBoard] = useState<Board | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stage, setStage] = useState<StageKey | null>(null)
  const [lateOnly, setLateOnly] = useState(false)
  const [warnOnly, setWarnOnly] = useState(false)
  const [hideTests, setHideTests] = useState(true)
  const [q, setQ] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const p = new URLSearchParams({ from: range[0], to: range[1], country })
      const res = await fetch(`/api/journey?${p}`, { cache: 'no-store' })
      const j = await readApiResponse<Board>(res)
      if (!j.success || !j.data) throw new Error(j.error ?? 'Could not load the board')
      setBoard(j.data)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the board')
    } finally {
      setLoading(false)
    }
  }, [range, country])

  useEffect(() => { void load() }, [load])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (board?.rows ?? []).filter(r => {
      if (hideTests && r.journey.isTest) return false
      if (stage && r.journey.stage !== stage) return false
      if (lateOnly && r.journey.lateCount === 0) return false
      if (warnOnly && r.journey.warnings.length === 0) return false
      if (needle && ![r.ref, r.isNumber, r.lead, r.agent, r.journey.confirmedBy?.by].some(v => v?.toLowerCase().includes(needle))) return false
      return true
    })
  }, [board, stage, lateOnly, warnOnly, hideTests, q])

  const counts = useMemo(() => {
    const c = Object.fromEntries(FUNNEL.map(s => [s, 0])) as Record<StageKey, number>
    for (const r of board?.rows ?? []) if (!(hideTests && r.journey.isTest) && r.journey.stage in c) c[r.journey.stage]++
    return c
  }, [board, hideTests])
  const maxCount = Math.max(1, ...Object.values(counts))

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {PRESETS.map(p => (
            <button key={p.key} onClick={() => { setPreset(p.key); setRange(p.range()) }}
              className={cn('rounded-lg px-2.5 py-1 text-xs font-semibold', preset === p.key ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100')}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 text-xs text-slate-500">
          <input type="date" value={range[0]} onChange={e => { setPreset(''); setRange([e.target.value, range[1]]) }} className="rounded-lg border border-slate-200 px-2 py-1" />
          –
          <input type="date" value={range[1]} onChange={e => { setPreset(''); setRange([range[0], e.target.value]) }} className="rounded-lg border border-slate-200 px-2 py-1" />
        </div>
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {COUNTRIES.map(c => (
            <button key={c.v} onClick={() => setCountry(c.v)}
              className={cn('rounded-lg px-2.5 py-1 text-xs font-semibold', country === c.v ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100')}>
              {c.label}
            </button>
          ))}
        </div>
        <label className="relative">
          <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ref, IS no., guest, agent, staff…"
            className="w-56 rounded-lg border border-slate-200 py-1 pl-7 pr-2 text-xs" />
        </label>
        <button onClick={() => void load()} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50">
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} /> Refresh
        </button>
        {board?.canManage && (
          <button onClick={() => setSettingsOpen(true)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50">
            <Settings2 className="h-3.5 w-3.5" /> Settings
          </button>
        )}
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {/* Funnel */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-11">
        {FUNNEL.map(s => {
          const m = STAGE_META[s]
          const n = counts[s] ?? 0
          return (
            <button key={s} onClick={() => setStage(stage === s ? null : s)}
              className={cn('rounded-xl border bg-white p-2 text-left transition hover:shadow-sm',
                stage === s ? 'border-indigo-500 ring-2 ring-indigo-100' : 'border-slate-200', n === 0 && 'opacity-60')}>
              <span className="block truncate text-[10px] font-semibold uppercase tracking-wide text-slate-500">{m.emoji} {m.short}</span>
              <span className="block text-xl font-bold text-slate-800">{n}</span>
              <span className="mt-1 block h-1 rounded-full bg-slate-100">
                <span className={cn('block h-1 rounded-full', m.dot)} style={{ width: `${(n / maxCount) * 100}%` }} />
              </span>
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <span><b>{rows.length}</b> of {board?.rows.length ?? 0} trips{board?.truncated ? ' (window capped — narrow the dates)' : ''}</span>
        <label className="inline-flex items-center gap-1"><input type="checkbox" checked={lateOnly} onChange={e => setLateOnly(e.target.checked)} /> Late only ({board?.late ?? 0})</label>
        <label className="inline-flex items-center gap-1"><input type="checkbox" checked={warnOnly} onChange={e => setWarnOnly(e.target.checked)} /> With warnings ({board?.warned ?? 0})</label>
        <label className="inline-flex items-center gap-1"><input type="checkbox" checked={hideTests} onChange={e => setHideTests(e.target.checked)} /> Hide test bookings ({board?.tests ?? 0})</label>
        {stage && <button onClick={() => setStage(null)} className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700">{STAGE_META[stage].label} ✕</button>}
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[1100px] text-xs">
          <thead className="bg-slate-50 text-left text-[10px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Booking</th>
              <th className="px-3 py-2">Trip</th>
              <th className="px-3 py-2">Stage</th>
              <th className="px-3 py-2">Journey</th>
              <th className="px-3 py-2">Next</th>
              <th className="px-3 py-2">Confirmed by</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const j = r.journey
              return (
                <tr key={r.ref} className="border-t border-slate-100 align-top hover:bg-slate-50/60">
                  <td className="px-3 py-2">
                    <Link href={`/dashboard/bookings/${encodeURIComponent(r.ref)}`} className="font-semibold text-indigo-700 hover:underline">{r.ref}</Link>
                    {r.isNumber && r.isNumber !== r.ref && <span className="ml-1 text-slate-400">{r.isNumber}</span>}
                    <span className="block max-w-[220px] truncate text-slate-600">{r.lead ?? '—'}</span>
                    <span className="block max-w-[220px] truncate text-[10px] text-slate-400">{r.agent ?? ''}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {fmtDay(r.arrival)} → {fmtDay(r.departure)}
                    <span className={cn('block text-[10px]', j.daysToArrival <= 2 && j.daysToArrival >= 0 ? 'font-semibold text-red-600' : 'text-slate-400')}>
                      {j.daysToArrival > 0 ? `D-${j.daysToArrival}` : j.onGround ? `Day ${j.onGround.day}/${j.onGround.days}` : 'over'}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <StageChip stage={j.stage} label={j.stage === 'ON_GROUND' ? `Day ${j.onGround?.day ?? '?'}` : undefined} />
                    {j.lateCount > 0 && <span className="ml-1 rounded-full bg-red-50 px-1.5 text-[10px] font-semibold text-red-700">{j.lateCount} late</span>}
                    {j.hotelOnly && <span className="ml-1 text-[10px] text-slate-400">Hotel only</span>}
                    {j.flightOnly && <span className="ml-1 text-[10px] text-slate-400">Flight only</span>}
                  </td>
                  <td className="px-3 py-2"><GateStrip gates={j.gates} /></td>
                  <td className="max-w-[340px] px-3 py-2 text-slate-600">
                    {j.next?.text ?? '—'}
                    {j.warnings.slice(0, 2).map(w => (
                      <span key={w} className="mt-0.5 flex items-start gap-1 text-[10px] text-amber-700"><AlertTriangle className="mt-px h-3 w-3 shrink-0" /> {w}</span>
                    ))}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {j.confirmedBy
                      ? <span title={`${j.confirmedBy.how}${j.confirmedBy.detail ? ` — ${j.confirmedBy.detail}` : ''}`}><UserCheck className="mr-1 inline h-3 w-3 text-blue-500" />{j.confirmedBy.by ?? 'staff'}<span className="block text-[10px] text-slate-400">{fmtWhen(j.confirmedBy.at)}</span></span>
                      : <span className="text-slate-400">—</span>}
                  </td>
                </tr>
              )
            })}
            {!rows.length && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-400">{loading ? 'Loading…' : 'No trips match'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {board && (
        <JourneySettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} initial={board.settings}
          onSaved={() => { setSettingsOpen(false); void load() }} />
      )}
    </div>
  )
}

function JourneySettingsModal({ open, onClose, initial, onSaved }: {
  open: boolean; onClose: () => void; initial: JourneySettings; onSaved: () => void
}) {
  const [s, setS] = useState(initial)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) setS(initial) }, [open, initial])

  const num = (k: keyof JourneySettings, label: string, unit: string) => (
    <label className="flex items-center justify-between gap-3 text-sm text-slate-700">
      {label}
      <span className="flex items-center gap-1 text-xs text-slate-500">
        <input type="number" min={0} max={k === 'confirmDueHours' ? 336 : 30} value={s[k] as number}
          onChange={e => setS({ ...s, [k]: Number(e.target.value) })} className="w-16 rounded-md border border-slate-300 px-2 py-1 text-sm" />
        {unit}
      </span>
    </label>
  )

  const save = async () => {
    setSaving(true)
    try {
      const res = await fetch('/api/journey/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) })
      const j = await readApiResponse(res)
      if (!j.success) throw new Error(j.error ?? 'Could not save')
      toast.success('Journey settings saved')
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Trip Journey settings" size="md"
      footer={<div className="flex justify-end gap-2">
        <button onClick={onClose} className="btn btn-secondary btn-sm">Cancel</button>
        <button onClick={() => void save()} disabled={saving} className="btn btn-primary btn-sm">{saving ? 'Saving…' : 'Save'}</button>
      </div>}>
      <div className="space-y-3">
        <p className="text-xs text-slate-500">When each step turns <b className="text-red-600">late</b>. Nothing here sends anything or changes a booking.</p>
        {num('confirmDueHours', 'Booking Confirmed within', 'hours of arriving in OPS')}
        {num('reconfirmDueDays', 'Reconfirmed by', 'days before arrival')}
        {num('qc1DueDays', 'QC1 Pass by', 'days before arrival')}
        {num('qc2DueDays', 'QC2 Pass by', 'days before arrival')}
        {num('readyDueDays', 'Ready for Trip by', 'days before arrival')}
        <hr className="border-slate-100" />
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={s.classicStatusCountsAsReconfirmed} onChange={e => setS({ ...s, classicStatusCountsAsReconfirmed: e.target.checked })} />
          <span>The classic “Client Confirmed” status counts as Reconfirmed<span className="block text-xs text-slate-500">Off = only a real contact counts: AI call, final-agenda email/WhatsApp, or a manual mark.</span></span>
        </label>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={s.agendaEmailCounts} onChange={e => setS({ ...s, agendaEmailCounts: e.target.checked })} />
          <span>An agenda email counts as “Agenda sent” for QC1<span className="block text-xs text-slate-500">Off = only WhatsApp (automatic or marked by hand) counts.</span></span>
        </label>
      </div>
    </Modal>
  )
}
