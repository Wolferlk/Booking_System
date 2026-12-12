'use client'

/**
 * Booking Logs → Team performance.
 *
 * Who did what, per person, for a day / week / month / year: a score with a
 * 1–5 star rating against the team median, every action type counted, working
 * time (first → last, active, online), awards and category champions. Opens a
 * person drawer with their own timeline, previews the emails, exports Excel and
 * schedules automatic reports (Automate).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Award, CalendarDays, ChevronLeft, ChevronRight, Clock, Crown, Download, Eye, Info, Loader2, Mail, Moon,
  RefreshCw, Settings2, Sunrise, Timer, TrendingUp, Trophy, Users, Zap,
} from 'lucide-react'
import { useCountryFilter } from '@/hooks/use-country-filter'
import type { PersonRow, TeamReport } from '@/lib/team-performance/compute'
import { HEADLINE, METRIC, METRICS, METRIC_GROUPS, STAR_WORD, fmtMinutes, type MetricKey } from '@/lib/team-performance/metrics'
import { clock, isIsoDate, stepWindow, todayIn, windowFor, type DayWindow, type PeriodKind } from '@/lib/team-performance/window'
import { Avatar, Modal, Stars, Trend, num } from './ui'
import PersonDrawer from './person-drawer'
import AutomationStudio from './automation-studio'
import ScoringSettings from './scoring-settings'

const KINDS: { id: PeriodKind; label: string }[] = [
  { id: 'day', label: 'Day' }, { id: 'week', label: 'Week' }, { id: 'month', label: 'Month' }, { id: 'year', label: 'Year' }, { id: 'custom', label: 'Custom' },
]

type SortKey = 'points' | 'activeMinutes' | 'first' | MetricKey

export default function TeamPerformanceView({ initialFrom, initialTo }: { initialFrom?: string | null; initialTo?: string | null }) {
  const { countryFilter, ready } = useCountryFilter()
  const tz = 'Asia/Colombo'
  const [win, setWin] = useState<DayWindow>(() => {
    if (isIsoDate(initialFrom)) return windowFor(isIsoDate(initialTo) && initialTo !== initialFrom ? 'custom' : 'day', initialFrom, isIsoDate(initialTo) ? initialTo : initialFrom)
    return windowFor('day', todayIn(tz))
  })
  const [rep, setRep] = useState<TeamReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sort, setSort] = useState<SortKey>('points')
  const [open, setOpen] = useState<PersonRow | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [studio, setStudio] = useState(false)
  const [settings, setSettings] = useState(false)
  const [howOpen, setHowOpen] = useState(false)

  const qs = useMemo(() => {
    const p = new URLSearchParams()
    if (win.kind === 'custom') { p.set('from', win.fromDate); p.set('to', win.toDate) } else { p.set('kind', win.kind); p.set('anchor', win.fromDate) }
    if (countryFilter !== 'ALL') p.set('country', countryFilter)
    return p.toString()
  }, [win, countryFilter])

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const res = await fetch(`/api/team-performance?${qs}`)
      const j = await res.json().catch(() => ({}))
      if (!j.success) throw new Error(j.error ?? `Could not load (HTTP ${res.status})`)
      setRep(j.data)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load') } finally { setLoading(false) }
  }, [qs])

  useEffect(() => { if (ready) void load() }, [load, ready])

  const people = useMemo(() => {
    const list = [...(rep?.people ?? [])]
    const val = (r: PersonRow): number =>
      sort === 'points' ? r.points : sort === 'activeMinutes' ? r.activeMinutes : sort === 'first' ? -(r.first ?? 9999) : r.counts[sort]
    return list.sort((a, b) => val(b) - val(a) || b.points - a.points)
  }, [rep, sort])

  const byKey = useMemo(() => new Map((rep?.people ?? []).map(p => [p.key, p])), [rep])
  const star = rep?.spotlight.star ? byKey.get(rep.spotlight.star) : null
  const single = win.days === 1
  const maxPts = Math.max(1, ...people.map(p => p.points))
  const teamDelta = rep && rep.team.prevPoints > 0 ? Math.round(((rep.team.points - rep.team.prevPoints) / rep.team.prevPoints) * 100) : null
  const today = todayIn(tz)

  const setKind = (k: PeriodKind) => {
    if (k === 'custom') setWin(windowFor('custom', win.fromDate, win.toDate))
    else setWin(windowFor(k, win.kind === 'custom' ? win.toDate : win.fromDate))
  }

  return (
    <div className="space-y-5">
      {/* ── Controls */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm">
        <div className="flex rounded-xl bg-slate-100 p-1">
          {KINDS.map(k => (
            <button key={k.id} type="button" onClick={() => setKind(k.id)}
              className={`rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition ${win.kind === k.id ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{k.label}</button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setWin(stepWindow(win, -1))} className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
          <span className="min-w-[150px] text-center text-[13px] font-bold text-slate-800">{win.label}</span>
          <button type="button" onClick={() => setWin(stepWindow(win, 1))} disabled={win.toDate >= today}
            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button>
        </div>
        {win.kind === 'custom' ? (
          <div className="flex items-center gap-1 text-[12px] text-slate-500">
            <input type="date" value={win.fromDate} max={today} onChange={e => isIsoDate(e.target.value) && setWin(windowFor('custom', e.target.value, win.toDate))} className="rounded-lg border border-slate-200 px-2 py-1 text-[12.5px]" />
            →
            <input type="date" value={win.toDate} max={today} onChange={e => isIsoDate(e.target.value) && setWin(windowFor('custom', win.fromDate, e.target.value))} className="rounded-lg border border-slate-200 px-2 py-1 text-[12.5px]" />
          </div>
        ) : (
          <label className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[12px] text-slate-500">
            <CalendarDays className="h-3.5 w-3.5" />
            <input type="date" value={win.fromDate} max={today} onChange={e => isIsoDate(e.target.value) && setWin(windowFor(win.kind, e.target.value))} className="bg-transparent text-[12.5px] text-slate-700 focus:outline-none" />
          </label>
        )}
        {[['Today', () => setWin(windowFor('day', today))], ['Yesterday', () => setWin(windowFor('day', stepWindow(windowFor('day', today), -1).fromDate))]].map(([l, fn]) => (
          <button key={l as string} type="button" onClick={fn as () => void} className="rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-slate-500 hover:bg-slate-100">{l as string}</button>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => void load()} title="Refresh" className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </button>
          <a href={`/api/team-performance/export?${qs}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] font-medium text-slate-600 hover:bg-slate-50">
            <Download className="h-3.5 w-3.5" /> Excel
          </a>
          <button type="button" onClick={() => setPreview(`/api/team-performance/preview?${qs}`)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] font-medium text-slate-600 hover:bg-slate-50">
            <Eye className="h-3.5 w-3.5" /> Email preview
          </button>
          <button type="button" onClick={() => setSettings(true)} title="Scoring & settings" className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"><Settings2 className="h-4 w-4" /></button>
          <button type="button" onClick={() => setStudio(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 px-3.5 py-1.5 text-[12.5px] font-semibold text-white shadow-sm hover:from-indigo-700 hover:to-violet-700">
            <Zap className="h-3.5 w-3.5" /> Automate
          </button>
        </div>
      </div>

      {error && <p className="rounded-xl bg-rose-50 px-4 py-3 text-[13px] text-rose-700">{error}</p>}

      {!rep && loading ? (
        <div className="grid gap-4 md:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-white" />)}</div>
      ) : rep && (
        <>
          {/* ── Hero: star + team */}
          <div className="grid gap-4 lg:grid-cols-5">
            <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-950 via-indigo-700 to-violet-600 p-5 text-white shadow-lg shadow-indigo-500/20 lg:col-span-3">
              <Crown aria-hidden className="pointer-events-none absolute -right-4 -top-4 h-36 w-36 rotate-12 text-white/10" />
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-200">Star of the {single ? 'day' : win.kind === 'custom' ? 'period' : win.kind}</p>
              {star ? (
                <button type="button" onClick={() => setOpen(star)} className="mt-3 flex w-full items-center gap-4 text-left">
                  <Avatar k={star.key} name={star.name} size="xl" ring="ring-4 ring-amber-300/70" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-2xl font-extrabold">{star.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-indigo-100">
                      <Stars n={star.stars} /> <span>{STAR_WORD[star.stars]}</span>
                      {star.first !== null && star.last !== null && <span>· {single ? '' : 'avg '}{clock(star.first)} → {clock(star.last)}</span>}
                      <span>· active {fmtMinutes(star.activeMinutes)}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {star.highlights.map(h => <span key={h} className="rounded-full bg-white/15 px-2 py-0.5 text-[11px]">{h}</span>)}
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-4xl font-black tabular-nums">{num(star.points)}</p>
                    <p className="text-[11px] text-indigo-200">points</p>
                    <div className="mt-1"><Trend pct={star.deltaPct} compact /></div>
                  </div>
                </button>
              ) : (
                <p className="mt-4 text-[14px] text-indigo-100">No recorded activity yet for {win.label}.</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 lg:col-span-2">
              <Tile Icon={Users} label="Active people" value={String(rep.team.people)} sub={`median ${num(rep.team.medianPoints)} pts`} tone="text-indigo-700" />
              <Tile Icon={Trophy} label="Team points" value={num(rep.team.points)} sub={teamDelta === null ? 'no earlier data' : `${teamDelta >= 0 ? '▲' : '▼'} ${Math.abs(teamDelta)}% vs prev`} tone={teamDelta !== null && teamDelta < 0 ? 'text-rose-600' : 'text-emerald-600'} />
              <Tile Icon={Zap} label="Actions" value={num(rep.team.actions)} sub="recorded by people" tone="text-sky-700" />
              <Tile Icon={Timer} label="Active time" value={fmtMinutes(rep.team.activeMinutes)} sub={rep.presenceOn ? `${fmtMinutes(rep.team.onlineMinutes)} online` : 'from recorded work'} tone="text-violet-700" />
            </div>
          </div>

          {/* ── Team counters */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {HEADLINE.map(k => (
              <button key={k} type="button" onClick={() => setSort(k)}
                className={`rounded-xl border bg-white px-3 py-2.5 text-left shadow-sm transition hover:border-indigo-300 ${sort === k ? 'border-indigo-400 ring-2 ring-indigo-100' : 'border-slate-200'}`}>
                <p className="truncate text-[10px] font-bold uppercase tracking-wider text-slate-400">{METRIC[k].emoji} {METRIC[k].short}</p>
                <p className="mt-0.5 text-xl font-extrabold tabular-nums text-slate-800">{num(rep.team.counts[k])}</p>
              </button>
            ))}
          </div>

          {/* ── Awards */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <AwardCard Icon={TrendingUp} tone="from-emerald-50 text-emerald-700" label="Most improved" p={rep.spotlight.mostImproved ? byKey.get(rep.spotlight.mostImproved.key) : undefined} what={rep.spotlight.mostImproved ? `+${rep.spotlight.mostImproved.deltaPct}% vs previous` : ''} onOpen={setOpen} />
            <AwardCard Icon={Sunrise} tone="from-amber-50 text-amber-700" label={single ? 'First in' : 'Earliest start'} p={rep.spotlight.earlyBird ? byKey.get(rep.spotlight.earlyBird.key) : undefined} what={rep.spotlight.earlyBird ? `${single ? '' : 'avg '}${clock(rep.spotlight.earlyBird.minute)}` : ''} onOpen={setOpen} />
            <AwardCard Icon={Moon} tone="from-indigo-50 text-indigo-700" label={single ? 'Last out' : 'Latest finish'} p={rep.spotlight.lateOwl ? byKey.get(rep.spotlight.lateOwl.key) : undefined} what={rep.spotlight.lateOwl ? `${single ? '' : 'avg '}${clock(rep.spotlight.lateOwl.minute)}` : ''} onOpen={setOpen} />
            <AwardCard Icon={Clock} tone="from-violet-50 text-violet-700" label="Most active time" p={rep.spotlight.marathon ? byKey.get(rep.spotlight.marathon.key) : undefined} what={rep.spotlight.marathon ? fmtMinutes(rep.spotlight.marathon.minutes) : ''} onOpen={setOpen} />
          </div>

          {/* ── Leaderboard */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3.5">
              <Award className="h-4 w-4 text-indigo-500" />
              <h2 className="text-[14px] font-bold text-slate-800">Leaderboard</h2>
              <span className="text-[12px] text-slate-400">{people.length} people · click a person for their day in detail</span>
              <button type="button" onClick={() => setHowOpen(v => !v)} className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-indigo-600 hover:underline">
                <Info className="h-3.5 w-3.5" /> How the score works
              </button>
            </div>
            {howOpen && <HowItWorks />}
            {people.length === 0 ? (
              <p className="px-5 py-14 text-center text-[13px] text-slate-400">Nobody has recorded work in {win.label} yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      <th className="px-4 py-2.5 text-left">#</th>
                      <th className="px-2 py-2.5 text-left">Person</th>
                      <SortTh k="points" sort={sort} setSort={setSort}>Score</SortTh>
                      {HEADLINE.map(k => <SortTh key={k} k={k} sort={sort} setSort={setSort} title={METRIC[k].label}>{METRIC[k].short}</SortTh>)}
                      <SortTh k="first" sort={sort} setSort={setSort}>{single ? 'In → out' : 'Avg in → out'}</SortTh>
                      <SortTh k="activeMinutes" sort={sort} setSort={setSort}>Active</SortTh>
                    </tr>
                  </thead>
                  <tbody>
                    {people.map(r => (
                      <tr key={r.key} onClick={() => setOpen(r)} className="cursor-pointer border-b border-slate-50 transition hover:bg-indigo-50/40">
                        <td className="px-4 py-2.5">
                          <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold ${r.rank === 1 ? 'bg-amber-100 text-amber-700' : r.rank === 2 ? 'bg-slate-200 text-slate-700' : r.rank === 3 ? 'bg-orange-100 text-orange-700' : 'text-slate-400'}`}>{r.rank}</span>
                        </td>
                        <td className="px-2 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <Avatar k={r.key} name={r.name} size="sm" />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-slate-800">{r.name}{!r.hasAccount && <span className="ml-1 text-[10px] font-normal text-slate-400">(no OPS account)</span>}</p>
                              <div className="flex items-center gap-1.5"><Stars n={r.stars} size="h-3 w-3" /><span className="text-[10.5px] text-slate-400">{r.role?.replace(/_/g, ' ').toLowerCase() ?? ''}</span></div>
                            </div>
                          </div>
                        </td>
                        <td className="px-2 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="w-24">
                              <div className="flex items-baseline justify-between"><span className="text-[14px] font-extrabold tabular-nums text-indigo-700">{num(r.points)}</span></div>
                              <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-slate-100">
                                {METRIC_GROUPS.map(g => (
                                  <span key={g.id} style={{ width: `${(r.pointsByGroup[g.id] / maxPts) * 100}%`, background: g.color }} />
                                ))}
                              </div>
                            </div>
                            <Trend pct={r.deltaPct} compact />
                          </div>
                        </td>
                        {HEADLINE.map(k => (
                          <td key={k} className={`px-2 py-2.5 text-center tabular-nums ${sort === k ? 'bg-indigo-50/50 font-bold text-indigo-700' : r.counts[k] ? 'text-slate-700' : 'text-slate-300'}`}>{r.counts[k] ? num(r.counts[k]) : '·'}</td>
                        ))}
                        <td className="whitespace-nowrap px-2 py-2.5 text-center text-slate-600">{r.first !== null && r.last !== null ? `${clock(r.first)} – ${clock(r.last)}` : '—'}</td>
                        <td className="whitespace-nowrap px-2 py-2.5 text-center">
                          <span className="font-semibold text-slate-700">{fmtMinutes(r.activeMinutes)}</span>
                          {r.onlineMinutes > 0 && <span className="block text-[10px] text-slate-400">{fmtMinutes(r.onlineMinutes)} online</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap gap-3 border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-500">
              {METRIC_GROUPS.map(g => <span key={g.id} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: g.color }} />{g.label}</span>)}
              <span className="ml-auto">Times in {rep.timezone}</span>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* ── Category champions */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="flex items-center gap-2 text-[14px] font-bold text-slate-800"><Trophy className="h-4 w-4 text-amber-500" /> Category champions</h3>
              {rep.leaders.filter(l => METRIC[l.metric].points > 0).length === 0 ? <p className="mt-4 text-[12px] text-slate-400">Nothing yet.</p> : (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {rep.leaders.filter(l => METRIC[l.metric].points > 0).map(l => (
                    <button key={l.metric} type="button" onClick={() => { const p = byKey.get(l.key); if (p) setOpen(p) }}
                      className="flex items-center gap-2.5 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2 text-left hover:border-indigo-200 hover:bg-indigo-50/40">
                      <span className="text-lg">{METRIC[l.metric].emoji}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">{METRIC[l.metric].label}</p>
                        <p className="truncate text-[13px] font-bold text-slate-800">{l.name} <span className="text-indigo-600">{num(l.value)}</span></p>
                        {l.runnerUp && <p className="truncate text-[10.5px] text-slate-400">then {l.runnerUp.name} {num(l.runnerUp.value)}</p>}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* ── Hour heatmap */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="flex items-center gap-2 text-[14px] font-bold text-slate-800"><Clock className="h-4 w-4 text-indigo-500" /> When people worked</h3>
              <p className="text-[11.5px] text-slate-400">Recorded actions per hour of the day</p>
              <HourHeat people={people.slice(0, 14)} team={rep.team.byHour} onOpen={setOpen} />
            </div>
          </div>

          {/* ── Day by day (multi-day) */}
          {!single && rep.team.byDay.length > 1 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="flex items-center gap-2 text-[14px] font-bold text-slate-800"><CalendarDays className="h-4 w-4 text-teal-600" /> Team points day by day</h3>
              <DayBars days={rep.team.byDay} onPick={d => setWin(windowFor('day', d))} />
            </div>
          )}

          {rep.warnings.length > 0 && (
            <p className="text-[11.5px] text-slate-400">Some sources could not be read: {rep.warnings.join(' · ')}</p>
          )}
        </>
      )}

      {open && rep && (
        <PersonDrawer person={open} report={rep} qs={qs} onClose={() => setOpen(null)}
          onPreview={key => setPreview(`/api/team-performance/preview?${qs}&person=${encodeURIComponent(key)}`)} />
      )}

      <Modal open={!!preview} onClose={() => setPreview(null)} wide title={<span className="inline-flex items-center gap-2"><Mail className="h-4 w-4 text-indigo-500" /> Email preview</span>}
        subtitle="Exactly what the automatic email looks like for this window.">
        {preview && <iframe src={preview} title="Email preview" className="h-[70vh] w-full rounded-xl border border-slate-200 bg-slate-50" />}
      </Modal>

      {studio && <AutomationStudio onClose={() => setStudio(false)} />}
      {settings && <ScoringSettings onClose={() => setSettings(false)} onSaved={() => void load()} />}
    </div>
  )
}

function Tile({ Icon, label, value, sub, tone }: { Icon: typeof Users; label: string; value: string; sub: string; tone: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-400"><Icon className="h-3.5 w-3.5" /> {label}</p>
      <p className={`mt-1 text-2xl font-extrabold tabular-nums ${tone}`}>{value}</p>
      <p className="text-[11px] text-slate-400">{sub}</p>
    </div>
  )
}

function AwardCard({ Icon, tone, label, p, what, onOpen }: { Icon: typeof Users; tone: string; label: string; p?: PersonRow; what: string; onOpen: (p: PersonRow) => void }) {
  return (
    <button type="button" disabled={!p} onClick={() => p && onOpen(p)}
      className={`flex items-center gap-3 rounded-2xl border border-slate-200 bg-gradient-to-br to-white p-3.5 text-left shadow-sm transition enabled:hover:shadow-md ${tone}`}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/80 shadow-sm"><Icon className="h-[18px] w-[18px]" /></span>
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-wider opacity-80">{label}</p>
        <p className="truncate text-[13px] font-bold text-slate-800">{p ? p.name : '—'}</p>
        <p className="text-[11px] text-slate-500">{p ? what : 'not enough data'}</p>
      </div>
    </button>
  )
}

function SortTh({ k, sort, setSort, children, title }: { k: SortKey; sort: SortKey; setSort: (k: SortKey) => void; children: React.ReactNode; title?: string }) {
  return (
    <th className="px-2 py-2.5 text-center" title={title}>
      <button type="button" onClick={() => setSort(k)} className={`whitespace-nowrap uppercase tracking-wider hover:text-indigo-600 ${sort === k ? 'text-indigo-600' : ''}`}>
        {children}{sort === k ? ' ↓' : ''}
      </button>
    </th>
  )
}

function HourHeat({ people, team, onOpen }: { people: PersonRow[]; team: number[]; onOpen: (p: PersonRow) => void }) {
  const hours = Array.from({ length: 24 }, (_, h) => h)
  const shade = (v: number, max: number) => {
    if (!v) return 'bg-slate-50'
    const t = v / max
    return t > 0.75 ? 'bg-indigo-600' : t > 0.5 ? 'bg-indigo-400' : t > 0.25 ? 'bg-indigo-200' : 'bg-indigo-100'
  }
  const teamMax = Math.max(1, ...team)
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[520px] border-separate" style={{ borderSpacing: 2 }}>
        <tbody>
          <tr>
            <td className="pr-2 text-[11px] font-bold text-slate-600">Team</td>
            {hours.map(h => <td key={h} title={`${String(h).padStart(2, '0')}:00 · ${team[h]} actions`} className={`h-5 rounded ${shade(team[h], teamMax)}`} />)}
          </tr>
          {people.map(p => {
            const max = Math.max(1, ...p.byHour)
            return (
              <tr key={p.key} className="cursor-pointer" onClick={() => onOpen(p)}>
                <td className="max-w-[120px] truncate pr-2 text-[11px] text-slate-500 hover:text-indigo-600">{p.name}</td>
                {hours.map(h => <td key={h} title={`${p.name} · ${String(h).padStart(2, '0')}:00 · ${p.byHour[h]} actions`} className={`h-4 rounded ${shade(p.byHour[h], max)}`} />)}
              </tr>
            )
          })}
          <tr>
            <td />
            {hours.map(h => <td key={h} className="text-center text-[9px] text-slate-400">{h % 3 === 0 ? String(h).padStart(2, '0') : ''}</td>)}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function DayBars({ days, onPick }: { days: { date: string; points: number; actions: number; people: number }[]; onPick: (d: string) => void }) {
  const max = Math.max(1, ...days.map(d => d.points))
  const shown = days.slice(-92)
  return (
    <div className="mt-4 flex h-40 items-end gap-[3px] overflow-x-auto">
      {shown.map(d => {
        const dow = new Date(`${d.date}T00:00:00Z`).getUTCDay()
        return (
          <button key={d.date} type="button" onClick={() => onPick(d.date)} title={`${d.date} · ${num(d.points)} pts · ${d.actions} actions · ${d.people} people`}
            className="group flex h-full min-w-[10px] flex-1 flex-col items-center justify-end">
            <span className={`w-full rounded-t-md transition group-hover:bg-indigo-500 ${dow === 0 ? 'bg-slate-300' : 'bg-indigo-400'}`} style={{ height: `${Math.max(2, (d.points / max) * 100)}%` }} />
            {shown.length <= 31 && <span className="mt-1 text-[9px] text-slate-400">{d.date.slice(8)}</span>}
          </button>
        )
      })}
    </div>
  )
}

function HowItWorks() {
  return (
    <div className="border-b border-slate-100 bg-indigo-50/40 px-5 py-4 text-[12px] leading-relaxed text-slate-600">
      <p><b>Score</b> = points for every recorded action. Repeats on the same booking on the same day are capped (e.g. ten saves of one chart count as two), so careful work and bursts of clicks score the same. <b>Stars</b> compare a score with the team median for the same period: ≥160% ★★★★★ · ≥115% ★★★★ · ≥75% ★★★ · ≥40% ★★ · otherwise ★.</p>
      <p className="mt-1.5"><b>Working time</b>: <i>in → out</i> is the first and last recorded action or online ping; <i>active</i> counts 5-minute blocks with recorded work (plus the few minutes leading up to it) or an OPS tab in use; <i>online</i> counts only the OPS-tab pings.</p>
      <div className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
        {METRICS.map(m => (
          <p key={m.key} title={m.source}><span className="mr-1">{m.emoji}</span>{m.label}: <b>{m.points}</b> pt{m.capPerBooking ? <span className="text-slate-400"> · max {m.capPerBooking}/booking/day</span> : null}</p>
        ))}
      </div>
      <p className="mt-2 text-slate-400">Points can be changed in Settings (gear icon).</p>
    </div>
  )
}
