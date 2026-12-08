'use client'

/**
 * VN Suppliers → Requests: every VN service in a date window in five lanes —
 * Need supplier · To request · Waiting · Confirmed · Declined → reassign — with
 * the AI's reading of supplier replies and one-click fixes.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  AlertTriangle, Bot, CalendarRange, CheckCircle2, ChevronRight, Eye, Hourglass, Loader2, Mail, RefreshCw,
  Repeat2, Search, Sparkles, UserPlus,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { AI_DECISION_LABEL, KIND_CONFIG, SERVICE_KINDS, longDate, type ProviderSuggestion, type ServiceKind } from '@/lib/vn-services/shared'
import type { BoardData, BoardLane, BoardRow } from '@/lib/vn-services/board'
import { KindTile } from '@/components/agenda/vn-services/parts'
import { ProviderInput } from '@/components/agenda/vn-services/service-editor'

const LANES: { id: BoardLane; label: string; hint: string; icon: typeof Mail; tone: string; bar: string }[] = [
  { id: 'NEED_SUPPLIER', label: 'Need supplier', hint: 'No supplier picked yet',          icon: UserPlus,      tone: 'text-violet-700 bg-violet-50 ring-violet-200',   bar: 'bg-violet-500' },
  { id: 'TO_REQUEST',    label: 'To request',    hint: 'Supplier set, not emailed',       icon: Mail,          tone: 'text-slate-700 bg-slate-50 ring-slate-200',      bar: 'bg-slate-400' },
  { id: 'WAITING',       label: 'Waiting',       hint: 'Emailed — no answer yet',         icon: Hourglass,     tone: 'text-amber-700 bg-amber-50 ring-amber-200',      bar: 'bg-amber-500' },
  { id: 'DECLINED',      label: 'Declined',      hint: 'Supplier can’t — reassign',       icon: Repeat2,       tone: 'text-rose-700 bg-rose-50 ring-rose-200',         bar: 'bg-rose-500' },
  { id: 'CONFIRMED',     label: 'Confirmed',     hint: 'Supplier confirmed',              icon: CheckCircle2,  tone: 'text-emerald-700 bg-emerald-50 ring-emerald-200', bar: 'bg-emerald-500' },
]

const DAY = 86_400_000
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const LANE_PARAM: Record<string, BoardLane> = {
  need: 'NEED_SUPPLIER', request: 'TO_REQUEST', waiting: 'WAITING', declined: 'DECLINED', confirmed: 'CONFIRMED',
}

export default function RequestsBoard({ initialLane }: { initialLane?: string | null }) {
  const [from, setFrom] = useState(() => ymd(new Date(Date.now() - DAY)))
  const [to, setTo] = useState(() => ymd(new Date(Date.now() + 45 * DAY)))
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<ServiceKind | null>(null)
  const [focus, setFocus] = useState<BoardLane | null>(initialLane ? LANE_PARAM[initialLane] ?? null : null)
  const [data, setData] = useState<(BoardData & { canEdit: boolean }) | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/vn-suppliers/board?from=${from}&to=${to}&q=${encodeURIComponent(q.trim())}`)
      const j = await res.json()
      if (j.success) setData(j.data)
      else toast.error(j.error || 'Could not load')
    } finally {
      setLoading(false)
    }
  }, [from, to, q])

  useEffect(() => { const t = setTimeout(() => { void load() }, 250); return () => clearTimeout(t) }, [load])

  const rows = useMemo(() => (data?.rows ?? []).filter(r => !kind || r.kind === kind), [data, kind])
  const byLane = useMemo(() => {
    const m: Record<BoardLane, BoardRow[]> = { NEED_SUPPLIER: [], TO_REQUEST: [], WAITING: [], DECLINED: [], CONFIRMED: [] }
    for (const r of rows) m[r.lane].push(r)
    return m
  }, [rows])
  const total = rows.length || 1
  const pctConfirmed = Math.round((byLane.CONFIRMED.length / total) * 100)

  if (data && !data.installed) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">
        The VN services tables are not on this database yet — the request board fills once
        <code className="mx-1 rounded bg-white px-1">prisma/sql/apply-vn-agenda-services.sh</code> has been run.
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* KPI band */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <div className="col-span-2 flex items-center gap-4 rounded-2xl bg-gradient-to-br from-teal-600 to-sky-800 p-4 text-white shadow-sm md:col-span-1 xl:col-span-1">
          <div className="relative h-14 w-14">
            <svg viewBox="0 0 36 36" className="h-14 w-14 -rotate-90">
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="rgba(255,255,255,.2)" strokeWidth="4" />
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round"
                strokeDasharray={`${(pctConfirmed / 100) * 97.4} 97.4`} />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-sm font-black">{pctConfirmed}%</span>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-widest text-teal-100">Confirmed</p>
            <p className="text-lg font-bold">{byLane.CONFIRMED.length}/{rows.length}</p>
            <p className="text-[11px] text-teal-100">{data?.counts.bookings ?? 0} bookings</p>
          </div>
        </div>
        {LANES.filter(l => l.id !== 'CONFIRMED').map(l => (
          <button key={l.id} onClick={() => setFocus(f => (f === l.id ? null : l.id))}
            className={cn('rounded-2xl p-4 text-left ring-1 transition-all hover:shadow-md', l.tone, focus === l.id && 'ring-2 shadow-md')}>
            <div className="flex items-center gap-2"><l.icon className="h-4 w-4" /><span className="text-xs font-semibold">{l.label}</span></div>
            <p className="mt-1 text-2xl font-black tabular-nums">{byLane[l.id].length}</p>
            <p className="text-[11px] opacity-70">{l.hint}</p>
          </button>
        ))}
        <div className="rounded-2xl bg-violet-50 p-4 ring-1 ring-violet-200">
          <div className="flex items-center gap-2 text-violet-700"><Bot className="h-4 w-4" /><span className="text-xs font-semibold">AI needs a look</span></div>
          <p className="mt-1 text-2xl font-black tabular-nums text-violet-800">{data?.counts.aiNeedsLook ?? 0}</p>
          <p className="text-[11px] text-violet-600">{data?.counts.openedNotAnswered ?? 0} opened, not answered</p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <CalendarRange className="h-4 w-4 text-slate-400" />
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
        <span className="text-slate-400">→</span>
        <input type="date" value={to} onChange={e => setTo(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
        <div className="relative ml-1 min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tour code, service or supplier…"
            className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-sm" />
        </div>
        <div className="flex flex-wrap gap-1">
          <button onClick={() => setKind(null)} className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', !kind ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')}>All</button>
          {SERVICE_KINDS.map(k => (
            <button key={k} onClick={() => setKind(x => (x === k ? null : k))}
              className={cn('rounded-full border px-2.5 py-1 text-xs font-semibold', kind === k ? 'bg-slate-800 text-white border-slate-800' : KIND_CONFIG[k].tone.chip)}>
              {KIND_CONFIG[k].label}
            </button>
          ))}
        </div>
        <button onClick={() => void load()} className="ml-auto flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-100">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}Refresh
        </button>
      </div>

      {/* Lanes */}
      <div className={cn('grid gap-4', focus ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-5')}>
        {LANES.filter(l => !focus || l.id === focus).map(l => (
          <div key={l.id} className="flex min-h-[200px] flex-col rounded-2xl bg-slate-100/70 p-2">
            <div className="flex items-center gap-2 px-2 py-1.5">
              <span className={cn('h-2 w-2 rounded-full', l.bar)} />
              <span className="text-xs font-bold uppercase tracking-wide text-slate-600">{l.label}</span>
              <span className="rounded-full bg-white px-1.5 text-[11px] font-bold text-slate-500">{byLane[l.id].length}</span>
              {focus && <button onClick={() => setFocus(null)} className="ml-auto text-[11px] font-semibold text-teal-700 hover:underline">Show all lanes</button>}
            </div>
            <div className={cn('space-y-2', focus ? 'grid grid-cols-1 gap-2 space-y-0 md:grid-cols-2 xl:grid-cols-3' : 'max-h-[70vh] overflow-y-auto')}>
              {byLane[l.id].slice(0, 200).map(r => (
                <BoardCard key={r.id} r={r} canEdit={!!data?.canEdit} onChanged={load} />
              ))}
              {!byLane[l.id].length && <p className="px-2 py-6 text-center text-xs text-slate-400">{loading ? 'Loading…' : 'Nothing here'}</p>}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function BoardCard({ r, canEdit, onChanged }: { r: BoardRow; canEdit: boolean; onChanged: () => void }) {
  const [assigning, setAssigning] = useState(false)
  const [name, setName] = useState('')
  const [pick, setPick] = useState<ProviderSuggestion | null>(null)
  const [busy, setBusy] = useState(false)
  const v = r.request?.aiVerdict
  const agendaUrl = `/dashboard/bookings/${encodeURIComponent(r.bookingRef)}/agenda?vnRequest=${encodeURIComponent(r.id)}`

  const post = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true)
    try {
      const res = await fetch(`/api/bookings/${encodeURIComponent(r.bookingRef)}/vn-services/requests`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const j = await res.json()
      if (!j.success) { toast.error(j.error || 'Failed'); return }
      toast.success(j.message || ok)
      setAssigning(false); setName(''); setPick(null)
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn('rounded-xl border bg-white p-3 shadow-sm transition-shadow hover:shadow-md',
      r.lane === 'DECLINED' ? 'border-rose-200' : r.aiNeedsLook ? 'border-violet-300' : 'border-slate-200')}>
      <div className="flex items-start gap-2">
        <KindTile kind={r.kind} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-800" title={r.title}>{r.kind === 'TICKET' && r.quantity > 1 ? `${r.quantity}× ` : ''}{r.title}</p>
          <p className="text-[11px] text-slate-500">{longDate(r.serviceDate)}{r.timeFrom ? ` · ${r.timeFrom}` : ''}</p>
        </div>
        <Link href={agendaUrl} className="flex-shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-teal-100 hover:text-teal-800">
          {r.bookingRef}
        </Link>
      </div>
      <p className="mt-1.5 truncate text-[11px] text-slate-500">
        {r.booking?.leadName ?? '—'}{r.booking?.agent ? ` · ${r.booking.agent}` : ''}
      </p>
      {r.providerName && (
        <p className="mt-1 truncate text-xs font-medium text-slate-700">
          {r.providerName}{r.confirmationRef ? <span className="ml-1 text-emerald-600">#{r.confirmationRef}</span> : null}
        </p>
      )}
      {r.request && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
          <Mail className="h-3 w-3" />sent {new Date(r.request.sentAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
          {r.request.openedAt && <span className="inline-flex items-center gap-0.5 text-sky-600"><Eye className="h-3 w-3" />opened</span>}
          {r.request.notifiedAt && <span className="text-rose-600">· desk alerted</span>}
        </div>
      )}
      {r.lane === 'DECLINED' && r.request?.answer?.note && (
        <p className="mt-1.5 rounded-lg bg-rose-50 px-2 py-1 text-[11px] text-rose-700">“{r.request.answer.note}”</p>
      )}
      {v && (
        <div className="mt-1.5 rounded-lg bg-violet-50/60 px-2 py-1.5 text-[11px]">
          <span className={cn('inline-flex rounded-full border px-1.5 py-px text-[10px] font-semibold', AI_DECISION_LABEL[v.decision].chip)}>{AI_DECISION_LABEL[v.decision].label}</span>
          <span className="ml-1 text-slate-500">{Math.round(v.confidence * 100)}%</span>
          {v.reason && <p className="mt-0.5 text-slate-600">{v.reason}</p>}
        </div>
      )}

      {canEdit && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {r.aiNeedsLook && r.request && (v?.decision === 'APPROVED' || v?.decision === 'REJECTED' || v?.decision === 'PARTIAL') && (
            <button disabled={busy} onClick={() => post({ action: 'apply-ai', requestId: r.request!.id }, 'Applied')}
              className="flex items-center gap-1 rounded-md bg-violet-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
              <Sparkles className="h-3 w-3" />Accept AI
            </button>
          )}
          {(r.lane === 'DECLINED' || r.lane === 'NEED_SUPPLIER') && !assigning && (
            <button onClick={() => setAssigning(true)}
              className={cn('flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-white',
                r.lane === 'DECLINED' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-violet-600 hover:bg-violet-700')}>
              {r.lane === 'DECLINED' ? <Repeat2 className="h-3 w-3" /> : <UserPlus className="h-3 w-3" />}
              {r.lane === 'DECLINED' ? 'Reassign' : 'Pick supplier'}
            </button>
          )}
          {(r.lane === 'TO_REQUEST' || r.lane === 'WAITING') && (
            <Link href={agendaUrl} className="flex items-center gap-1 rounded-md bg-teal-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-teal-700">
              <Mail className="h-3 w-3" />{r.lane === 'TO_REQUEST' ? 'Request' : 'Open request'}<ChevronRight className="h-3 w-3" />
            </Link>
          )}
          {r.lane === 'WAITING' && r.request && (
            <button disabled={busy} onClick={() => post({ action: 'recheck', requestId: r.request!.id }, 'Checked')}
              className="flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}Check mail
            </button>
          )}
        </div>
      )}
      {assigning && (
        <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2">
          <ProviderInput bookingRef={r.bookingRef} kind={r.kind} value={name}
            onChange={x => { setName(x); if (pick && pick.name !== x) setPick(null) }} onPick={p => { setName(p.name); setPick(p) }} />
          <div className="flex justify-end gap-1.5">
            <button onClick={() => setAssigning(false)} className="rounded-md px-2 py-1 text-[11px] text-slate-500 hover:bg-white">Cancel</button>
            <button disabled={busy || !name.trim()}
              onClick={() => post({
                action: 'reassign', serviceId: r.id, providerName: name.trim(),
                contactName: pick?.contactName ?? null, contactPhone: pick?.phone ?? null, contactEmail: pick?.email ?? null,
              }, 'Reassigned')}
              className="flex items-center gap-1 rounded-md bg-teal-600 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-40">
              {busy && <Loader2 className="h-3 w-3 animate-spin" />}Save
            </button>
          </div>
          {r.lane === 'DECLINED' && <p className="flex items-center gap-1 text-[10px] text-slate-500"><AlertTriangle className="h-3 w-3" />Goes back to “To request” under the new supplier.</p>}
        </div>
      )}
    </div>
  )
}
