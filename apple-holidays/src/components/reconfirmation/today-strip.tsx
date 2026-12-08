'use client'

/**
 * Reconfirmation desk — the "today" strip at the top of the page:
 *
 *   D-7 today     tours whose D-7 is today (the desk opens + calls them today)
 *   Pending       in the D-7 window and not reconfirmed yet
 *   Tomorrow      tomorrow's planned AI calls, with the try times
 *   Yesterday     how many were reconfirmed yesterday (and today so far), and how
 *
 * Tomorrow / Yesterday open a list underneath.
 */
import { useState } from 'react'
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronDown, Clock, Hourglass, PhoneCall } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CountryFlag } from '@/components/ui/country-flag'
import { METHOD_META, type BoardFocus, type BoardRow, type DayDone, type DoneMethod, type ScheduledCall } from '@/lib/reconfirmation/types'
import { MethodPill, fmtDay, fmtDateTime } from './ui'

export type Scope = 'today' | 'window' | 'all'

const CLOSED = new Set(['DONE', 'OUT_OF_SCOPE', 'EXCLUDED', 'EXPIRED'])

/** Today's desk: D-7 today + every in-window tour not reconfirmed yet (+ the ones reconfirmed today). */
export function inTodayScope(r: BoardRow, lead: number, today: string): boolean {
  if (r.stage === 'OUT_OF_SCOPE') return false
  if (r.dMinus === lead) return true
  if (r.dMinus < 0 || r.dMinus > lead) return false
  if (!CLOSED.has(r.stage)) return true
  return r.stage === 'DONE' && !!r.done && colomboDate(r.done.at) === today
}

export function colomboDate(iso: string): string {
  return new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10)
}

function clock(iso: string, offMin: number): string {
  return new Date(Date.parse(iso) + offMin * 60_000).toISOString().slice(11, 16)
}

const TZ: Record<number, string> = { 330: 'LK', 420: 'VN', 480: 'SG/MY' }

/** "09:00 VN · 07:30 LK" — guest clock first, our clock after. */
function bothClocks(iso: string, off: number): string {
  return off === 330 ? `${clock(iso, 330)} LK` : `${clock(iso, off)} ${TZ[off] ?? 'local'} · ${clock(iso, 330)} LK`
}

export default function TodayStrip({ rows, focus, lead, today, scope, enabled, onScope, onOpen, matches }: {
  rows: BoardRow[]
  focus: BoardFocus
  lead: number
  today: string
  scope: Scope
  enabled: boolean
  onScope: (s: Scope, d7Only?: boolean) => void
  onOpen: (ref: string) => void
  /** Country / channel chips, applied to the lists here too. */
  matches: (x: { country: string | null; channel: 'B2B' | 'B2C' }) => boolean
}) {
  const [panel, setPanel] = useState<'tomorrow' | 'yesterday' | null>(null)
  const mine = rows.filter(matches)

  const d7 = mine.filter(r => r.dMinus === lead && r.stage !== 'OUT_OF_SCOPE')
  const d7Done = d7.filter(r => r.stage === 'DONE').length
  const d7Called = d7.filter(r => r.attempts.length > 0).length
  const d7Held = d7.filter(r => r.stage !== 'DONE' && r.blockers.some(b => b === 'AGENDA_NOT_CONFIRMED' || b === 'NO_AGENDA')).length

  const pending = mine.filter(r => r.dMinus >= 0 && r.dMinus <= lead && !CLOSED.has(r.stage))
  const pendingAttention = pending.filter(r => r.stage === 'FAILED' || r.stage === 'FALLBACK_PENDING').length

  const scheduled = focus.scheduled.filter(matches)
  const willRing = scheduled.filter(s => !s.held)
  const firstAt = willRing[0]?.tries[0] ?? null

  const yday = focus.doneYesterday.filter(matches)
  const tday = focus.doneToday.filter(matches)

  return (
    <section className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile
          active={scope === 'today'} onClick={() => onScope('today', true)}
          grad="from-violet-600 to-fuchsia-600" icon={PhoneCall}
          kicker={`D-${lead} today · arriving ${fmtDay(shiftIso(today, lead))}`}
          value={d7.length}
          lines={[
            `${d7Called} called · ${d7Done} reconfirmed · ${Math.max(0, d7.length - d7Done)} to go`,
            d7Held ? `${d7Held} held — agenda not ready / not confirmed` : 'AI calls start in the guest call window',
          ]}
          warn={d7Held > 0}
        />
        <Tile
          active={scope === 'today'} onClick={() => onScope('today')}
          grad="from-amber-500 to-orange-500" icon={Hourglass}
          kicker={`Pending reconfirmation · D-${lead} → D-0`}
          value={pending.length}
          lines={[
            `${pending.filter(r => r.stage === 'QUEUED' || r.stage === 'CALLING').length} on AI calls · ${pendingAttention} need the final agenda / attention`,
            'Shown on the board by default',
          ]}
          warn={pendingAttention > 0}
        />
        <Tile
          active={panel === 'tomorrow'} onClick={() => setPanel(panel === 'tomorrow' ? null : 'tomorrow')}
          grad="from-sky-500 to-indigo-500" icon={CalendarClock}
          kicker={`Tomorrow's calls · ${fmtDay(focus.tomorrow)}`}
          value={scheduled.length}
          lines={[
            firstAt ? `First try ${bothClocks(firstAt, willRing[0].offsetMin)}` : 'Nothing will ring tomorrow',
            `${scheduled.filter(s => s.kind === 'first').length} new at D-${lead} · ${scheduled.filter(s => s.kind === 'retry').length} retries${scheduled.length - willRing.length ? ` · ${scheduled.length - willRing.length} held` : ''}`,
          ]}
          warn={scheduled.length - willRing.length > 0}
          more
        />
        <Tile
          active={panel === 'yesterday'} onClick={() => setPanel(panel === 'yesterday' ? null : 'yesterday')}
          grad="from-emerald-500 to-teal-500" icon={CheckCircle2}
          kicker={`Reconfirmed yesterday · ${fmtDay(focus.yesterday)}`}
          value={yday.length}
          lines={[methodLine(yday) || 'None', `Today so far: ${tday.length}${tday.length ? ` (${methodLine(tday)})` : ''}`]}
          more
        />
      </div>

      {!enabled && panel === 'tomorrow' && (
        <p className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <AlertTriangle className="h-4 w-4" /> Automatic is OFF — these are the times the desk <b>would</b> ring. Nothing rings by itself until it is turned on in Settings.
        </p>
      )}
      {panel === 'tomorrow' && <TomorrowList list={scheduled} onOpen={onOpen} />}
      {panel === 'yesterday' && <DoneList yesterday={yday} today={tday} onOpen={onOpen} />}
    </section>
  )
}

function shiftIso(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

function methodLine(list: DayDone[]): string {
  const by = new Map<DoneMethod, number>()
  for (const d of list) by.set(d.method, (by.get(d.method) ?? 0) + 1)
  return Array.from(by.entries()).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${METHOD_META[m].emoji} ${METHOD_META[m].short} ${n}`).join(' · ')
}

function Tile({ active, onClick, grad, icon: Icon, kicker, value, lines, warn, more }: {
  active: boolean; onClick: () => void; grad: string; icon: React.ComponentType<{ className?: string }>
  kicker: string; value: number; lines: string[]; warn?: boolean; more?: boolean
}) {
  return (
    <button onClick={onClick}
      className={cn('group relative overflow-hidden rounded-2xl border bg-white p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md',
        active ? 'border-transparent ring-2 ring-violet-400 shadow-md' : 'border-slate-200')}>
      <span className={cn('absolute inset-x-0 top-0 h-1 bg-gradient-to-r', grad)} />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-bold uppercase tracking-wider text-slate-400">{kicker}</p>
          <p className="mt-1 text-3xl font-black text-slate-900">{value}</p>
        </div>
        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow', grad)}><Icon className="h-4 w-4" /></span>
      </div>
      {lines.map((l, i) => (
        <p key={i} className={cn('truncate text-xs', i === 1 && warn ? 'font-semibold text-rose-600' : 'text-slate-500')} title={l}>{l}</p>
      ))}
      {more && <ChevronDown className={cn('absolute bottom-2 right-2 h-4 w-4 text-slate-300 transition', active && 'rotate-180 text-violet-500')} />}
    </button>
  )
}

function TomorrowList({ list, onOpen }: { list: ScheduledCall[]; onOpen: (ref: string) => void }) {
  if (!list.length) return <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">No AI reconfirmation calls planned for tomorrow.</p>
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-400">
          <tr>
            <th className="px-3 py-2">First try</th><th className="px-3 py-2">Booking</th><th className="px-3 py-2">Arrival</th>
            <th className="px-3 py-2">Planned tries</th><th className="px-3 py-2">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {list.map(s => (
            <tr key={s.ref} onClick={() => onOpen(s.ref)} className="cursor-pointer hover:bg-violet-50/40">
              <td className="whitespace-nowrap px-3 py-2">
                <p className="font-mono text-base font-black text-slate-900">{clock(s.tries[0], s.offsetMin)}</p>
                <p className="text-[11px] text-slate-400">{s.offsetMin === 330 ? 'LK time' : `${TZ[s.offsetMin] ?? 'local'} · ${clock(s.tries[0], 330)} LK`}</p>
              </td>
              <td className="px-3 py-2">
                <p className="font-semibold text-slate-900">{s.guest}</p>
                <p className="flex items-center gap-1 text-[11px] text-slate-500"><CountryFlag country={s.country} className="h-2.5 w-3.5 rounded-[1px]" /><span className="font-mono">{s.ref}</span> · {s.channel}</p>
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-slate-600">{fmtDay(s.arrival)} <span className="font-mono text-[11px] text-slate-400">D-{s.dMinus}</span></td>
              <td className="px-3 py-2">
                <div className="flex flex-wrap gap-1">
                  {s.tries.map((t, i) => (
                    <span key={t} className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-violet-700">
                      <Clock className="h-3 w-3" />#{s.triesDone + i + 1} {clock(t, s.offsetMin)}
                    </span>
                  ))}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">{s.kind === 'first' ? 'Opens at D-7 — first call' : `${s.triesDone} tr${s.triesDone === 1 ? 'y' : 'ies'} done · retries`}</p>
              </td>
              <td className="px-3 py-2">
                {s.held
                  ? <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700"><AlertTriangle className="h-3 w-3" />{s.held}</span>
                  : <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700"><PhoneCall className="h-3 w-3" />Will ring</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400">
        Times follow Settings (call window, gap between tries) in the guest&apos;s local time. The engine places up to 5 calls every 2 minutes, so a busy slot can start a few minutes later. An answered call ends the tries.
      </p>
    </div>
  )
}

function DoneList({ yesterday, today, onOpen }: { yesterday: DayDone[]; today: DayDone[]; onOpen: (ref: string) => void }) {
  const block = (title: string, list: DayDone[]) => (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3">
      <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">{title} · {list.length}</h4>
      {list.length === 0 ? <p className="py-4 text-center text-xs text-slate-400">None</p> : (
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {list.map(d => (
            <li key={d.ref}>
              <button onClick={() => onOpen(d.ref)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50">
                <CountryFlag country={d.country} className="h-2.5 w-3.5 shrink-0 rounded-[1px]" />
                <span className="font-mono text-[11px] font-semibold text-slate-600">{d.ref}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-slate-700">{d.guest}</span>
                <MethodPill method={d.method} compact />
                <span className="whitespace-nowrap text-[11px] text-slate-400">{fmtDateTime(d.at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {block('Reconfirmed yesterday', yesterday)}
      {block('Reconfirmed today', today)}
    </div>
  )
}
