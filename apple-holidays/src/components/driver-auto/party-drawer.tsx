'use client'

/**
 * Driver-Auto → one driver / vendor. How they use the app (joined, phone,
 * version, last seen), their trip requests (app vs WhatsApp link), trips
 * driven on the app, morning messages, upcoming work and — for a vendor —
 * which of their drivers are on the app. Read-only, except the morning-message
 * switch (same call as the table's toggle).
 */
import { useEffect, useState } from 'react'
import {
  CalendarDays, Car, CheckCircle2, Globe, Link2, Loader2, Mail, MessageCircle, Navigation, Phone, Smartphone, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { CLAIM_STATUS_META, fmtTripDay, type ClaimStatus } from '@/lib/driver-auto/shared'
import type { PartyDetail } from '@/lib/driver-auto/monitor'

function ago(iso: string | null): string {
  if (!iso) return '—'
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

const TONE: Record<string, string> = {
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200',
}

const APP_STATUS: Record<PartyDetail['app']['status'], { label: string; tone: string }> = {
  ON_APP: { label: 'On the app', tone: 'emerald' },
  CODE_SENT: { label: 'Sign-in code sent', tone: 'amber' },
  NOT_JOINED: { label: 'Not on the app', tone: 'slate' },
}

const REQ_KIND: Record<string, string> = {
  HANDOVER: 'Driver change', HELP: 'Help call', PROFILE_CHANGE: 'Profile change', FEEDBACK_WAIVER: 'Feedback waiver', SIGNUP: 'Registration', ACCOUNT_DELETE: 'Delete account',
}

export function ViaBadge({ via }: { via: 'APP' | 'LINK' | null | undefined }) {
  if (!via) return null
  return via === 'APP'
    ? <span className="inline-flex items-center gap-0.5 rounded bg-violet-100 px-1 py-px text-[9px] font-bold text-violet-700" title="Requested in the Aahaas app"><Smartphone className="h-2.5 w-2.5" />APP</span>
    : <span className="inline-flex items-center gap-0.5 rounded bg-teal-100 px-1 py-px text-[9px] font-bold text-teal-700" title="Requested from the WhatsApp trip-board link"><Link2 className="h-2.5 w-2.5" />LINK</span>
}

type Tab = 'overview' | 'requests' | 'trips' | 'messages'

export default function PartyDrawer({ partyKey, onClose, onToggleMessage }: {
  partyKey: string
  onClose: () => void
  onToggleMessage: (key: string, on: boolean) => Promise<void>
}) {
  const [d, setD] = useState<PartyDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('overview')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    setD(null); setError(null); setTab('overview')
    fetch(`/api/driver-auto/monitor?party=${encodeURIComponent(partyKey)}`)
      .then(async r => {
        const j = await r.json().catch(() => ({}))
        if (!r.ok || j.success === false) throw new Error(j.error || `Request failed (${r.status})`)
        if (alive) setD(j.data as PartyDetail)
      })
      .catch(e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [partyKey])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggle = async () => {
    if (!d) return
    setBusy(true)
    try {
      await onToggleMessage(d.key, d.excluded)
      setD({ ...d, excluded: !d.excluded })
    } finally {
      setBusy(false)
    }
  }

  const tabs: { id: Tab; label: string; n?: number }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'requests', label: 'Trip requests', n: d?.claims.length },
    { id: 'trips', label: d?.type === 'VENDOR' ? 'Upcoming' : 'Trips', n: d ? (d.type === 'VENDOR' ? d.upcoming.length : d.sessions.length) : undefined },
    { id: 'messages', label: 'Morning messages', n: d?.sends.length },
  ]

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-sm" onClick={onClose}>
      <aside onClick={e => e.stopPropagation()} className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
        <header className="border-b border-slate-100 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {d ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className={cn('rounded px-1.5 py-px text-[10px] font-bold', d.type === 'DRIVER' ? 'bg-emerald-100 text-emerald-700' : 'bg-sky-100 text-sky-700')}>{d.type}</span>
                    <h3 className="truncate text-lg font-bold text-slate-900">{d.profile.name}</h3>
                    {!d.profile.isActive && <span className="rounded bg-rose-100 px-1.5 text-[10px] font-bold text-rose-700">INACTIVE</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    {d.profile.phone && <a href={`tel:${d.profile.phone}`} className="flex items-center gap-1 text-emerald-700"><Phone className="h-3 w-3" />{d.profile.phone}</a>}
                    {d.profile.email && <span className="flex items-center gap-1"><Mail className="h-3 w-3" />{d.profile.email}</span>}
                    {d.profile.vehicle && <span className="flex items-center gap-1"><Car className="h-3 w-3" />{d.profile.vehicle}{d.profile.capacity ? ` (${d.profile.capacity} seats)` : ''}</span>}
                    {d.profile.vendorName && <span>Works for {d.profile.vendorName}</span>}
                    {d.profile.country && <span className="flex items-center gap-1"><Globe className="h-3 w-3" />{d.profile.country}</span>}
                  </div>
                </>
              ) : <div className="h-10 w-48 animate-pulse rounded bg-slate-100" />}
            </div>
            <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
          </div>
          <div className="mt-4 flex gap-1">
            {tabs.map(t => (
              <button key={t.id} onClick={() => setTab(t.id)}
                      className={cn('rounded-lg px-2.5 py-1.5 text-xs font-semibold', tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100')}>
                {t.label}{t.n != null && <span className="ml-1 opacity-60">{t.n}</span>}
              </button>
            ))}
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-5">
          {error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
          {!d && !error && <div className="grid place-items-center py-20 text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div>}

          {d && tab === 'overview' && (
            <div className="space-y-4">
              {/* App */}
              <div className="rounded-xl border border-slate-200 p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900"><Smartphone className="h-4 w-4 text-violet-600" /> {d.type === 'VENDOR' ? 'Vendor app' : 'Driver app'}</div>
                  <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold ring-1', TONE[APP_STATUS[d.app.status].tone])}>{APP_STATUS[d.app.status].label}</span>
                </div>
                {d.type === 'DRIVER' ? (
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
                    <Row k="Last seen in app" v={ago(d.app.lastSeenAt)} strong />
                    <Row k="Last sign-in" v={ago(d.app.lastLoginAt)} />
                    <Row k="Phone" v={d.app.platform ? `${d.app.platform}${d.app.appVersion ? ` · v${d.app.appVersion}` : ''}` : '—'} />
                    <Row k="Language" v={d.app.language ?? '—'} />
                    <Row k="Account since" v={d.app.joinedAt ? fmtTripDay(d.app.joinedAt.slice(0, 10), { year: true }) : '—'} />
                    <Row k="Push devices" v={String(d.app.pushDevices)} />
                  </dl>
                ) : (
                  <p className="mt-2 text-[12px] text-slate-500">
                    {d.app.status === 'ON_APP' ? 'Registered and has a vendor-app password.' : 'Has not registered for the vendor app yet.'} {d.app.pushDevices ? `${d.app.pushDevices} push device(s).` : ''}
                  </p>
                )}
              </div>

              {/* Live now */}
              {d.live && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 text-[12px]">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900"><Navigation className="h-4 w-4 text-emerald-600" /> Now</div>
                  <div className="mt-1 text-slate-700">
                    {d.live.state === 'ENDED' ? 'Finished the day on' : d.live.state === 'PAUSED' ? 'On a break on' : d.live.state === 'SILENT' ? 'Day running (no GPS for 20+ min) on' : 'Driving on'} <b>{d.live.fileNo}</b>
                    {d.live.speedKmh != null && d.live.state === 'DRIVING' ? ` · ${d.live.speedKmh} km/h` : ''} · {d.live.kmToday} km today · GPS {ago(d.live.lastPingAt)}
                  </div>
                  {d.live.nowIdx != null && d.live.legs[d.live.nowIdx] && (
                    <div className="mt-1 text-slate-600">Movement: {d.live.legs[d.live.nowIdx].time} {[d.live.legs[d.live.nowIdx].from, d.live.legs[d.live.nowIdx].to].filter(Boolean).join(' → ') || d.live.legs[d.live.nowIdx].location}</div>
                  )}
                </div>
              )}

              {/* Usage */}
              <div className="grid grid-cols-3 gap-2">
                <Stat label="Trip requests" value={d.usage.requests.total} sub={`${d.usage.requests.app} app · ${d.usage.requests.link} link${d.usage.requests.unknown ? ` · ${d.usage.requests.unknown} older` : ''}`} />
                <Stat label="Won" value={d.usage.requests.won} sub={`${d.usage.requests.pending} waiting · ${d.usage.requests.declined} declined`} />
                {d.type === 'DRIVER'
                  ? <Stat label="Trips on app" value={d.usage.tripsOnApp} sub={`${d.usage.daysDriven30} days · ${d.usage.km30} km in 30d`} />
                  : <Stat label="Drivers on app" value={d.fleet.filter(f => f.appStatus === 'ON_APP').length} sub={`of ${d.fleet.length} drivers`} />}
                <Stat label="Morning msgs" value={d.usage.morningSent} sub={d.usage.morningFailed ? `${d.usage.morningFailed} failed` : 'last 30 kept'} />
                {d.type === 'DRIVER' && <Stat label="Help calls" value={d.usage.helpCalls} />}
                {d.type === 'DRIVER' && <Stat label="Unread in app" value={d.usage.unreadNotifications} />}
              </div>

              {/* Morning message switch */}
              <div className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3">
                <div className="text-[12px]">
                  <div className="font-semibold text-slate-800">Gets the morning open-trips message</div>
                  <div className="text-slate-500">{d.excluded ? 'Switched off — no WhatsApp / email link is sent.' : 'On — gets the link when the country’s auto-send runs.'}</div>
                </div>
                <button type="button" role="switch" aria-checked={!d.excluded} disabled={busy} onClick={() => void toggle()}
                        className={cn('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50', !d.excluded ? 'bg-emerald-500' : 'bg-slate-300')}>
                  <span className={cn('inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform', !d.excluded ? 'translate-x-5' : 'translate-x-0.5')} />
                </button>
              </div>

              {/* Vendor fleet */}
              {d.type === 'VENDOR' && (
                <div className="rounded-xl border border-slate-200">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-bold text-slate-700">Their drivers</div>
                  <ul className="divide-y divide-slate-100">
                    {d.fleet.map(f => (
                      <li key={f.id} className="flex items-center justify-between gap-2 px-4 py-2 text-[12px]">
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-800">{f.name}</div>
                          <div className="text-[11px] text-slate-500">{f.vehicle ?? 'No vehicle'}{f.phone ? ` · ${f.phone}` : ''}</div>
                        </div>
                        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1', TONE[APP_STATUS[f.appStatus].tone])}>
                          {APP_STATUS[f.appStatus].label}{f.lastSeenAt ? ` · ${ago(f.lastSeenAt)}` : ''}
                        </span>
                      </li>
                    ))}
                    {d.fleet.length === 0 && <li className="px-4 py-6 text-center text-xs text-slate-400">No active drivers registered under this vendor.</li>}
                  </ul>
                </div>
              )}

              {/* App requests (help, hand-over …) */}
              {d.appRequests.length > 0 && (
                <div className="rounded-xl border border-slate-200">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-bold text-slate-700">Other requests from the app</div>
                  <ul className="divide-y divide-slate-100">
                    {d.appRequests.map((r, i) => (
                      <li key={i} className="flex items-center justify-between gap-2 px-4 py-2 text-[12px]">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800">{REQ_KIND[r.kind] ?? r.kind}{r.bookingRef ? ` · ${r.bookingRef}` : ''}</div>
                          {r.reason && <div className="truncate text-[11px] text-slate-500">{r.reason}</div>}
                        </div>
                        <span className="shrink-0 text-[10px] text-slate-400">{r.status} · {ago(r.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {d && tab === 'requests' && (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {d.claims.map(c => {
                const m = CLAIM_STATUS_META[c.status as ClaimStatus] ?? { label: c.status, tone: 'slate' }
                return (
                  <li key={c.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[12px]">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-800">{c.fileNo} <ViaBadge via={c.via} /></div>
                      <div className="text-[11px] text-slate-500">Trip {fmtTripDay(c.tripDate)} · asked {ago(c.createdAt)}{c.decidedByName ? ` · by ${c.decidedByName}` : ''}</div>
                    </div>
                    <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1', TONE[m.tone])}>{m.label}</span>
                  </li>
                )
              })}
              {d.claims.length === 0 && <li className="px-4 py-10 text-center text-xs text-slate-400">No trip requests yet.</li>}
            </ul>
          )}

          {d && tab === 'trips' && (
            <div className="space-y-4">
              {d.type === 'DRIVER' && (
                <div className="rounded-xl border border-slate-200">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-bold text-slate-700">Trips run on the app</div>
                  <ul className="divide-y divide-slate-100">
                    {d.sessions.map(s => (
                      <li key={`${s.bookingRef}-${s.startedAt}`} className="flex items-center justify-between gap-2 px-4 py-2 text-[12px]">
                        <div>
                          <a href={`/dashboard/bookings/${encodeURIComponent(s.bookingRef)}`} target="_blank" rel="noreferrer" className="font-semibold text-emerald-800 hover:underline">{s.bookingRef}</a>
                          <div className="text-[11px] text-slate-500">{fmtTripDay(s.startedAt.slice(0, 10))}{s.completedAt ? ` – ${fmtTripDay(s.completedAt.slice(0, 10))}` : ''} · {s.totalKm} km{s.feedbackStatus ? ` · feedback ${s.feedbackStatus.toLowerCase()}` : ''}</div>
                        </div>
                        <span className={cn('rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1', s.status === 'ACTIVE' ? TONE.emerald : TONE.slate)}>{s.status}</span>
                      </li>
                    ))}
                    {d.sessions.length === 0 && <li className="px-4 py-6 text-center text-xs text-slate-400">No trips started in the app yet.</li>}
                  </ul>
                </div>
              )}
              <div className="rounded-xl border border-slate-200">
                <div className="flex items-center gap-1.5 border-b border-slate-100 px-4 py-2.5 text-xs font-bold text-slate-700"><CalendarDays className="h-3.5 w-3.5" /> Next 14 days on the movement chart</div>
                <ul className="divide-y divide-slate-100">
                  {d.upcoming.map((u, i) => (
                    <li key={i} className="flex gap-3 px-4 py-2 text-[12px]">
                      <span className="w-24 shrink-0 font-semibold text-slate-600">{fmtTripDay(u.date)}<span className="block text-[10px] font-medium text-slate-400">{u.time ?? ''}</span></span>
                      <span className="min-w-0"><b className="text-slate-800">{u.fileNo}</b><span className="block truncate text-[11px] text-slate-500">{u.route}</span></span>
                    </li>
                  ))}
                  {d.upcoming.length === 0 && <li className="px-4 py-6 text-center text-xs text-slate-400">Nothing assigned in the next 14 days.</li>}
                </ul>
              </div>
            </div>
          )}

          {d && tab === 'messages' && (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {d.sends.map((s, i) => (
                <li key={i} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[12px]">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                      {s.channel === 'email' ? <Mail className="h-3.5 w-3.5 text-sky-600" /> : <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />}
                      {fmtTripDay(s.sendDate)} · {s.tripCount} trips
                    </div>
                    <div className="text-[11px] text-slate-500">{s.trigger === 'manual' ? 'Sent by hand' : 'Automatic'} · {new Date(s.createdAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                    {s.error && <div className="truncate text-[11px] text-rose-600" title={s.error}>{s.error}</div>}
                  </div>
                  <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1', s.status === 'sent' ? TONE.emerald : TONE.rose)}>
                    {s.status === 'sent' ? <CheckCircle2 className="inline h-3 w-3" /> : null} {s.status}
                  </span>
                </li>
              ))}
              {d.sends.length === 0 && <li className="px-4 py-10 text-center text-xs text-slate-400">No morning message has been sent to them.</li>}
            </ul>
          )}
        </div>
      </aside>
    </div>
  )
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{k}</dt>
      <dd className={cn('text-slate-700', strong && 'font-bold text-slate-900')}>{v}</dd>
    </div>
  )
}

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
      <div className="text-lg font-bold tabular-nums text-slate-900">{value}</div>
      {sub && <div className="truncate text-[10px] text-slate-500">{sub}</div>}
    </div>
  )
}
