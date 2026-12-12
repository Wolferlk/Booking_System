'use client'

/** One person's performance for the window: scorecard, every metric, hours and timeline. */
import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, Loader2, Mail, X } from 'lucide-react'
import type { PersonRow, TeamReport } from '@/lib/team-performance/compute'
import { METRIC, METRICS, METRIC_GROUPS, STAR_WORD, fmtMinutes, type MetricKey } from '@/lib/team-performance/metrics'
import { clock, prettyDay } from '@/lib/team-performance/window'
import { Avatar, Stars, Trend, num } from './ui'

interface Item { at: string; metric: MetricKey | null; text: string }

const timeIn = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
const dayIn = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))

export default function PersonDrawer({ person: r, report, qs, onClose, onPreview }: {
  person: PersonRow; report: TeamReport; qs: string; onClose: () => void; onPreview: (key: string) => void
}) {
  const [items, setItems] = useState<Item[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [filter, setFilter] = useState<MetricKey | 'all'>('all')
  const tz = report.timezone
  const single = report.window.days === 1

  useEffect(() => {
    let live = true
    setItems(null); setErr(null)
    fetch(`/api/team-performance/person?${qs}&key=${encodeURIComponent(r.key)}`)
      .then(res => res.json())
      .then(j => { if (!live) return; if (j.success) setItems(j.data.items); else setErr(j.error ?? 'Could not load') })
      .catch(() => live && setErr('Could not load'))
    return () => { live = false }
  }, [qs, r.key])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const grouped = useMemo(() => {
    const list = (items ?? []).filter(i => filter === 'all' || i.metric === filter)
    const out = new Map<string, Item[]>()
    for (const i of list) { const d = dayIn(i.at, tz); out.set(d, [...(out.get(d) ?? []), i]) }
    return Array.from(out.entries())
  }, [items, filter, tz])

  const metrics = METRICS.filter(m => r.counts[m.key] > 0)
  const totalGroup = METRIC_GROUPS.reduce((t, g) => t + r.pointsByGroup[g.id], 0) || 1
  const hourMax = Math.max(1, ...r.byHour)
  const pace = report.team.medianPoints > 0 ? Math.round((r.points / report.team.medianPoints) * 100) : null
  const logsHref = `/dashboard/logs?actor=${encodeURIComponent(r.name)}&from=${report.window.fromDate}${single ? '' : `&to=${report.window.toDate}`}`

  return (
    <div className="fixed inset-0 z-[55] flex justify-end bg-slate-900/30 backdrop-blur-[1px]" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="flex h-full w-full max-w-xl flex-col overflow-hidden bg-white shadow-2xl">
        <div className="relative bg-gradient-to-br from-indigo-950 via-indigo-700 to-violet-600 px-5 pb-5 pt-4 text-white">
          <button type="button" onClick={onClose} className="absolute right-3 top-3 rounded-lg p-1.5 text-indigo-200 hover:bg-white/10"><X className="h-4 w-4" /></button>
          <div className="flex items-center gap-4">
            <Avatar k={r.key} name={r.name} size="lg" ring="ring-2 ring-white/40" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xl font-extrabold">{r.name}</p>
              <p className="text-[12px] text-indigo-200">{r.role?.replace(/_/g, ' ').toLowerCase() ?? 'no OPS account'}{r.country && r.country !== 'ALL' ? ` · ${r.country.toLowerCase()}` : ''} · {report.window.label}</p>
              <div className="mt-1 flex items-center gap-2 text-[12px]"><Stars n={r.stars} /> <span className="text-indigo-100">{STAR_WORD[r.stars]}</span></div>
            </div>
            <div className="text-right">
              <p className="text-3xl font-black tabular-nums">{num(r.points)}</p>
              <p className="text-[11px] text-indigo-200">points · #{r.rank}</p>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-4 gap-2 text-center">
            {[
              ['Rank', `#${r.rank}`],
              ['Team pace', pace === null ? '—' : `${pace}%`],
              [single ? 'In → out' : 'Avg in → out', r.first !== null && r.last !== null ? `${clock(r.first)}–${clock(r.last)}` : '—'],
              ['Active', fmtMinutes(r.activeMinutes)],
            ].map(([l, v]) => (
              <div key={l} className="rounded-xl bg-white/10 px-2 py-2">
                <p className="text-[9.5px] font-bold uppercase tracking-wider text-indigo-200">{l}</p>
                <p className="text-[13.5px] font-bold tabular-nums">{v}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Trend pct={r.deltaPct} />
            <span className="text-[11.5px] text-slate-500">previous {num(r.prevPoints)} pts{r.prevRank ? ` · was #${r.prevRank}` : ''}</span>
            <span className="text-[11.5px] text-slate-400">· {r.actions} actions · {r.bookings} bookings{r.onlineMinutes ? ` · online ${fmtMinutes(r.onlineMinutes)}` : ''}{!single ? ` · ${r.activeDays} days` : ''}</span>
          </div>
          {r.highlights.length > 0 && <div className="flex flex-wrap gap-1.5">{r.highlights.map(h => <span key={h} className="rounded-full bg-amber-50 px-2.5 py-1 text-[11.5px] font-medium text-amber-800">{h}</span>)}</div>}

          {/* Where the points came from */}
          <section>
            <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">Where the points came from</h4>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100">
              {METRIC_GROUPS.map(g => <span key={g.id} style={{ width: `${(r.pointsByGroup[g.id] / totalGroup) * 100}%`, background: g.color }} title={`${g.label}: ${r.pointsByGroup[g.id]} pts`} />)}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-slate-500">
              {METRIC_GROUPS.filter(g => r.pointsByGroup[g.id] > 0).map(g => <span key={g.id} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: g.color }} />{g.label} {num(r.pointsByGroup[g.id])}</span>)}
            </div>
          </section>

          {/* Every metric */}
          <section>
            <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">What they did</h4>
            {metrics.length === 0 ? <p className="text-[12px] text-slate-400">No counted actions — only online time.</p> : (
              <div className="grid grid-cols-2 gap-2">
                {metrics.map(m => (
                  <button key={m.key} type="button" onClick={() => setFilter(f => (f === m.key ? 'all' : m.key))}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition ${filter === m.key ? 'border-indigo-400 bg-indigo-50' : 'border-slate-100 bg-slate-50/60 hover:border-indigo-200'}`}>
                    <span className="text-base">{m.emoji}</span>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-slate-600">{m.label}</span>
                    <span className="text-[14px] font-extrabold tabular-nums text-slate-800">{num(r.counts[m.key])}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Hours */}
          <section>
            <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">Hours ({tz})</h4>
            <div className="flex h-16 items-end gap-[2px]">
              {r.byHour.map((v, h) => (
                <div key={h} className="flex h-full flex-1 flex-col items-center justify-end" title={`${String(h).padStart(2, '0')}:00 · ${v} actions`}>
                  <span className={`w-full rounded-t ${v ? 'bg-indigo-400' : 'bg-slate-100'}`} style={{ height: `${v ? Math.max(8, (v / hourMax) * 100) : 4}%` }} />
                </div>
              ))}
            </div>
            <div className="flex text-[9px] text-slate-400">{r.byHour.map((_, h) => <span key={h} className="flex-1 text-center">{h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>)}</div>
          </section>

          {!single && r.byDay.length > 1 && (
            <section>
              <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">Day by day</h4>
              <div className="overflow-hidden rounded-xl border border-slate-100">
                <table className="w-full text-[12px]">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-400"><tr><th className="px-3 py-1.5 text-left">Day</th><th className="px-2 text-right">Points</th><th className="px-2 text-right">Actions</th><th className="px-2 text-right">In → out</th><th className="px-3 text-right">Active</th></tr></thead>
                  <tbody>
                    {r.byDay.slice().reverse().map(d => (
                      <tr key={d.date} className="border-t border-slate-50">
                        <td className="px-3 py-1.5 text-slate-600">{prettyDay(d.date)}</td>
                        <td className="px-2 text-right font-bold text-indigo-700">{num(d.points)}</td>
                        <td className="px-2 text-right text-slate-600">{d.actions}</td>
                        <td className="px-2 text-right text-slate-500">{d.first !== null && d.last !== null ? `${clock(d.first)}–${clock(d.last)}` : '—'}</td>
                        <td className="px-3 text-right text-slate-500">{fmtMinutes(d.activeMinutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Timeline */}
          <section>
            <div className="mb-2 flex items-center gap-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Timeline{report.window.days > 31 ? ' (last 31 days)' : ''}</h4>
              {filter !== 'all' && <button type="button" onClick={() => setFilter('all')} className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700">{METRIC[filter].short} ×</button>}
            </div>
            {err ? <p className="text-[12px] text-rose-600">{err}</p> : !items ? (
              <p className="flex items-center gap-2 text-[12px] text-slate-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading actions…</p>
            ) : grouped.length === 0 ? <p className="text-[12px] text-slate-400">No recorded actions{filter !== 'all' ? ' of this kind' : ''} (online time only).</p> : (
              <div className="space-y-4">
                {grouped.map(([date, list]) => (
                  <div key={date}>
                    {!single && <p className="mb-1.5 text-[11px] font-bold text-slate-500">{prettyDay(date)} · {list.length}</p>}
                    <ol className="relative space-y-1 border-l border-slate-200 pl-4">
                      {list.slice(0, 200).map((i, idx) => (
                        <li key={`${i.at}-${idx}`} className="relative text-[12px]">
                          <span className="absolute -left-[21px] top-1 flex h-2.5 w-2.5 rounded-full border-2 border-white" style={{ background: i.metric ? METRIC_GROUPS.find(g => g.id === METRIC[i.metric!].group)!.color : '#cbd5e1' }} />
                          <span className="mr-2 font-mono text-[11px] text-slate-400">{timeIn(i.at, tz)}</span>
                          {i.metric && <span className="mr-1">{METRIC[i.metric].emoji}</span>}
                          <span className="text-slate-700">{i.text}</span>
                        </li>
                      ))}
                      {list.length > 200 && <li className="text-[11px] text-slate-400">+ {list.length - 200} more — open Booking Logs for all of them</li>}
                    </ol>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-slate-100 px-5 py-3">
          <button type="button" onClick={() => onPreview(r.key)} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700">
            <Mail className="h-3.5 w-3.5" /> Preview their report card
          </button>
          <a href={logsHref} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] font-medium text-slate-600 hover:bg-slate-50">
            <ExternalLink className="h-3.5 w-3.5" /> All their changes in Booking Logs
          </a>
        </div>
      </aside>
    </div>
  )
}
