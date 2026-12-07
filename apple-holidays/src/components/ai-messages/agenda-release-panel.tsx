'use client'

/**
 * AI Messages → "Confirmed agenda · D-3" panel.
 *
 * Every upcoming arrival and whether its agenda went to the guest — and if not,
 * why: most often "Held — TE has not confirmed". Tiles filter the list; each
 * row opens the booking's Movement Chart where TE confirms. Settings for the
 * automatic send live here too (TE / admins).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  ShieldCheck, ShieldAlert, CalendarClock, Rocket, CheckCircle2, AlertTriangle, Hourglass, Settings2, Loader2,
  ChevronDown, ChevronUp, Eye, Mail, MessageCircle, X, RefreshCw,
} from 'lucide-react'
import { isB2cBooking } from '@/lib/booking-source'
import type { ChannelFilter } from '@/components/channel-switch'
import { STATE_META, TONE_CHIP, type ReleaseSettings, type ReleaseState, type ReleaseView } from '@/lib/agenda-release/shared'

type Row = ReleaseView & { isNumber: string | null; guest: string; agent: string | null; country: string | null; pax: string }
interface Board { rows: Row[]; settings: ReleaseSettings; engine: { lastTickAt: string | null; lastSummary: string | null }; canManage: boolean }

const GROUPS: { key: string; label: string; states: ReleaseState[]; icon: React.ComponentType<{ className?: string }>; grad: string }[] = [
  { key: 'sent',      label: 'Sent to guest',        states: ['SENT', 'PARTIAL', 'COVERED'],      icon: CheckCircle2,  grad: 'from-emerald-500 to-teal-500' },
  { key: 'scheduled', label: 'Confirmed · scheduled', states: ['SCHEDULED', 'DUE'],               icon: CalendarClock, grad: 'from-sky-500 to-indigo-500' },
  { key: 'held',      label: 'Held · not confirmed', states: ['HELD'],                            icon: ShieldAlert,   grad: 'from-rose-500 to-orange-500' },
  { key: 'awaiting',  label: 'Needs TE confirm',     states: ['AWAITING_CONFIRM', 'NO_AGENDA'],   icon: Hourglass,     grad: 'from-amber-400 to-orange-400' },
  { key: 'problem',   label: 'Failed / missed',      states: ['FAILED', 'MISSED', 'NO_CONTACT'],  icon: AlertTriangle, grad: 'from-fuchsia-500 to-rose-500' },
]

const ago = (iso: string | null) => {
  if (!iso) return 'never'
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`
}
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' })

export default function AgendaReleasePanel({ channel }: { channel: ChannelFilter }) {
  const [board, setBoard] = useState<Board | null>(null)
  const [loading, setLoading] = useState(true)
  const [group, setGroup] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [preview, setPreview] = useState<{ ref: string; to: string }[] | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/agenda-release?ahead=10', { cache: 'no-store' })
      const json = await res.json()
      if (json.success) setBoard(json.data)
    } catch { /* panel is optional */ } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const rows = useMemo(() => {
    const all = board?.rows ?? []
    return channel ? all.filter(r => (isB2cBooking(r.agent) ? 'B2C' : 'B2B') === channel) : all
  }, [board, channel])
  const counts = useMemo(() => Object.fromEntries(GROUPS.map(g => [g.key, rows.filter(r => g.states.includes(r.state)).length])), [rows])
  const shown = useMemo(() => {
    const g = GROUPS.find(x => x.key === group)
    return (g ? rows.filter(r => g.states.includes(r.state)) : rows.filter(r => r.state !== 'NOT_APPLICABLE'))
      .sort((a, b) => a.dMinus - b.dMinus || a.ref.localeCompare(b.ref))
  }, [rows, group])

  const inWindow = rows.filter(r => r.dMinus >= 0 && r.dMinus <= (board?.settings.leadDays ?? 3) && r.state !== 'NOT_APPLICABLE')
  const confirmedPct = inWindow.length ? Math.round((inWindow.filter(r => r.sealed).length / inWindow.length) * 100) : 100

  async function runPreview() {
    try {
      const res = await fetch('/api/agenda-release?preview=1', { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      setPreview(json.data.wouldSend ?? [])
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Preview failed') }
  }

  if (!board && loading) {
    return <div className="flex h-24 items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs text-slate-400"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading confirmed-agenda status…</div>
  }
  if (!board) return null
  const s = board.settings

  return (
    <section className="relative overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-sm">
      <div className="pointer-events-none absolute -right-20 -top-24 h-60 w-60 rounded-full bg-gradient-to-br from-emerald-200/50 to-sky-200/40 blur-3xl" />
      <div className="relative flex flex-wrap items-center gap-3 px-4 pt-4">
        {/* Confirmed ring */}
        <svg width="64" height="64" viewBox="0 0 64 64" className="shrink-0" aria-label={`${confirmedPct}% confirmed`}>
          <circle cx="32" cy="32" r="25" fill="none" stroke="#ecfdf5" strokeWidth="7" />
          <circle cx="32" cy="32" r="25" fill="none" stroke="url(#relRing)" strokeWidth="7" strokeLinecap="round"
            strokeDasharray={2 * Math.PI * 25} strokeDashoffset={2 * Math.PI * 25 * (1 - confirmedPct / 100)} transform="rotate(-90 32 32)"
            style={{ transition: 'stroke-dashoffset .9s ease' }} />
          <defs><linearGradient id="relRing" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#10b981" /><stop offset="100%" stopColor="#0ea5e9" /></linearGradient></defs>
          <text x="50%" y="50%" textAnchor="middle" dominantBaseline="middle" fontSize="14" fontWeight="800" fill="#064e3b">{confirmedPct}%</text>
        </svg>
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-sm font-black text-slate-900">
            <ShieldCheck className="h-4 w-4 text-emerald-600" /> Confirmed agenda · D-{s.leadDays} guest send
            {!s.enabled && <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-600">OFF</span>}
          </h3>
          <p className="text-xs text-slate-500">
            Only agendas TE has confirmed go to the guest ({[s.email && 'email', s.whatsapp && 'WhatsApp'].filter(Boolean).join(' + ') || 'no channel on'}, from {String(s.sendFrom).padStart(2, '0')}:00 guest time).
            {' '}<b className="text-emerald-700">{confirmedPct}%</b> of arrivals in the D-{s.leadDays} window are confirmed.
          </p>
          <p className="text-[11px] text-slate-400">Sweep every 10 min · last {ago(board.engine.lastTickAt)}{board.engine.lastSummary ? ` · ${board.engine.lastSummary}` : ''}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => void runPreview()} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50" title="What the next sweep would send — sends nothing">
            <Eye className="h-3.5 w-3.5" /> Next sweep
          </button>
          <button onClick={() => void load()} className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50" title="Refresh"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
          {board.canManage && (
            <button onClick={() => setShowSettings(true)} className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50" title="Settings"><Settings2 className="h-3.5 w-3.5" /></button>
          )}
        </div>
      </div>

      {preview && (
        <div className="relative mx-4 mt-3 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900">
          <button onClick={() => setPreview(null)} className="absolute right-2 top-2 text-violet-400 hover:text-violet-700"><X className="h-3.5 w-3.5" /></button>
          <p className="font-bold"><Rocket className="mr-1 inline h-3.5 w-3.5" /> Next sweep would send {preview.length} confirmed agenda{preview.length === 1 ? '' : 's'} (dry run — nothing sent)</p>
          {preview.slice(0, 12).map(p => <p key={p.ref} className="font-mono text-[11px]">{p.ref} → {p.to}</p>)}
        </div>
      )}

      {/* Tiles */}
      <div className="relative mt-3 grid grid-cols-2 gap-2 px-4 sm:grid-cols-3 lg:grid-cols-5">
        {GROUPS.map(g => {
          const n = counts[g.key] ?? 0
          const active = group === g.key
          return (
            <button key={g.key} onClick={() => { setGroup(active ? null : g.key); setOpen(true) }}
              className={`group relative overflow-hidden rounded-xl border p-3 text-left transition hover:-translate-y-0.5 hover:shadow-md ${active ? 'border-transparent ring-2 ring-emerald-300' : 'border-slate-200'}`}>
              <span className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${g.grad}`} />
              <div className="flex items-center justify-between">
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow ${g.grad}`}><g.icon className="h-3.5 w-3.5" /></span>
                <span className="text-2xl font-black text-slate-900">{n}</span>
              </div>
              <p className="mt-1 text-[11px] font-bold text-slate-600">{g.label}</p>
            </button>
          )
        })}
      </div>

      <div className="relative px-4 pb-3 pt-2">
        <button onClick={() => setOpen(v => !v)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800">
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          {open ? 'Hide' : 'Show'} bookings{group ? ` · ${GROUPS.find(g => g.key === group)?.label}` : ''} ({shown.length})
        </button>
        {open && (
          <div className="mt-2 max-h-[420px] overflow-auto rounded-xl border border-slate-200">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-3 py-2 text-left">Booking</th>
                  <th className="px-3 py-2 text-left">Arrival</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 text-left">What happens</th>
                  <th className="px-3 py-2 text-left">Channels</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map(r => {
                  const m = STATE_META[r.state]
                  const ls = r.lastSend
                  return (
                    <tr key={r.ref} className="hover:bg-emerald-50/40">
                      <td className="px-3 py-2">
                        <Link href={`/dashboard/bookings/${encodeURIComponent(r.ref)}/agenda`} className="font-mono font-bold text-slate-800 hover:text-emerald-700 hover:underline">{r.ref}</Link>
                        <p className="max-w-[180px] truncate text-[11px] text-slate-500">{r.guest} · {r.pax}{r.agent ? ` · ${r.agent}` : ''}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{day(r.arrival)}<p className="text-[10px] text-slate-400">D-{r.dMinus}</p></td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold ${TONE_CHIP[m.tone]}`}>{m.emoji} {m.short}</span>
                        {r.sealed && <p className="mt-0.5 text-[10px] text-emerald-700">🛡️ {r.sealed.by ?? 'TE'}</p>}
                      </td>
                      <td className="px-3 py-2 text-slate-700">{r.headline}{r.changedSinceSent && <span className="ml-1 text-amber-700">· changed since sent</span>}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {ls ? (
                            <>
                              {ls.email && <span className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] ${ls.email.ok ? 'bg-sky-50 text-sky-700' : 'bg-rose-50 text-rose-700'}`}><Mail className="h-3 w-3" />{ls.email.ok ? '✓' : '✗'}</span>}
                              {ls.whatsapp.map((w, i) => <span key={i} className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] ${w.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}><MessageCircle className="h-3 w-3" />{w.who[0].toUpperCase()}{w.ok ? '✓' : '✗'}</span>)}
                            </>
                          ) : (
                            <>
                              {r.recipients.email && <span className="inline-flex items-center gap-0.5 rounded bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-500"><Mail className="h-3 w-3" />·</span>}
                              {r.recipients.whatsapp.map((w, i) => <span key={i} className="inline-flex items-center gap-0.5 rounded bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-500"><MessageCircle className="h-3 w-3" />{w.who[0].toUpperCase()}</span>)}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {!shown.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">Nothing here.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showSettings && <SettingsModal initial={s} onClose={() => setShowSettings(false)} onSaved={() => { setShowSettings(false); void load() }} />}
    </section>
  )
}

function SettingsModal({ initial, onClose, onSaved }: { initial: ReleaseSettings; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState(initial)
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof ReleaseSettings>(k: K, v: ReleaseSettings[K]) => setS(p => ({ ...p, [k]: v }))

  async function save() {
    if (s.enabled && !initial.enabled && !window.confirm('Turn the automatic send ON? Confirmed agendas will go to real guests by email / WhatsApp.')) return
    setSaving(true)
    try {
      const res = await fetch('/api/agenda-release', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Saved')
      onSaved()
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Save failed') } finally { setSaving(false) }
  }

  const toggle = (k: 'enabled' | 'email' | 'whatsapp' | 'resendOnChange', title: string, sub: string) => (
    <button key={k} type="button" onClick={() => set(k, !s[k])}
      className={`flex items-center gap-3 rounded-xl border p-3 text-left ${s[k] ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-white'}`}>
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${s[k] ? 'bg-emerald-500' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${s[k] ? 'left-[18px]' : 'left-0.5'}`} />
      </span>
      <span><span className="block text-sm font-semibold text-slate-800">{title}</span><span className="block text-[11px] text-slate-500">{sub}</span></span>
    </button>
  )
  const num = (k: 'leadDays' | 'lastDay' | 'sendFrom' | 'sendUntil', label: string, min: number, max: number) => (
    <label key={k} className="block text-xs font-semibold text-slate-600">{label}
      <input type="number" min={min} max={max} value={s[k]} onChange={e => set(k, Number(e.target.value))}
        className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
    </label>
  )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-base font-black text-slate-900"><ShieldCheck className="h-5 w-5 text-emerald-600" /> Confirmed agenda send</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">Always on: an agenda goes to the guest <b>only after TE confirms it</b>. These settings choose how and when.</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {toggle('enabled', 'Automatic send', 'master switch')}
          {toggle('resendOnChange', 'Re-send when changed', 're-confirmed after it went out')}
          {toggle('email', 'Email', 'agenda PDF + tour confirmation')}
          {toggle('whatsapp', 'WhatsApp', 'approved template, lands cold')}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {num('leadDays', 'Send at D-', 1, 14)}
          {num('lastDay', 'Latest D-', 0, 14)}
          {num('sendFrom', 'From (h)', 0, 22)}
          {num('sendUntil', 'Until (h)', 1, 24)}
        </div>
        <label className="mt-3 block text-xs font-semibold text-slate-600">Driver details in the PDF
          <select value={s.drivers} onChange={e => set('drivers', e.target.value as ReleaseSettings['drivers'])} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm">
            <option value="VIETNAM">Vietnam only (as before)</option>
            <option value="ALL">Every country</option>
            <option value="NONE">Never</option>
          </select>
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
          <button onClick={() => void save()} disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save
          </button>
        </div>
      </div>
    </div>
  )
}
