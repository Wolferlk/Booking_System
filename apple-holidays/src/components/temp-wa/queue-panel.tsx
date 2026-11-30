'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle, BedDouble, Car, CheckCheck, FileCheck2, FileText, Link2, Loader2, Map as MapIcon, Play, Plane,
  RefreshCw, Search, Star, Sun, Unlink, X,
} from 'lucide-react'
import { countryFlag } from '@/lib/country-detection'
import type { OperationCountry } from '@prisma/client'
import {
  COUNTRY_FILTERS, KIND_INFO, QUEUE_KINDS,
  type ChannelFilter, type CountryFilter, type ItemStatus, type QueueItem, type QueueResponse, type TempKind,
} from '@/lib/temp-wa/shared'
import { api, errText, localToday, plusDays, shortDay, stamp } from './client'

export const KIND_ICON: Record<TempKind, typeof Sun> = {
  daily: Sun, day7: FileText, day3: FileCheck2, driver: Car, feedback: Star, flights: Plane, hotels: BedDouble, itinerary: MapIcon,
}
export const KIND_TINT: Record<TempKind, string> = {
  daily: 'from-amber-400 to-orange-500', day7: 'from-sky-400 to-blue-600', day3: 'from-indigo-400 to-violet-600',
  driver: 'from-emerald-400 to-green-600', feedback: 'from-pink-400 to-rose-600', flights: 'from-cyan-400 to-sky-600',
  hotels: 'from-rose-400 to-pink-600', itinerary: 'from-lime-400 to-emerald-600',
}
export const STATUS_CHIP: Record<ItemStatus, { label: string; cls: string }> = {
  pending:     { label: 'Pending',           cls: 'bg-amber-100 text-amber-800' },
  failed_temp: { label: 'Failed — retry',    cls: 'bg-rose-100 text-rose-700' },
  sent_temp:   { label: 'Sent here',         cls: 'bg-emerald-100 text-emerald-800' },
  sent_api:    { label: 'Sent by API',       cls: 'bg-sky-100 text-sky-800' },
}

type Range = 'today' | 'tomorrow' | 'd3' | 'week'
const RANGES: { key: Range; label: string }[] = [
  { key: 'today', label: 'Today' }, { key: 'tomorrow', label: 'Tomorrow' }, { key: 'd3', label: '3 days' }, { key: 'week', label: 'Week' },
]
type Show = 'open' | 'all' | 'sent'

const STORE_KEY = 'tempwa.queue.filters'
interface Filters { range: Range; countries: CountryFilter[]; channel: ChannelFilter | null; kinds: TempKind[]; show: Show }
const DEFAULTS: Filters = { range: 'today', countries: [], channel: null, kinds: ['daily', 'day7', 'day3', 'driver'], show: 'open' }

function readFilters(): Filters {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') } } catch { return DEFAULTS }
}

export function QueuePanel({ sessionId, selectedKey, reloadKey, onPick, onStartRun }: {
  sessionId: string | null
  selectedKey: string | null
  reloadKey: number
  onPick: (item: QueueItem) => void
  onStartRun: (items: QueueItem[]) => void
}) {
  const [f, setF] = useState<Filters>(DEFAULTS)
  const [ready, setReady] = useState(false)
  const [q, setQ] = useState('')
  const [data, setData] = useState<QueueResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { setF(readFilters()); setReady(true) }, [])
  useEffect(() => { if (ready) localStorage.setItem(STORE_KEY, JSON.stringify(f)) }, [f, ready])

  const span = useMemo(() => {
    const t = localToday()
    if (f.range === 'tomorrow') return { from: plusDays(t, 1), days: 1 }
    if (f.range === 'd3') return { from: t, days: 3 }
    if (f.range === 'week') return { from: t, days: 7 }
    return { from: t, days: 1 }
  }, [f.range])

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    const params = new URLSearchParams({
      from: span.from, days: String(span.days), kinds: f.kinds.join(','), countries: f.countries.join(','),
      ...(f.channel ? { channel: f.channel } : {}), ...(q.trim() ? { q: q.trim() } : {}),
    })
    const res = await api<QueueResponse>(`/api/temp-wa/queue?${params}`)
    if (res.success && res.data) { setData(res.data); setError(null) } else setError(errText(res.error))
    setLoading(false)
  }, [span, f.kinds, f.countries, f.channel, q])

  useEffect(() => {
    if (!ready) return
    const t = setTimeout(() => load(), q ? 350 : 0)
    return () => clearTimeout(t)
  }, [load, ready, reloadKey, q])

  useEffect(() => {
    const t = setInterval(() => load(true), 90_000)
    return () => clearInterval(t)
  }, [load])

  const shown = useMemo(() => (data?.items ?? []).filter(i =>
    f.show === 'all' ? true : f.show === 'sent' ? i.status === 'sent_temp' || i.status === 'sent_api' : i.status === 'pending' || i.status === 'failed_temp',
  ), [data, f.show])

  const byDay = useMemo(() => {
    const m = new Map<string, QueueItem[]>()
    for (const i of shown) m.set(i.date, [...(m.get(i.date) ?? []), i])
    return Array.from(m.entries())
  }, [shown])

  const runnable = useMemo(() => (data?.items ?? []).filter(i =>
    (i.status === 'pending' || i.status === 'failed_temp') && i.links.some(l => l.sessionId === sessionId),
  ), [data, sessionId])

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v])
  const today = localToday()

  return (
    <aside className="flex w-[350px] shrink-0 flex-col border-r border-slate-200/80 bg-white/95">
      <div className="shrink-0 space-y-2.5 border-b border-slate-100 px-3.5 pb-3 pt-3">
        <div className="flex items-center justify-between">
          <p className="text-[13px] font-extrabold tracking-tight text-slate-900">Pending messages</p>
          <button onClick={() => load()} title="Refresh" className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-emerald-600">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
          {RANGES.map(r => (
            <button key={r.key} onClick={() => setF(p => ({ ...p, range: r.key }))}
              className={`rounded-lg py-1 text-[11.5px] font-bold transition ${f.range === r.key ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
              {r.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1">
          {COUNTRY_FILTERS.map(c => (
            <Chip key={c.key} on={f.countries.includes(c.key)} onClick={() => setF(p => ({ ...p, countries: toggle(p.countries, c.key) }))}>
              <span>{c.flag}</span> {c.label}
            </Chip>
          ))}
          <span className="mx-0.5 w-px self-stretch bg-slate-200" />
          {(['B2B', 'B2C'] as const).map(ch => (
            <Chip key={ch} on={f.channel === ch} onClick={() => setF(p => ({ ...p, channel: p.channel === ch ? null : ch }))}>{ch}</Chip>
          ))}
        </div>

        <div className="flex flex-wrap gap-1">
          {QUEUE_KINDS.map(k => {
            const Icon = KIND_ICON[k]
            return (
              <Chip key={k} on={f.kinds.includes(k)} onClick={() => setF(p => ({ ...p, kinds: p.kinds.includes(k) && p.kinds.length === 1 ? p.kinds : toggle(p.kinds, k) }))}>
                <Icon className="h-3 w-3" /> {KIND_INFO[k].short}
              </Chip>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Ref, IS number or guest"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-7 text-[12px] outline-none transition focus:border-emerald-300 focus:bg-white" />
            {q && <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"><X className="h-3.5 w-3.5" /></button>}
          </div>
          <select value={f.show} onChange={e => setF(p => ({ ...p, show: e.target.value as Show }))}
            className="rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-[11.5px] font-semibold text-slate-600 outline-none">
            <option value="open">To send</option>
            <option value="sent">Sent</option>
            <option value="all">All</option>
          </select>
        </div>

        {data && (
          <div className="grid grid-cols-4 gap-1 text-center">
            <Stat n={data.counts.pending} label="To send" tone="text-amber-700" />
            <Stat n={data.counts.sentTemp} label="Sent here" tone="text-emerald-700" />
            <Stat n={data.counts.sentApi} label="By API" tone="text-sky-700" />
            <Stat n={data.counts.noChat} label="No chat" tone="text-rose-600" />
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
        {error && <p className="m-2 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
        {!error && !loading && shown.length === 0 && (
          <div className="mt-10 px-6 text-center text-xs text-slate-400">
            <CheckCheck className="mx-auto mb-2 h-8 w-8 text-emerald-300" />
            {f.show === 'open' ? 'Nothing left to send for these filters.' : 'Nothing here for these filters.'}
          </div>
        )}
        {byDay.map(([day, list]) => (
          <section key={day} className="mb-3">
            <p className="sticky top-0 z-10 -mx-2.5 mb-1.5 bg-white/95 px-3.5 py-1 text-[10.5px] font-bold uppercase tracking-wider text-slate-400 backdrop-blur">
              {day === today ? 'Today' : day === plusDays(today, 1) ? 'Tomorrow' : shortDay(day)} · {shortDay(day)} · {list.length}
            </p>
            <div className="space-y-1.5">
              {list.map(i => <QueueCard key={i.key} item={i} sessionId={sessionId} active={i.key === selectedKey} onClick={() => onPick(i)} />)}
            </div>
          </section>
        ))}
        {data?.truncated && <p className="px-3 pb-3 text-center text-[11px] text-slate-400">Showing the first results only. Narrow the filters to see the rest.</p>}
      </div>

      <div className="shrink-0 border-t border-slate-100 p-2.5">
        <button
          disabled={!runnable.length}
          onClick={() => onStartRun(runnable)}
          title={runnable.length ? 'Walk through each pending message with its chat open, one key per send' : 'Link pending bookings to chats on this phone first'}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-green-600 py-2.5 text-[13px] font-bold text-white shadow-lg shadow-emerald-500/25 transition hover:brightness-105 disabled:cursor-not-allowed disabled:from-slate-300 disabled:to-slate-300 disabled:shadow-none"
        >
          <Play className="h-4 w-4" /> Start Send Run {runnable.length ? `(${runnable.length} ready)` : ''}
        </button>
      </div>
    </aside>
  )
}

function QueueCard({ item: i, sessionId, active, onClick }: { item: QueueItem; sessionId: string | null; active: boolean; onClick: () => void }) {
  const Icon = KIND_ICON[i.kind]
  const here = i.links.filter(l => l.sessionId === sessionId)
  const chip = STATUS_CHIP[i.status]
  return (
    <button onClick={onClick}
      className={`group w-full rounded-xl border p-2.5 text-left transition ${active ? 'border-emerald-400 bg-emerald-50/70 shadow-sm ring-1 ring-emerald-300' : 'border-slate-200/80 bg-white hover:border-emerald-200 hover:bg-emerald-50/30'}`}>
      <div className="flex items-start gap-2.5">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white shadow-sm ${KIND_TINT[i.kind]}`}>
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[12.5px] font-extrabold text-slate-900">{i.shownRef}</span>
            <span className="shrink-0 text-[12px]">{countryFlag(i.country as OperationCountry | null)}</span>
            <span className={`shrink-0 rounded px-1 py-px text-[9px] font-bold ${i.channel === 'B2C' ? 'bg-fuchsia-100 text-fuchsia-700' : 'bg-slate-100 text-slate-600'}`}>{i.channel}</span>
            <span className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold ${chip.cls}`}>{chip.label}</span>
          </div>
          <p className="truncate text-[11.5px] text-slate-600">{i.leadName ?? 'Guest'}</p>
          <p className="mt-0.5 text-[11px] font-semibold text-slate-500">
            {KIND_INFO[i.kind].label}
            {i.dayNo ? ` · Day ${i.dayNo}` : ''}
            {i.statusAt ? <span className="font-normal text-slate-400"> · {stamp(i.statusAt)}</span> : null}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {here.length > 0 ? here.slice(0, 2).map(l => (
              <span key={l.id} className="inline-flex max-w-full items-center gap-1 truncate rounded-md bg-emerald-100/80 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                <Link2 className="h-2.5 w-2.5 shrink-0" /> <span className="truncate">{l.chatName ?? 'Chat'}</span>
              </span>
            )) : i.links.length > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                <Link2 className="h-2.5 w-2.5" /> On another phone
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                <Unlink className="h-2.5 w-2.5" /> No chat linked
              </span>
            )}
            {i.status === 'failed_temp' && <AlertTriangle className="h-3 w-3 text-rose-500" />}
          </div>
        </div>
      </div>
    </button>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${on ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-700'}`}>
      {children}
    </button>
  )
}

function Stat({ n, label, tone }: { n: number; label: string; tone: string }) {
  return (
    <div className="rounded-lg bg-slate-50 py-1">
      <p className={`text-[15px] font-extrabold leading-tight ${tone}`}>{n}</p>
      <p className="text-[9.5px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
    </div>
  )
}

export function LoadingRow() {
  return <div className="flex items-center justify-center py-8 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>
}
