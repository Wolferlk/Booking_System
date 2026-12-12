'use client'

/**
 * Team Performance → Automate.
 *
 * Scheduled performance mails: a team brief (leaderboard, star, awards) or one
 * personal report card per person; daily / weekly / monthly / yearly; To, CC
 * and BCC with suggestions from the staff list. Preview, test send (to chosen
 * addresses only), send now, and the run history. Nothing is sent on a
 * schedule until an automation is switched on.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, CalendarClock, CheckCircle2, Copy, Eye, Loader2, Mail, Plus, Send, Trash2, User, Users, X, Zap,
} from 'lucide-react'
import type { TeamPerfAutomation } from '@/lib/team-performance/automations'
import { AUTO_WINDOWS, resolveAutoWindow } from '@/lib/team-performance/window'
import { Modal } from './ui'
import { TIMEZONES } from './scoring-settings'

type Auto = TeamPerfAutomation & { nextRun?: string | null }
type Draft = Partial<Auto> & Pick<Auto, 'name' | 'emoji' | 'enabled' | 'audience' | 'window' | 'schedule' | 'country' | 'people' | 'email' | 'sendToPerson' | 'content'>
interface Staff { id: string; name: string; email: string; role: string; country: string }

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const EMOJIS = ['🏆', '📊', '⭐', '🚀', '🌅', '🌙', '📅', '🎯', '💪', '👥']
const COUNTRIES = [['ALL', 'All countries'], ['VIETNAM', 'Vietnam'], ['SRILANKA', 'Sri Lanka'], ['SINGAPORE_MALAYSIA', 'Singapore / Malaysia']]
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/

const TEMPLATES: { title: string; hint: string; icon: string; patch: (b: Draft) => Draft }[] = [
  { title: 'Daily morning brief', hint: 'Yesterday · Mon–Sat 08:00 · whole team', icon: '🌅',
    patch: b => ({ ...b, name: 'Daily team performance', emoji: '🌅', audience: 'team', window: 'yesterday', schedule: { ...b.schedule, frequency: 'daily', days: [1, 2, 3, 4, 5, 6], hour: 8, minute: 0 } }) },
  { title: 'Evening wrap-up', hint: 'Today so far · Mon–Sat 19:00', icon: '🌙',
    patch: b => ({ ...b, name: 'Evening wrap-up', emoji: '🌙', audience: 'team', window: 'today', schedule: { ...b.schedule, frequency: 'daily', days: [1, 2, 3, 4, 5, 6], hour: 19, minute: 0 }, content: { ...b.content, details: false } }) },
  { title: 'Weekly leaderboard', hint: 'Last week · Monday 09:00', icon: '📊',
    patch: b => ({ ...b, name: 'Weekly leaderboard', emoji: '📊', audience: 'team', window: 'last_week', schedule: { ...b.schedule, frequency: 'weekly', weekday: 1, hour: 9, minute: 0 } }) },
  { title: 'Monthly best performers', hint: 'Last month · 1st of the month 09:00', icon: '🏆',
    patch: b => ({ ...b, name: 'Monthly best performers', emoji: '🏆', audience: 'team', window: 'last_month', schedule: { ...b.schedule, frequency: 'monthly', monthDay: 1, hour: 9, minute: 0 } }) },
  { title: 'Year in review', hint: 'Last year · 1 January 10:00', icon: '🎯',
    patch: b => ({ ...b, name: 'Year in review', emoji: '🎯', audience: 'team', window: 'last_year', schedule: { ...b.schedule, frequency: 'yearly', month: 1, monthDay: 1, hour: 10, minute: 0 } }) },
  { title: 'Personal report cards', hint: 'Each person gets their own · yesterday 08:30', icon: '⭐',
    patch: b => ({ ...b, name: 'Personal daily report card', emoji: '⭐', audience: 'individual', sendToPerson: true, window: 'yesterday', schedule: { ...b.schedule, frequency: 'daily', days: [1, 2, 3, 4, 5, 6], hour: 8, minute: 30 } }) },
]

const hhmm = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`

export function scheduleText(a: Pick<Auto, 'schedule' | 'window'>): string {
  const s = a.schedule
  const at = hhmm(s.hour, s.minute)
  const when = s.frequency === 'daily'
    ? (s.days.length === 7 ? 'Every day' : s.days.join() === '1,2,3,4,5' ? 'Mon–Fri' : s.days.join() === '1,2,3,4,5,6' ? 'Mon–Sat' : s.days.map(d => DOW[d]).join(', '))
    : s.frequency === 'weekly' ? `Every ${DOW[s.weekday]}`
      : s.frequency === 'monthly' ? `Monthly on day ${s.monthDay}`
        : `Every ${s.monthDay} ${MONTHS[s.month - 1]}`
  return `${when} at ${at} · ${AUTO_WINDOWS.find(w => w.id === a.window)?.label ?? a.window}`
}

export default function AutomationStudio({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<Auto[]>([])
  const [staff, setStaff] = useState<Staff[]>([])
  const [recent, setRecent] = useState<string[]>([])
  const [me, setMe] = useState<{ name: string | null; email: string | null }>({ name: null, email: null })
  const [blank, setBlank] = useState<Draft | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [testTo, setTestTo] = useState<string[]>([])
  const [preview, setPreview] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const j = await (await fetch('/api/team-performance/automations')).json()
      if (!j.success) throw new Error(j.error ?? 'Could not load')
      setList(j.data.automations); setStaff(j.data.staff); setRecent(j.data.recentRecipients); setMe(j.data.me); setBlank(j.data.blank)
      setTestTo(t => (t.length ? t : j.data.me.email ? [j.data.me.email] : []))
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not load' }) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const call = async (label: string, init: RequestInit, url = '/api/team-performance/automations') => {
    setBusy(label); setMsg(null)
    try {
      const j = await (await fetch(url, init)).json()
      if (!j.success) throw new Error(j.error ?? 'Failed')
      return j.data
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Failed' }); return null } finally { setBusy(null) }
  }
  const post = (label: string, body: unknown) => call(label, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  const save = async (d: Draft, quiet = false) => {
    const saved = await post('save', { action: 'save', automation: d })
    if (saved) {
      if (!quiet) setMsg({ ok: true, text: `Saved “${saved.name}”${saved.enabled ? ` — next send ${saved.nextRun ?? 'not scheduled'}` : ' (switched off — nothing will send until you turn it on)'}` })
      setDraft(dd => (dd && (dd.id === saved.id || !dd.id) ? saved : dd))
      await load()
    }
    return saved
  }
  const remove = async (a: Auto) => {
    if (!confirm(`Delete the automation “${a.name}”?`)) return
    const ok = await call('delete', { method: 'DELETE' }, `/api/team-performance/automations?id=${encodeURIComponent(a.id)}`)
    if (ok) { if (draft?.id === a.id) setDraft(null); await load() }
  }
  const sendNow = async (a: Auto) => {
    const who = a.audience === 'team' ? [...a.email.to, ...a.email.cc].length + ' recipients' : 'each picked person'
    if (!confirm(`Send “${a.name}” now to ${who}?`)) return
    const r = await post('send', { action: 'send', id: a.id })
    if (r) { setMsg({ ok: r.status !== 'error', text: `${r.status === 'ok' ? 'Sent' : r.status === 'skipped' ? 'Skipped' : 'Failed'} · ${r.window} · ${r.emails} recipient(s)${r.reason ? ` · ${r.reason}` : ''}` }); await load() }
  }
  const testSend = async () => {
    if (!draft) return
    const r = await post('test', { action: 'test', automation: draft, emails: testTo })
    if (r) setMsg({ ok: r.status !== 'error', text: r.status === 'ok' ? `Test sent to ${testTo.join(', ')} · ${r.window}${r.reason ? ` · ${r.reason}` : ''}` : `Test ${r.status}: ${r.reason ?? ''}` })
  }
  const showPreview = (d: Draft) => {
    const w = resolveAutoWindow(d.window, d.schedule.timezone)
    const p = new URLSearchParams({ from: w.fromDate, to: w.toDate })
    if (d.country !== 'ALL') p.set('country', d.country)
    if (!d.content.details) p.set('details', '0')
    if (d.audience === 'individual') {
      p.set('person', d.people[0] ?? 'top')
    }
    setPreview(`/api/team-performance/preview?${p}`)
  }
  const toggle = async (a: Auto) => { await save({ ...a, enabled: !a.enabled }) }

  const errors = useMemo(() => {
    if (!draft) return []
    const e: string[] = []
    if (draft.audience === 'team' && !draft.email.to.length) e.push('Add at least one “To” address.')
    if (draft.audience === 'individual' && !draft.sendToPerson && !draft.email.to.length) e.push('Turn on “email each person” or add a “To” address.')
    if (draft.schedule.frequency === 'daily' && !draft.schedule.days.length) e.push('Pick at least one day.')
    return e
  }, [draft])

  return (
    <>
      <Modal open onClose={onClose} wide
        title={<span className="inline-flex items-center gap-2"><Zap className="h-4 w-4 text-indigo-500" /> Automate team performance reports</span>}
        subtitle="Daily, weekly, monthly or yearly — a team brief or a personal report card per person, by email with CC.">
        {msg && (
          <div className={`mb-4 flex items-start gap-2 rounded-xl px-3 py-2 text-[12.5px] ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
            {msg.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
            <span className="flex-1">{msg.text}</span>
            <button type="button" onClick={() => setMsg(null)}><X className="h-3.5 w-3.5" /></button>
          </div>
        )}
        <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
          {/* ── List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Automations</p>
              {blank && <button type="button" onClick={() => setDraft({ ...blank })} className="inline-flex items-center gap-1 text-[12px] font-semibold text-indigo-600 hover:underline"><Plus className="h-3.5 w-3.5" /> New</button>}
            </div>
            {loading ? <p className="flex items-center gap-2 text-[12px] text-slate-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…</p>
              : list.length === 0 ? <p className="rounded-xl border border-dashed border-slate-200 p-3 text-[12px] text-slate-400">None yet — start from a template.</p>
                : list.map(a => (
                  <div key={a.id} className={`rounded-xl border p-3 transition ${draft?.id === a.id ? 'border-indigo-400 bg-indigo-50/50' : 'border-slate-200 hover:border-indigo-200'}`}>
                    <div className="flex items-start gap-2">
                      <button type="button" onClick={() => setDraft({ ...a })} className="min-w-0 flex-1 text-left">
                        <p className="truncate text-[13px] font-bold text-slate-800">{a.emoji} {a.name}</p>
                        <p className="text-[11px] text-slate-500">{a.audience === 'team' ? 'Team brief' : 'Personal cards'} · {scheduleText(a)}</p>
                        <p className="text-[10.5px] text-slate-400">{a.enabled ? `Next: ${a.nextRun ?? '—'}` : 'Off'}{a.lastStatus ? ` · last ${a.lastStatus}` : ''}</p>
                      </button>
                      <Switch on={a.enabled} onChange={() => void toggle(a)} />
                    </div>
                    <div className="mt-2 flex gap-1">
                      <MiniBtn onClick={() => void sendNow(a)} busy={busy === 'send'}><Send className="h-3 w-3" /> Send now</MiniBtn>
                      <MiniBtn onClick={() => setDraft({ ...a, id: undefined, name: `${a.name} (copy)`, enabled: false, history: [] })}><Copy className="h-3 w-3" /> Copy</MiniBtn>
                      <MiniBtn onClick={() => void remove(a)} danger><Trash2 className="h-3 w-3" /></MiniBtn>
                    </div>
                  </div>
                ))}
            {blank && (
              <div className="pt-2">
                <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">Quick start</p>
                <div className="space-y-1.5">
                  {TEMPLATES.map(t => (
                    <button key={t.title} type="button" onClick={() => setDraft(t.patch({ ...blank, email: { to: me.email ? [me.email] : [], cc: [], bcc: [] } }))}
                      className="flex w-full items-center gap-2.5 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-left hover:border-indigo-200 hover:bg-indigo-50/50">
                      <span className="text-lg">{t.icon}</span>
                      <span className="min-w-0"><span className="block text-[12.5px] font-semibold text-slate-700">{t.title}</span><span className="block truncate text-[10.5px] text-slate-400">{t.hint}</span></span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* ── Editor */}
          {!draft ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-200 p-10 text-center">
              <CalendarClock className="h-10 w-10 text-indigo-200" />
              <p className="text-[14px] font-semibold text-slate-600">Pick an automation or a quick-start template</p>
              <p className="max-w-sm text-[12px] text-slate-400">Example: every morning at 08:00, yesterday&apos;s detailed team report to the managers, CC the directors — and each person their own report card.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Name */}
              <div className="flex items-center gap-2">
                <select value={draft.emoji} onChange={e => setDraft({ ...draft, emoji: e.target.value })} className="rounded-lg border border-slate-200 px-1.5 py-1.5 text-lg">
                  {Array.from(new Set([draft.emoji, ...EMOJIS])).map(e => <option key={e}>{e}</option>)}
                </select>
                <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-[14px] font-semibold" placeholder="Automation name" />
                <span className="text-[12px] text-slate-500">{draft.enabled ? 'On' : 'Off'}</span>
                <Switch on={draft.enabled} onChange={() => setDraft({ ...draft, enabled: !draft.enabled })} />
              </div>

              {/* Audience */}
              <div className="grid grid-cols-2 gap-2">
                {([['team', Users, 'Team brief', 'One mail: star, podium, leaderboard, champions'], ['individual', User, 'Personal report cards', 'Each person gets their own score, rank & hours']] as const).map(([id, Icon, t, s]) => (
                  <button key={id} type="button" onClick={() => setDraft({ ...draft, audience: id })}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${draft.audience === id ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-100' : 'border-slate-200 hover:border-indigo-200'}`}>
                    <Icon className={`mt-0.5 h-4 w-4 ${draft.audience === id ? 'text-indigo-600' : 'text-slate-400'}`} />
                    <span><span className="block text-[13px] font-bold text-slate-800">{t}</span><span className="block text-[11px] text-slate-500">{s}</span></span>
                  </button>
                ))}
              </div>

              {/* Schedule */}
              <Section title="When">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded-lg bg-slate-100 p-0.5">
                    {(['daily', 'weekly', 'monthly', 'yearly'] as const).map(f => (
                      <button key={f} type="button"
                        onClick={() => setDraft({ ...draft, schedule: { ...draft.schedule, frequency: f }, window: f === 'daily' ? (draft.window === 'today' ? 'today' : 'yesterday') : f === 'weekly' ? 'last_week' : f === 'monthly' ? 'last_month' : 'last_year' })}
                        className={`rounded-md px-3 py-1 text-[12px] font-semibold capitalize ${draft.schedule.frequency === f ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500'}`}>{f}</button>
                    ))}
                  </div>
                  <input type="time" value={hhmm(draft.schedule.hour, draft.schedule.minute)}
                    onChange={e => { const [h, m] = e.target.value.split(':').map(Number); if (Number.isFinite(h)) setDraft({ ...draft, schedule: { ...draft.schedule, hour: h, minute: m || 0 } }) }}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-[13px]" />
                  <select value={draft.schedule.timezone} onChange={e => setDraft({ ...draft, schedule: { ...draft.schedule, timezone: e.target.value } })} className="rounded-lg border border-slate-200 px-2 py-1 text-[12.5px]">
                    {Array.from(new Set([draft.schedule.timezone, ...TIMEZONES])).map(t => <option key={t}>{t}</option>)}
                  </select>
                </div>
                <div className="mt-2">
                  {draft.schedule.frequency === 'daily' && (
                    <div className="flex flex-wrap gap-1">
                      {DOW.map((d, i) => {
                        const on = draft.schedule.days.includes(i)
                        return <button key={d} type="button" onClick={() => setDraft({ ...draft, schedule: { ...draft.schedule, days: on ? draft.schedule.days.filter(x => x !== i) : [...draft.schedule.days, i].sort() } })}
                          className={`h-8 w-11 rounded-lg text-[12px] font-semibold ${on ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}>{d}</button>
                      })}
                    </div>
                  )}
                  {draft.schedule.frequency === 'weekly' && (
                    <select value={draft.schedule.weekday} onChange={e => setDraft({ ...draft, schedule: { ...draft.schedule, weekday: Number(e.target.value) } })} className="rounded-lg border border-slate-200 px-2 py-1 text-[12.5px]">
                      {DOW.map((d, i) => <option key={d} value={i}>Every {d}</option>)}
                    </select>
                  )}
                  {(draft.schedule.frequency === 'monthly' || draft.schedule.frequency === 'yearly') && (
                    <div className="flex items-center gap-2 text-[12.5px] text-slate-600">
                      on day
                      <input type="number" min={1} max={31} value={draft.schedule.monthDay} onChange={e => setDraft({ ...draft, schedule: { ...draft.schedule, monthDay: Number(e.target.value) || 1 } })} className="w-16 rounded-lg border border-slate-200 px-2 py-1" />
                      {draft.schedule.frequency === 'yearly' && (
                        <select value={draft.schedule.month} onChange={e => setDraft({ ...draft, schedule: { ...draft.schedule, month: Number(e.target.value) } })} className="rounded-lg border border-slate-200 px-2 py-1">
                          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                        </select>
                      )}
                      <span className="text-[11px] text-slate-400">(31 = last day of short months)</span>
                    </div>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-slate-600">
                  Report on
                  <select value={draft.window} onChange={e => setDraft({ ...draft, window: e.target.value as Draft['window'] })} className="rounded-lg border border-slate-200 px-2 py-1">
                    {AUTO_WINDOWS.map(w => <option key={w.id} value={w.id}>{w.label}</option>)}
                  </select>
                  for
                  <select value={draft.country} onChange={e => setDraft({ ...draft, country: e.target.value })} className="rounded-lg border border-slate-200 px-2 py-1">
                    {COUNTRIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                <p className="mt-2 text-[11.5px] text-indigo-600">📅 {scheduleText(draft as Auto)} — e.g. a send today covers <b>{resolveAutoWindow(draft.window, draft.schedule.timezone).label}</b></p>
              </Section>

              {/* People */}
              <Section title={draft.audience === 'team' ? 'Who is in the report' : 'Who gets a report card'}>
                <PeoplePicker staff={staff} value={draft.people} onChange={people => setDraft({ ...draft, people })}
                  emptyText={draft.audience === 'team' ? 'Everyone with activity (leave empty)' : 'Everyone with activity that day (leave empty)'} />
                {draft.audience === 'individual' && (
                  <label className="mt-2 flex items-center gap-2 text-[12.5px] text-slate-600">
                    <input type="checkbox" checked={draft.sendToPerson} onChange={e => setDraft({ ...draft, sendToPerson: e.target.checked })} className="h-4 w-4 accent-indigo-600" />
                    Email each person their own card (to their OPS login email)
                  </label>
                )}
              </Section>

              {/* Recipients */}
              <Section title="Recipients">
                {draft.audience === 'individual' && <p className="mb-2 text-[11.5px] text-slate-500">To / CC / BCC below are added to <b>every</b> person&apos;s card — e.g. their manager on CC.</p>}
                <RecipientInput label="To" value={draft.email.to} onChange={to => setDraft({ ...draft, email: { ...draft.email, to } })} staff={staff} recent={recent} me={me.email} pickedPeople={draft.people} />
                <RecipientInput label="CC" value={draft.email.cc} onChange={cc => setDraft({ ...draft, email: { ...draft.email, cc } })} staff={staff} recent={recent} me={me.email} pickedPeople={draft.people} />
                <RecipientInput label="BCC" value={draft.email.bcc} onChange={bcc => setDraft({ ...draft, email: { ...draft.email, bcc } })} staff={staff} recent={recent} me={me.email} pickedPeople={draft.people} />
              </Section>

              {/* Content */}
              <Section title="What goes in">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Check on={draft.content.details} set={v => setDraft({ ...draft, content: { ...draft.content, details: v } })} label="A detailed card for every person" disabled={draft.audience === 'individual'} />
                  <Check on={draft.content.attachExcel} set={v => setDraft({ ...draft, content: { ...draft.content, attachExcel: v } })} label="Attach the Excel workbook" />
                  <Check on={draft.content.skipIfEmpty} set={v => setDraft({ ...draft, content: { ...draft.content, skipIfEmpty: v } })} label="Don't send when nobody worked (holidays)" />
                  <label className="flex items-center gap-2 text-[12.5px] text-slate-600">Show top
                    <input type="number" min={3} max={200} value={draft.content.top} onChange={e => setDraft({ ...draft, content: { ...draft.content, top: Number(e.target.value) || 40 } })} className="w-16 rounded-lg border border-slate-200 px-2 py-1" /> people
                  </label>
                </div>
                <input value={draft.content.title} onChange={e => setDraft({ ...draft, content: { ...draft.content, title: e.target.value } })} placeholder="Optional heading, e.g. “Ops Sri Lanka — daily scorecard”" className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px]" />
              </Section>

              {errors.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800">{errors.join(' ')}</p>}

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                <button type="button" disabled={!!busy || errors.length > 0} onClick={() => void save(draft)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                  {busy === 'save' && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {draft.id ? 'Save changes' : 'Create automation'}
                </button>
                <button type="button" onClick={() => showPreview(draft)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-[12.5px] font-medium text-slate-600 hover:bg-slate-50"><Eye className="h-3.5 w-3.5" /> Preview</button>
                <div className="ml-auto flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-50 p-1.5">
                  <Mail className="ml-1 h-3.5 w-3.5 text-slate-400" />
                  <ChipField value={testTo} onChange={setTestTo} placeholder="test address" compact />
                  <button type="button" disabled={!!busy || !testTo.length} onClick={() => void testSend()}
                    className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[12px] font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50 disabled:opacity-50">
                    {busy === 'test' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />} Test send
                  </button>
                </div>
              </div>

              {draft.history && draft.history.length > 0 && (
                <Section title="Recent runs">
                  <ul className="space-y-1">
                    {draft.history.slice(0, 10).map(h => (
                      <li key={h.at} className="flex items-center gap-2 text-[11.5px]">
                        <span className={`h-2 w-2 rounded-full ${h.status === 'ok' ? 'bg-emerald-500' : h.status === 'skipped' ? 'bg-amber-400' : 'bg-rose-500'}`} />
                        <span className="text-slate-500">{new Date(h.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                        <span className="text-slate-700">{h.window}</span>
                        <span className="text-slate-400">{h.trigger}{h.by ? ` by ${h.by}` : ''} · {h.emails} recipient(s){h.people ? ` · ${h.people} people` : ''}</span>
                        {h.note && <span className="truncate text-slate-400" title={h.note}>· {h.note}</span>}
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
            </div>
          )}
        </div>
      </Modal>

      <Modal open={!!preview} onClose={() => setPreview(null)} wide title="Email preview" subtitle="Built from live data for the window this automation would cover if it sent today.">
        {preview && <iframe src={preview} title="Automation preview" className="h-[70vh] w-full rounded-xl border border-slate-200 bg-slate-50" />}
      </Modal>
    </>
  )
}

// ─── Small parts ───────────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 p-3.5">
      <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">{title}</p>
      {children}
    </div>
  )
}

function Switch({ on, onChange }: { on: boolean; onChange: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={onChange}
      className={`relative h-5 w-9 shrink-0 rounded-full transition ${on ? 'bg-emerald-500' : 'bg-slate-300'}`}>
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  )
}

function MiniBtn({ children, onClick, danger, busy }: { children: React.ReactNode; onClick: () => void; danger?: boolean; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy}
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${danger ? 'text-rose-500 hover:bg-rose-50' : 'text-slate-500 hover:bg-slate-100'} disabled:opacity-50`}>{children}</button>
  )
}

function Check({ on, set, label, disabled }: { on: boolean; set: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={`flex items-center gap-2 text-[12.5px] ${disabled ? 'text-slate-300' : 'text-slate-600'}`}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={e => set(e.target.checked)} className="h-4 w-4 accent-indigo-600" /> {label}
    </label>
  )
}

/** Chips of email addresses; Enter, comma, space or paste adds. */
function ChipField({ value, onChange, placeholder, compact }: {
  value: string[]; onChange: (v: string[]) => void; placeholder?: string; compact?: boolean
}) {
  const [text, setText] = useState('')
  const add = (raw: string) => {
    const parts = raw.split(/[\s,;]+/).map(s => s.trim().replace(/^<|>$/g, '').toLowerCase()).filter(Boolean)
    if (!parts.length) return
    onChange(Array.from(new Set([...value, ...parts])))
    setText('')
  }
  return (
    <div className={`flex flex-1 flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 ${compact ? 'min-w-[180px] py-0.5' : 'min-h-[34px] py-1'}`}>
      {value.map(e => (
        <span key={e} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] ${EMAIL_RE.test(e) ? 'bg-indigo-50 text-indigo-700' : 'bg-rose-50 text-rose-700 line-through'}`}>
          {e}<button type="button" onClick={() => onChange(value.filter(x => x !== e))}><X className="h-3 w-3" /></button>
        </span>
      ))}
      <input value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (['Enter', ',', ';', ' ', 'Tab'].includes(e.key) && text.trim()) { e.preventDefault(); add(text) }
          if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
        }}
        onBlur={() => text.trim() && add(text)}
        onPaste={e => { const t = e.clipboardData.getData('text'); if (/[\s,;]/.test(t)) { e.preventDefault(); add(t) } }}
        placeholder={value.length ? '' : placeholder} className="min-w-[90px] flex-1 bg-transparent px-1 py-0.5 text-[12.5px] focus:outline-none" />
    </div>
  )
}

function RecipientInput({ label, value, onChange, staff, recent, me, pickedPeople }: {
  label: string; value: string[]; onChange: (v: string[]) => void; staff: Staff[]; recent: string[]; me: string | null; pickedPeople: string[]
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', off)
    return () => document.removeEventListener('mousedown', off)
  }, [])
  const add = (emails: string[]) => onChange(Array.from(new Set([...value, ...emails.map(e => e.toLowerCase()).filter(Boolean)])))
  const admins = staff.filter(s => s.role === 'SUPER_ADMIN' || s.role === 'ULTRA_SUPER_ADMIN').map(s => s.email)
  const picked = staff.filter(s => pickedPeople.includes(s.id)).map(s => s.email)
  const sugg = useMemo(() => {
    const needle = q.toLowerCase()
    const fromStaff = staff.filter(s => !value.includes(s.email.toLowerCase()) && (!needle || s.name.toLowerCase().includes(needle) || s.email.toLowerCase().includes(needle)))
      .map(s => ({ email: s.email, label: s.name, sub: `${s.role.replace(/_/g, ' ').toLowerCase()}${s.country !== 'ALL' ? ` · ${s.country.toLowerCase()}` : ''}` }))
    const fromRecent = recent.filter(e => !value.includes(e) && !staff.some(s => s.email.toLowerCase() === e) && (!needle || e.includes(needle)))
      .map(e => ({ email: e, label: e, sub: 'used before' }))
    return [...fromRecent, ...fromStaff].slice(0, 8)
  }, [q, staff, recent, value])

  return (
    <div ref={box} className="relative mb-2 flex items-start gap-2">
      <span className="mt-2 w-9 shrink-0 text-[11px] font-bold uppercase text-slate-400">{label}</span>
      <div className="flex-1">
        <ChipFieldWithSearch value={value} onChange={onChange} onFocus={() => setOpen(true)} onType={setQ} />
        <div className="mt-1 flex flex-wrap gap-1">
          {me && !value.includes(me.toLowerCase()) && <Quick onClick={() => add([me])}>+ Me</Quick>}
          {admins.length > 0 && <Quick onClick={() => add(admins)}>+ All admins ({admins.length})</Quick>}
          {picked.length > 0 && <Quick onClick={() => add(picked)}>+ Picked people ({picked.length})</Quick>}
          {recent.slice(0, 3).filter(e => !value.includes(e)).map(e => <Quick key={e} onClick={() => add([e])}>+ {e}</Quick>)}
        </div>
        {open && sugg.length > 0 && (
          <div className="absolute left-11 right-0 top-[38px] z-10 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
            {sugg.map(s => (
              <button key={s.email} type="button" onMouseDown={e => { e.preventDefault(); add([s.email]); setQ('') }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-indigo-50">
                <span className="min-w-0 flex-1"><span className="block truncate text-[12.5px] font-medium text-slate-700">{s.label}</span><span className="block truncate text-[10.5px] text-slate-400">{s.email} · {s.sub}</span></span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** ChipField that also reports what is being typed (for suggestions). */
function ChipFieldWithSearch({ value, onChange, onFocus, onType }: { value: string[]; onChange: (v: string[]) => void; onFocus: () => void; onType: (q: string) => void }) {
  const [text, setText] = useState('')
  const add = (raw: string) => {
    const parts = raw.split(/[\s,;]+/).map(s => s.trim().replace(/^<|>$/g, '').toLowerCase()).filter(Boolean)
    if (parts.length) onChange(Array.from(new Set([...value, ...parts])))
    setText(''); onType('')
  }
  return (
    <div className="flex min-h-[34px] flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1 focus-within:border-indigo-300 focus-within:ring-2 focus-within:ring-indigo-100">
      {value.map(e => (
        <span key={e} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] ${EMAIL_RE.test(e) ? 'bg-indigo-50 text-indigo-700' : 'bg-rose-50 text-rose-700 line-through'}`} title={EMAIL_RE.test(e) ? e : 'Not a valid email — it will be dropped'}>
          {e}<button type="button" onClick={() => onChange(value.filter(x => x !== e))}><X className="h-3 w-3" /></button>
        </span>
      ))}
      <input value={text} onFocus={onFocus} onChange={e => { setText(e.target.value); onType(e.target.value) }}
        onKeyDown={e => {
          if (['Enter', ',', ';', 'Tab'].includes(e.key) && text.trim() && text.includes('@')) { e.preventDefault(); add(text) }
          if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
        }}
        onBlur={() => text.includes('@') && add(text)}
        onPaste={e => { const t = e.clipboardData.getData('text'); if (/[\s,;]/.test(t) && t.includes('@')) { e.preventDefault(); add(t) } }}
        placeholder={value.length ? '' : 'Type a name or paste emails…'} className="min-w-[140px] flex-1 bg-transparent px-1 py-0.5 text-[12.5px] focus:outline-none" />
    </div>
  )
}

function Quick({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-[10.5px] text-slate-500 hover:border-indigo-300 hover:text-indigo-600">{children}</button>
}

function PeoplePicker({ staff, value, onChange, emptyText }: { staff: Staff[]; value: string[]; onChange: (v: string[]) => void; emptyText: string }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const byId = new Map(staff.map(s => [s.id, s]))
  const list = staff.filter(s => !value.includes(s.id) && (!q || s.name.toLowerCase().includes(q.toLowerCase()))).slice(0, 10)
  return (
    <div className="relative">
      <div className="flex min-h-[34px] flex-wrap items-center gap-1 rounded-lg border border-slate-200 px-1.5 py-1">
        {value.map(id => (
          <span key={id} className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-[11.5px] text-violet-700">
            {byId.get(id)?.name ?? 'Former user'}<button type="button" onClick={() => onChange(value.filter(x => x !== id))}><X className="h-3 w-3" /></button>
          </span>
        ))}
        <input value={q} onChange={e => setQ(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={value.length ? 'Add someone…' : emptyText} className="min-w-[160px] flex-1 bg-transparent px-1 py-0.5 text-[12.5px] focus:outline-none" />
        {value.length > 0 && <button type="button" onClick={() => onChange([])} className="px-1 text-[11px] text-slate-400 hover:text-slate-600">clear</button>}
      </div>
      {open && list.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-10 mt-1 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
          {list.map(s => (
            <button key={s.id} type="button" onMouseDown={e => { e.preventDefault(); onChange([...value, s.id]); setQ('') }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[12.5px] hover:bg-violet-50">
              <span className="font-medium text-slate-700">{s.name}</span>
              <span className="text-[10.5px] text-slate-400">{s.role.replace(/_/g, ' ').toLowerCase()}{s.country !== 'ALL' ? ` · ${s.country.toLowerCase()}` : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
