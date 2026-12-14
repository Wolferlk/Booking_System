'use client'

/**
 * Settings → Tour Missing Details.
 *
 * Master ON/OFF (default OFF), what counts as missing, when to ask (D-10,
 * daily time, weekdays), reminder rhythm (daily / every N days / off, urgent
 * from D-3, max reminders), who gets it (To guest + agent, CC list, file
 * handler, agent directory), channels, AI reply reading, plus a dry-run
 * preview, run now, test mail and the WhatsApp template registration.
 * lib/missing-details, /api/admin/missing-details.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Bot, Eye, FileWarning, Loader2, MessageCircle, Play, Save, Send, TestTube2 } from 'lucide-react'
import { Card, CardBody } from '@/components/ui/card'
import {
  MD_COUNTRIES, type MdCountry, type MdRun, type MissingDetailsConfig,
} from '@/lib/missing-details/shared'

interface PlanLine { bookingRef: string; arrival: string; daysToGo: number; action: string; reason: string; missing: string[]; hasEmail: boolean; hasPhone: boolean }

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const TIMEZONES = ['Asia/Colombo', 'Asia/Ho_Chi_Minh', 'Asia/Singapore', 'Asia/Kuala_Lumpur', 'Asia/Dubai']
const COUNTRY_LABEL: Record<MdCountry, string> = { VIETNAM: '🇻🇳 Vietnam', SRILANKA: '🇱🇰 Sri Lanka', SINGAPORE: '🇸🇬 Singapore', MALAYSIA: '🇲🇾 Malaysia', SINGAPORE_MALAYSIA: '🇸🇬🇲🇾 SG + MY' }
const EDITABLE = ['enabled', 'pageDays', 'triggerDays', 'checks', 'flightRule', 'channels', 'hour', 'minute', 'timezone', 'days', 'reminder',
  'emailToGuest', 'emailToAgent', 'cc', 'ccFileHandler', 'ccAgentDirectory', 'whatsappTo', 'aiWrittenIntro', 'replyAi', 'countries', 'maxPerRun', 'signature'] as const
const pick = (s: MissingDetailsConfig | null) => s ? JSON.stringify(EDITABLE.map(k => s[k])) : ''
const pad = (n: number) => String(n).padStart(2, '0')

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-slate-800">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-slate-400">{hint}</p>}
      </div>
      <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${on ? 'bg-emerald-500' : 'bg-slate-300'}`}>
        <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
      </button>
    </div>
  )
}

const box = 'rounded-xl border border-slate-200 p-4 space-y-3'
const h = 'text-xs font-bold uppercase tracking-wide text-slate-500'
const num = 'w-20 rounded-lg border border-slate-300 px-2 py-1 text-sm'

export default function MissingDetailsSettings() {
  const [saved, setSaved] = useState<MissingDetailsConfig | null>(null)
  const [cfg, setCfg] = useState<MissingDetailsConfig | null>(null)
  const [template, setTemplate] = useState<{ name: string; body: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [ccDraft, setCcDraft] = useState('')
  const [testRef, setTestRef] = useState('')
  const [testTo, setTestTo] = useState('')
  const [plan, setPlan] = useState<PlanLine[] | null>(null)

  const load = useCallback(async () => {
    try {
      const j = await fetch('/api/admin/missing-details').then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setSaved(j.data.settings); setCfg(j.data.settings); setTemplate(j.data.template)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load Tour Missing Details settings') }
  }, [])
  useEffect(() => { void load() }, [load])
  const dirty = useMemo(() => pick(cfg) !== pick(saved), [cfg, saved])

  if (!cfg) {
    return <Card><CardBody className="flex items-center gap-2 p-5 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading Tour Missing Details…</CardBody></Card>
  }
  const set = (p: Partial<MissingDetailsConfig>) => setCfg({ ...cfg, ...p })

  async function post(action: string, extra: Record<string, unknown> = {}, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(action)
    try {
      const j = await fetch('/api/admin/missing-details', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }),
      }).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      toast.success(j.message ?? 'Done')
      if (action === 'save') { setSaved(j.data.settings); setCfg(j.data.settings) }
      if (action === 'run') void load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Failed') } finally { setBusy(null) }
  }

  async function loadPlan() {
    setBusy('plan')
    try {
      const j = await fetch('/api/admin/missing-details?plan=1').then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setPlan(j.data.lines)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Failed') } finally { setBusy(null) }
  }

  const addCc = () => {
    const list = ccDraft.split(/[,;\s]+/).map(s => s.trim().toLowerCase()).filter(s => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s))
    if (!list.length) { toast.error('Enter a valid email'); return }
    set({ cc: Array.from(new Set([...cfg.cc, ...list])) }); setCcDraft('')
  }

  const toSend = plan?.filter(l => ['first', 'reminder', 'urgent'].includes(l.action)) ?? []

  return (
    <Card>
      <CardBody className="space-y-5 p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 text-rose-600"><FileWarning className="h-5 w-5" /></span>
            <div>
              <h3 className="text-base font-semibold text-slate-900">Tour Missing Details</h3>
              <p className="text-sm text-slate-500">
                From D-{cfg.triggerDays}, email guest + agent (one running thread) and WhatsApp an upload link for missing flights,
                own-arrangement hotel names and guest phone / email. Replies are read by AI and applied to the booking.{' '}
                <Link href="/dashboard/tour-missing-details" className="font-medium text-teal-700 hover:underline">Open the page →</Link>
              </p>
            </div>
          </div>
          <Toggle on={cfg.enabled} onChange={v => set({ enabled: v })} label={cfg.enabled ? 'Automation ON' : 'Automation OFF'} />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {/* What counts */}
          <div className={box}>
            <p className={h}>What counts as missing</p>
            <Toggle on={cfg.checks.arrivalFlight} onChange={v => set({ checks: { ...cfg.checks, arrivalFlight: v } })} label="🛬 Arrival flight" />
            <Toggle on={cfg.checks.departureFlight} onChange={v => set({ checks: { ...cfg.checks, departureFlight: v } })} label="🛫 Departure flight" />
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-600">Flight rule</span>
              <select value={cfg.flightRule} onChange={e => set({ flightRule: e.target.value as MissingDetailsConfig['flightRule'] })} className="rounded-lg border border-slate-300 px-2 py-1 text-sm">
                <option value="arrival_departure">Need arrival AND departure flight</option>
                <option value="any">Any one flight is enough</option>
              </select>
            </div>
            <Toggle on={cfg.checks.ownHotel} onChange={v => set({ checks: { ...cfg.checks, ownHotel: v } })} label="🏨 Own-arrangement hotel with no name" />
            <Toggle on={cfg.checks.guestPhone} onChange={v => set({ checks: { ...cfg.checks, guestPhone: v } })} label="📞 Guest phone / WhatsApp" />
            <Toggle on={cfg.checks.guestEmail} onChange={v => set({ checks: { ...cfg.checks, guestEmail: v } })} label="✉️ Guest email" />
            <p className="text-xs text-slate-400">Hotel Only / Activity Only files never need flights; Flight Only never needs hotels. Test bookings are never contacted.</p>
          </div>

          {/* When */}
          <div className={box}>
            <p className={h}>When</p>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
              First ask at <b>D-</b><input type="number" min={0} max={60} value={cfg.triggerDays} onChange={e => set({ triggerDays: Number(e.target.value) })} className={num} />
              · page shows <b>D-</b><input type="number" min={1} max={60} value={cfg.pageDays} onChange={e => set({ pageDays: Number(e.target.value) })} className={num} />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
              Daily at
              <input type="time" value={`${pad(cfg.hour)}:${pad(cfg.minute)}`} onChange={e => { const [hh, mm] = e.target.value.split(':').map(Number); set({ hour: hh || 0, minute: mm || 0 }) }} className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
              <select value={cfg.timezone} onChange={e => set({ timezone: e.target.value })} className="rounded-lg border border-slate-300 px-2 py-1 text-sm">
                {TIMEZONES.map(t => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div className="flex flex-wrap gap-1">
              {DAYS.map((d, i) => (
                <button key={d} type="button" onClick={() => set({ days: cfg.days.includes(i) ? cfg.days.filter(x => x !== i) : [...cfg.days, i].sort() })}
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${cfg.days.includes(i) ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-500'}`}>{d}</button>
              ))}
            </div>
            <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                Reminders
                <select value={cfg.reminder.mode} onChange={e => set({ reminder: { ...cfg.reminder, mode: e.target.value as MissingDetailsConfig['reminder']['mode'] } })} className="rounded-lg border border-slate-300 px-2 py-1 text-sm">
                  <option value="daily">every day</option>
                  <option value="every_n_days">every N days</option>
                  <option value="off">off (first mail only)</option>
                </select>
                {cfg.reminder.mode === 'every_n_days' && <>N = <input type="number" min={1} max={14} value={cfg.reminder.everyDays} onChange={e => set({ reminder: { ...cfg.reminder, everyDays: Number(e.target.value) } })} className={num} /></>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                URGENT every round from D-<input type="number" min={0} max={14} value={cfg.reminder.urgentDays} onChange={e => set({ reminder: { ...cfg.reminder, urgentDays: Number(e.target.value) } })} className={num} />
                · max <input type="number" min={0} max={30} value={cfg.reminder.maxReminders} onChange={e => set({ reminder: { ...cfg.reminder, maxReminders: Number(e.target.value) } })} className={num} /> reminders
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              {MD_COUNTRIES.map(c => (
                <button key={c} type="button" onClick={() => set({ countries: cfg.countries.includes(c) ? cfg.countries.filter(x => x !== c) : [...cfg.countries, c] })}
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${cfg.countries.includes(c) ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-500'}`}>{COUNTRY_LABEL[c]}</button>
              ))}
              <span className="self-center text-xs text-slate-400">{cfg.countries.length ? '' : '(none picked = every country)'}</span>
            </div>
          </div>

          {/* Who */}
          <div className={box}>
            <p className={h}>Who — one mail thread per booking</p>
            <Toggle on={cfg.emailToGuest} onChange={v => set({ emailToGuest: v })} label="To: every guest email on the booking" />
            <Toggle on={cfg.emailToAgent} onChange={v => set({ emailToAgent: v })} label="To: the agent's email" hint="Booking's agent email, else the agent directory's main address" />
            <div>
              <p className="mb-1 text-sm font-medium text-slate-800">CC on every mail <span className="font-normal text-slate-400">(Travel Experience team…)</span></p>
              <div className="flex flex-wrap gap-1">
                {cfg.cc.map(a => (
                  <span key={a} className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-xs text-teal-800">
                    {a}<button type="button" onClick={() => set({ cc: cfg.cc.filter(x => x !== a) })}>×</button>
                  </span>
                ))}
              </div>
              <div className="mt-1 flex gap-2">
                <input value={ccDraft} onChange={e => setCcDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCc() } }}
                  placeholder="te.team@aahaas.com" className="flex-1 rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                <button type="button" onClick={addCc} className="rounded-lg border border-slate-300 px-3 text-sm">Add</button>
              </div>
            </div>
            <Toggle on={cfg.ccFileHandler} onChange={v => set({ ccFileHandler: v })} label="CC the file handler" />
            <Toggle on={cfg.ccAgentDirectory} onChange={v => set({ ccAgentDirectory: v })} label="CC the agent's extra directory addresses" />
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-slate-700">Signature</span>
              <input value={cfg.signature} onChange={e => set({ signature: e.target.value })} className="w-56 rounded-lg border border-slate-300 px-2 py-1 text-sm" />
            </div>
          </div>

          {/* Channels + AI */}
          <div className={box}>
            <p className={h}>Channels & AI</p>
            <Toggle on={cfg.channels.email} onChange={v => set({ channels: { ...cfg.channels, email: v } })} label="📧 Email" />
            <Toggle on={cfg.channels.whatsapp} onChange={v => set({ channels: { ...cfg.channels, whatsapp: v } })} label="💬 WhatsApp the upload link" hint="Text inside the 24-h window, else the approved template" />
            {cfg.channels.whatsapp && (
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-600">WhatsApp to</span>
                <select value={cfg.whatsappTo} onChange={e => set({ whatsappTo: e.target.value as MissingDetailsConfig['whatsappTo'] })} className="rounded-lg border border-slate-300 px-2 py-1 text-sm">
                  <option value="route">Booking&apos;s guest/agent setting</option>
                  <option value="guest">Guest only</option>
                  <option value="agent">Agent only</option>
                  <option value="both">Guest and agent</option>
                </select>
              </div>
            )}
            <Toggle on={cfg.aiWrittenIntro} onChange={v => set({ aiWrittenIntro: v })} label="✨ AI-written friendly opening" hint="gpt-4o-mini writes 2–3 sentences; the checklist is always fixed text" />
            <div className="space-y-2 rounded-lg bg-violet-50/60 p-3">
              <Toggle on={cfg.replyAi.enabled} onChange={v => set({ replyAi: { ...cfg.replyAi, enabled: v } })} label="🤖 Read replies with AI" hint="Mail text, e-ticket images and PDFs → flights, hotel names, contacts" />
              {cfg.replyAi.enabled && (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <select value={cfg.replyAi.mode} onChange={e => set({ replyAi: { ...cfg.replyAi, mode: e.target.value as 'auto' | 'review' } })} className="rounded-lg border border-slate-300 px-2 py-1 text-sm">
                      <option value="auto">Apply automatically</option>
                      <option value="review">Queue for staff review</option>
                    </select>
                    {cfg.replyAi.mode === 'auto' && <>when ≥ <input type="number" min={0} max={100} value={Math.round(cfg.replyAi.minConfidence * 100)} onChange={e => set({ replyAi: { ...cfg.replyAi, minConfidence: Number(e.target.value) / 100 } })} className={num} />% sure</>}
                  </div>
                  <div className="flex items-center gap-2 text-sm">Check every <input type="number" min={5} max={240} value={cfg.replyAi.everyMinutes} onChange={e => set({ replyAi: { ...cfg.replyAi, everyMinutes: Number(e.target.value) } })} className={num} /> min</div>
                  <Toggle on={cfg.replyAi.ackReply} onChange={v => set({ replyAi: { ...cfg.replyAi, ackReply: v } })} label="🙏 Thank-you reply in the thread" hint="Says what was received and what is still open" />
                </>
              )}
              <p className="text-xs text-slate-500">AI only fills blanks — never overwrites a contact, hotel name or flight already on file.</p>
            </div>
          </div>
        </div>

        {/* Save + tools */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <button disabled={!dirty || !!busy} onClick={() => post('save', { settings: cfg })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
            {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
          </button>
          <button disabled={!!busy} onClick={loadPlan} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50">
            {busy === 'plan' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />} Preview today&apos;s round
          </button>
          <button disabled={!!busy || dirty} onClick={() => post('run', {}, 'Run the round now? Real emails and WhatsApp messages go to every due guest and agent.')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 px-3 py-2 text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-50" title={dirty ? 'Save first' : ''}>
            {busy === 'run' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Run now
          </button>
          <button disabled={!!busy} onClick={() => post('sweep')} className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 px-3 py-2 text-sm text-violet-700 hover:bg-violet-50">
            {busy === 'sweep' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />} Read replies now
          </button>
          {dirty && <span className="text-xs font-medium text-amber-600">Unsaved changes</span>}
        </div>

        {plan && (
          <div className="rounded-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2 text-sm">
              <span><b>{toSend.length}</b> would be contacted today · {plan.length} files checked</span>
              <button onClick={() => setPlan(null)} className="text-xs text-slate-500">Close</button>
            </div>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-xs">
                <tbody>
                  {plan.filter(l => l.action !== 'skip' || l.missing.length).map(l => (
                    <tr key={l.bookingRef} className="border-t border-slate-50">
                      <td className="px-3 py-1.5 font-semibold">{l.bookingRef}</td>
                      <td className="px-3 py-1.5 text-slate-500">D-{l.daysToGo}</td>
                      <td className="px-3 py-1.5">
                        <span className={`rounded px-1.5 py-0.5 font-bold ${l.action === 'first' ? 'bg-teal-100 text-teal-800' : l.action === 'urgent' ? 'bg-rose-100 text-rose-700' : l.action === 'reminder' ? 'bg-sky-100 text-sky-800' : l.action === 'resolve' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{l.action}</span>
                      </td>
                      <td className="px-3 py-1.5 text-slate-600">{l.missing.join(', ')}</td>
                      <td className="px-3 py-1.5 text-slate-400">{l.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          <div className={box}>
            <p className={h}>Test mail (sends only to you)</p>
            <div className="flex flex-wrap gap-2">
              <input value={testRef} onChange={e => setTestRef(e.target.value)} placeholder="Booking ref e.g. VN43915" className="w-40 rounded-lg border border-slate-300 px-2 py-1 text-sm" />
              <input value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="you@aahaas.com" className="flex-1 rounded-lg border border-slate-300 px-2 py-1 text-sm" />
              <button disabled={!!busy || !testRef || !testTo} onClick={() => post('test', { ref: testRef.trim(), to: testTo.trim() })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1 text-sm hover:bg-slate-50 disabled:opacity-50">
                {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <TestTube2 className="h-4 w-4" />} Send test
              </button>
            </div>
          </div>
          <div className={box}>
            <p className={h}>WhatsApp template</p>
            <p className="text-xs text-slate-500">Guests outside the 24-hour window only get an <b>approved</b> template: <code>{template?.name}</code>. Submit it once, then wait for Meta&apos;s approval.</p>
            <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap rounded bg-emerald-50 p-2 text-[11px] text-emerald-900">{template?.body}</pre>
            <button disabled={!!busy} onClick={() => post('template', {}, 'Submit the missing-details WhatsApp template to Meta for review?')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 px-3 py-1 text-sm text-emerald-700 hover:bg-emerald-50">
              {busy === 'template' ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />} Submit template to Meta
            </button>
          </div>
        </div>

        {/* History */}
        <div>
          <p className={h}>Last runs</p>
          <p className="mt-1 text-xs text-slate-400">Last round: {cfg.lastRunAt ? new Date(cfg.lastRunAt).toLocaleString() : 'never'}{cfg.lastStatus ? ` · ${cfg.lastStatus}` : ''}{cfg.lastError ? ` · ${cfg.lastError}` : ''} · replies last read: {cfg.lastReplySweepAt ? new Date(cfg.lastReplySweepAt).toLocaleString() : 'never'}</p>
          {cfg.history.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-slate-600">
              {cfg.history.slice(0, 8).map((r: MdRun, i) => (
                <li key={i} className="flex flex-wrap gap-x-3">
                  <span className="text-slate-400">{new Date(r.at).toLocaleString()}</span>
                  <span className={r.status === 'error' ? 'text-rose-600' : 'text-slate-700'}>{r.trigger}{r.by ? ` by ${r.by}` : ''} · {r.status}</span>
                  <span><Send className="mr-0.5 inline h-3 w-3" />{r.firstMails} first · {r.reminders} reminders · {r.whatsapps} WA · {r.failed} failed · {r.checked} checked</span>
                  {r.note && <span className="text-rose-500">{r.note}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardBody>
    </Card>
  )
}
