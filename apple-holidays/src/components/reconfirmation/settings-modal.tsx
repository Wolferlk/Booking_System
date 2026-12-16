'use client'

/** Reconfirmation desk → Settings: the automation, timing, channels, template. */
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Bot, Clock, Loader2, Mail, MailCheck, MessageCircle, Plus, Power, RotateCcw, Send, Settings2, X, Sparkles, ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  DEFAULT_CALL_TIMES, FINAL_AGENDA_NOTICE, MAX_CALL_TIMES, callTimeText, normaliseCallTimes, type ReconfirmSettings,
} from '@/lib/reconfirmation/types'
import { api } from './ui'

const COUNTRIES = [
  { value: 'VIETNAM', label: 'Vietnam' },
  { value: 'SRILANKA', label: 'Sri Lanka' },
  { value: 'SINGAPORE_MALAYSIA', label: 'Singapore & Malaysia' },
]

interface Tpl { name: string; status: string | null; error: string | null; body: string }

export default function SettingsModal({ initial, canManage, onClose, onSaved }: {
  initial: ReconfirmSettings
  canManage: boolean
  onClose: () => void
  onSaved: (s: ReconfirmSettings) => void
}) {
  const [s, setS] = useState<ReconfirmSettings>(() => {
    const callTimes = normaliseCallTimes(initial.callTimes)
    return { ...initial, callTimes, maxAttempts: callTimes.length }
  })
  const [cc, setCc] = useState('')
  const [saving, setSaving] = useState(false)
  const [tpl, setTpl] = useState<Tpl | null>(null)
  const [tplBusy, setTplBusy] = useState(false)

  useEffect(() => { api<Tpl>('/api/reconfirmation/template').then(r => setTpl(r.data)).catch(() => {}) }, [])

  const set = <K extends keyof ReconfirmSettings>(k: K, v: ReconfirmSettings[K]) => setS(p => ({ ...p, [k]: v }))

  const save = async () => {
    if (s.enabled && !initial.enabled && !window.confirm(
      'Turn AUTOMATIC reconfirmation ON?\n\nFrom the next tick (≤ 2 min) the system will:\n' +
      `• open every tour arriving within ${s.leadDays} days\n• ring guests with AI calls (up to ${s.callTimes.length} tries at ${s.callTimes.map(callTimeText).join(', ')} guest time)\n` +
      `${s.autoFallback ? '• email + WhatsApp the final agenda to guests/agents ONLY when the calls fail\n' : ''}` +
      `${s.callConfirmEmail ? '• email a "tour reconfirmed" note + call transcript after an answered call (only when there is an email)\n' : ''}` +
      `${s.waReplyReconfirm ? `• ask guests to reply YES on WhatsApp when the call fails; no YES within ${s.waReplyWaitHours} h → email the team (Alert Auto Mail)\n` : ''}` +
      `${s.autoBuildAgenda ? '• build missing movement charts with AI (uses AI tokens)\n' : ''}\nThese reach real customers.`,
    )) return
    setSaving(true)
    try {
      const { data, message } = await api<ReconfirmSettings>('/api/reconfirmation/settings', 'PUT', s)
      toast.success(message || 'Saved')
      onSaved(data)
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally { setSaving(false) }
  }

  const submitTpl = async () => {
    if (!window.confirm('Submit the final-agenda WhatsApp template to Meta for review?')) return
    setTplBusy(true)
    try {
      const { message } = await api('/api/reconfirmation/template', 'POST')
      toast.success(message || 'Submitted')
      const r = await api<Tpl>('/api/reconfirmation/template?fresh=1'); setTpl(r.data)
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Submit failed') } finally { setTplBusy(false) }
  }

  const ro = !canManage
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/60" onClick={onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between bg-gradient-to-r from-slate-900 to-violet-900 px-5 py-4 text-white">
          <h3 className="flex items-center gap-2 text-lg font-bold"><Settings2 className="h-5 w-5" /> Reconfirmation settings</h3>
          <button onClick={onClose} className="rounded-lg p-1.5 text-white/70 hover:bg-white/10"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {ro && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">View only — TE leads and admins can change these.</p>}

          {/* master switch */}
          <button disabled={ro} onClick={() => set('enabled', !s.enabled)}
            className={cn('flex w-full items-center gap-4 rounded-2xl border-2 p-4 text-left transition',
              s.enabled ? 'border-emerald-400 bg-gradient-to-r from-emerald-50 to-teal-50' : 'border-slate-200 bg-slate-50')}>
            <span className={cn('flex h-12 w-12 items-center justify-center rounded-xl', s.enabled ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/30' : 'bg-slate-200 text-slate-500')}>
              <Power className="h-6 w-6" />
            </span>
            <span className="flex-1">
              <span className="block font-bold text-slate-900">Automatic reconfirmation {s.enabled ? 'ON' : 'OFF'}</span>
              <span className="block text-sm text-slate-500">
                {s.enabled ? 'The desk opens tours, rings guests and sends the final agenda by itself.' : 'Manual only — staff press Call / Send on each booking. Call results are still read back.'}
              </span>
            </span>
            <span className={cn('relative h-7 w-12 rounded-full transition', s.enabled ? 'bg-emerald-500' : 'bg-slate-300')}>
              <span className={cn('absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all', s.enabled ? 'left-6' : 'left-1')} />
            </span>
          </button>

          {/* the flow, as configured */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-900 p-3 text-xs font-semibold text-white">
            <span className="rounded-full bg-white/10 px-2.5 py-1">D-{s.leadDays} opens</span>→
            <span className="rounded-full bg-violet-500/30 px-2.5 py-1"><Bot className="mr-1 inline h-3 w-3" />{s.callTimes.length} AI {s.callTimes.length === 1 ? 'try' : 'tries'} · {s.callTimes.map(callTimeText).join(' → ')}</span>→
            <span className="rounded-full bg-emerald-500/30 px-2.5 py-1">Answered → Reconfirmed{s.callConfirmEmail ? ' + transcript email (if email)' : ''}</span>
            <span className="text-white/40">·</span>
            <span className="rounded-full bg-amber-500/30 px-2.5 py-1">Not answered → {s.autoFallback ? 'auto' : 'manual'} final agenda {[s.fallbackEmail && 'email', s.fallbackWhatsapp && 'WhatsApp'].filter(Boolean).join(' + ')}</span>
            {s.waReplyReconfirm && <>→
              <span className="rounded-full bg-teal-500/30 px-2.5 py-1">WhatsApp asks “reply YES” · YES → Reconfirmed · else / {s.waReplyWaitHours} h silence → team email</span></>}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Num label="Open at D-" value={s.leadDays} min={1} max={30} ro={ro} onChange={v => set('leadDays', v)} hint="days before arrival" />
            <CallTimes times={s.callTimes} ro={ro} onChange={v => setS(p => ({ ...p, callTimes: v, maxAttempts: v.length }))} />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Toggle on={s.autoFallback} ro={ro} onChange={v => set('autoFallback', v)} icon={Send} title="Send final agenda automatically" sub="when the AI tries are used up" />
            <Toggle on={s.fallbackEmail} ro={ro} onChange={v => set('fallbackEmail', v)} icon={Mail} title="Email" sub="agenda PDF + notice" />
            <Toggle on={s.fallbackWhatsapp} ro={ro} onChange={v => set('fallbackWhatsapp', v)} icon={MessageCircle} title="WhatsApp" sub="PDF to guest / agent (route)" />
            <Toggle on={s.skipClientConfirmed} ro={ro} onChange={v => set('skipClientConfirmed', v)} icon={Bot} title='Skip "Client Confirmed"' sub="status already counts as reconfirmed" />
            <Toggle on={s.autoBuildAgenda} ro={ro} onChange={v => set('autoBuildAgenda', v)} icon={Sparkles} title="Build missing agendas with AI" sub="for bookings on the desk with no movement chart (2 per tick)" />
            <Toggle on={s.requireConfirmedAgenda} ro={ro} onChange={v => set('requireConfirmedAgenda', v)} icon={ShieldCheck} title="Only after TE confirms the agenda" sub="Guest Autopilot waits for the seal: no AI call (reconfirm, on-tour, after-tour), final agenda, daily trip plan or D-3 trip-page message until the agenda is slid to Confirmed" />
            <Toggle on={s.callConfirmEmail} ro={ro} onChange={v => set('callConfirmEmail', v)} icon={MailCheck} title="Call answered → transcript email" sub="tour-reconfirmed note + call transcript, only if there is an email (no final agenda)" />
          </div>

          <div className={cn('space-y-2 rounded-xl border p-3', s.waReplyReconfirm ? 'border-teal-300 bg-teal-50/50' : 'border-slate-200')}>
            <Toggle on={s.waReplyReconfirm} ro={ro} onChange={v => set('waReplyReconfirm', v)} icon={MessageCircle}
              title="WhatsApp reply reconfirm (call-missed backup)"
              sub="AI call not answered / not allowed / could not ring → the final-agenda WhatsApp lists what the guest must check (flight, first pickup, hotels, guests) and asks them to reply YES. YES = reconfirmed. Any other reply, or no reply in time → Needs attention + a “human needed” email (Settings → Alert Auto Mail). Default OFF." />
            {s.waReplyReconfirm && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Num label="Wait for reply" value={s.waReplyWaitHours} min={1} max={48} ro={ro} onChange={v => set('waReplyWaitHours', v)} hint="hours (never past the arrival day)" icon={Clock} />
                <p className="self-center text-[11px] leading-snug text-slate-500">
                  Recipients of the “human needed” email: Settings → Alert Auto Mail → <b>Reconfirmation — human needed</b>. With no To address it goes to the booking&apos;s file handler.
                </p>
              </div>
            )}
          </div>

          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wider text-slate-400">Countries on the desk</p>
            <div className="flex flex-wrap gap-2">
              {COUNTRIES.map(c => {
                const on = s.countries.length === 0 || s.countries.includes(c.value)
                return (
                  <button key={c.value} disabled={ro} onClick={() => {
                    const all = s.countries.length === 0 ? COUNTRIES.map(x => x.value) : s.countries
                    const next = on ? all.filter(x => x !== c.value) : [...all, c.value]
                    set('countries', next.length === COUNTRIES.length ? [] : next)
                  }} className={cn('rounded-full border px-3 py-1 text-sm font-semibold', on ? 'border-violet-300 bg-violet-50 text-violet-700' : 'border-slate-200 text-slate-400')}>
                    {c.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wider text-slate-400">Always CC the final-agenda email</p>
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 p-2">
              {s.ccEmails.map(e => (
                <span key={e} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs">
                  {e}{!ro && <button onClick={() => set('ccEmails', s.ccEmails.filter(x => x !== e))}><X className="h-3 w-3" /></button>}
                </span>
              ))}
              {!ro && (
                <input value={cc} onChange={e => setCc(e.target.value)} placeholder="ops@… and Enter"
                  onKeyDown={e => {
                    if ((e.key === 'Enter' || e.key === ',') && cc.trim()) {
                      e.preventDefault()
                      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cc.trim())) { set('ccEmails', [...s.ccEmails, cc.trim().toLowerCase()]); setCc('') } else toast.error('Not an email address')
                    }
                  }} className="min-w-[160px] flex-1 px-1 text-sm outline-none" />
              )}
            </div>
          </div>

          {/* template */}
          <div className="rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="flex items-center gap-1.5 text-sm font-bold text-slate-800"><MessageCircle className="h-4 w-4 text-emerald-600" /> WhatsApp template · <span className="font-mono text-xs">{tpl?.name ?? '…'}</span></p>
                <p className="text-xs text-slate-500">PDF header + the full notice — reaches guests who haven&apos;t messaged us in 24 h.</p>
              </div>
              <span className={cn('rounded-full px-2.5 py-1 text-xs font-bold',
                tpl?.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-700' : tpl?.status ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500')}>
                {tpl ? tpl.status ?? 'Not registered' : '…'}
              </span>
            </div>
            {tpl && !tpl.status && canManage && (
              <button disabled={tplBusy} onClick={submitTpl} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                {tplBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Submit to Meta
              </button>
            )}
            {tpl?.error && <p className="mt-2 text-xs text-rose-600">{tpl.error}</p>}
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-violet-700">Show the notice text</summary>
              <div className="mt-2 space-y-2 rounded-lg bg-orange-50 p-3 text-xs text-slate-700">
                {FINAL_AGENDA_NOTICE.map(p => <p key={p}>{p}</p>)}
              </div>
            </details>
          </div>
          {s.updatedAt && <p className="text-xs text-slate-400">Last changed {new Date(s.updatedAt).toLocaleString('en-GB')} by {s.updatedBy}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">Close</button>
          {canManage && (
            <button disabled={saving} onClick={save} className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save settings
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function Num({ label, value, min, max, onChange, hint, ro, icon: Icon }: {
  label: string; value: number; min: number; max: number; onChange: (v: number) => void; hint: string; ro: boolean
  icon?: React.ComponentType<{ className?: string }>
}) {
  return (
    <label className="rounded-xl border border-slate-200 p-3">
      <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">{Icon && <Icon className="h-3 w-3" />}{label}</span>
      <input type="number" min={min} max={max} value={value} disabled={ro}
        onChange={e => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))}
        className="mt-1 w-full bg-transparent text-2xl font-extrabold text-slate-900 outline-none" />
      <span className="text-[11px] text-slate-400">{hint}</span>
    </label>
  )
}

const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th']

/**
 * Reconfirmation call times (guest local): one AI try at each, in order.
 * Times are sorted when a field loses focus, so "1st / 2nd / 3rd" stay true.
 */
function CallTimes({ times, onChange, ro }: { times: string[]; onChange: (v: string[]) => void; ro: boolean }) {
  const tidy = () => onChange(normaliseCallTimes(times))
  const isDefault = times.join() === DEFAULT_CALL_TIMES.join()
  return (
    <div className="rounded-xl border border-slate-200 p-3 sm:col-span-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">
          <Clock className="h-3 w-3" /> AI call times · guest local time
        </span>
        {!ro && !isDefault && (
          <button type="button" onClick={() => onChange([...DEFAULT_CALL_TIMES])}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-700 hover:underline">
            <RotateCcw className="h-3 w-3" /> 9 AM · 1 PM · 6 PM
          </button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        {times.map((t, i) => (
          <label key={i} className="flex flex-col">
            <span className="text-[10px] font-semibold text-slate-500">{ORDINAL[i]} call</span>
            <span className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
              <input type="time" value={t} disabled={ro} onBlur={tidy}
                onChange={e => onChange(times.map((x, j) => (j === i ? e.target.value : x)))}
                className="bg-transparent text-base font-bold text-slate-900 outline-none" />
              {!ro && times.length > 1 && (
                <button type="button" title="Remove this call" onClick={() => onChange(times.filter((_, j) => j !== i))}
                  className="text-slate-400 hover:text-rose-600"><X className="h-3.5 w-3.5" /></button>
              )}
            </span>
          </label>
        ))}
        {!ro && times.length < MAX_CALL_TIMES && (
          <button type="button" onClick={() => {
            const last = times[times.length - 1] ?? '09:00'
            const h = Math.min(23, Number(last.slice(0, 2)) + 2)
            onChange(normaliseCallTimes([...times, `${String(h).padStart(2, '0')}:${last.slice(3, 5) || '00'}`]))
          }} className="inline-flex items-center gap-1 rounded-lg border border-dashed border-violet-300 px-2.5 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50">
            <Plus className="h-3.5 w-3.5" /> Add call
          </button>
        )}
      </div>
      <p className="mt-1.5 text-[11px] text-slate-400">
        Not answered → the next call at the next time. All {times.length} unanswered → final agenda.
        A booking that reaches the desk late starts at the next time. Reconfirmation calls only.
      </p>
    </div>
  )
}

function Toggle({ on, onChange, title, sub, icon: Icon, ro }: {
  on: boolean; onChange: (v: boolean) => void; title: string; sub: string; ro: boolean
  icon: React.ComponentType<{ className?: string }>
}) {
  return (
    <button disabled={ro} onClick={() => onChange(!on)}
      className={cn('flex items-center gap-3 rounded-xl border p-3 text-left', on ? 'border-violet-300 bg-violet-50' : 'border-slate-200')}>
      <Icon className={cn('h-5 w-5', on ? 'text-violet-600' : 'text-slate-400')} />
      <span className="flex-1">
        <span className="block text-sm font-semibold text-slate-800">{title}</span>
        <span className="block text-[11px] text-slate-500">{sub}</span>
      </span>
      <span className={cn('relative h-5 w-9 rounded-full transition', on ? 'bg-violet-600' : 'bg-slate-300')}>
        <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', on ? 'left-[18px]' : 'left-0.5')} />
      </span>
    </button>
  )
}
