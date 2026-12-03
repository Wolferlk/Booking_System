'use client'

/** Complaints settings — teams & routing, instant alerts, the morning digest, WhatsApp AI. */
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  BellRing, Bot, Eye, Loader2, Mail, Plus, Save, Send, Sun, Trash2, Users, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  COMPLAINT_CATEGORIES, COMPLAINT_SOURCES, SOURCE_META,
  type ComplaintSettings, type ComplaintTeam,
} from '@/lib/complaints/types'

const COUNTRIES = [
  { id: 'VIETNAM', label: 'Vietnam' },
  { id: 'SRILANKA', label: 'Sri Lanka' },
  { id: 'SINGAPORE', label: 'Singapore' },
  { id: 'MALAYSIA', label: 'Malaysia' },
]
const COLORS = ['#6366f1', '#e11d48', '#059669', '#d97706', '#0891b2', '#7c3aed', '#db2777', '#475569']

type Tab = 'teams' | 'alerts' | 'digest' | 'detect'
const listText = (xs: string[]) => xs.join(', ')
const parseList = (s: string) => s.split(/[,;\n]+/).map(x => x.trim()).filter(Boolean)

export default function ComplaintsSettings({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [tab, setTab] = useState<Tab>('teams')
  const [s, setS] = useState<ComplaintSettings | null>(null)
  const [canManage, setCanManage] = useState(false)
  const [sender, setSender] = useState('')
  const [waTemplate, setWaTemplate] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [testTo, setTestTo] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  // Raw text for list inputs so typing commas isn't fought by re-formatting.
  const [raw, setRaw] = useState<Record<string, string>>({})

  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/complaints/settings', { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) { toast.error(json.error); return }
      setS(json.data.settings)
      setCanManage(json.data.canManage)
      setSender(json.data.sender)
      setWaTemplate(json.data.waTemplate)
    })()
  }, [])

  const rawVal = (key: string, list: string[]) => raw[key] ?? listText(list)
  const setRawList = (key: string, v: string, apply: (xs: string[]) => void) => {
    setRaw(r => ({ ...r, [key]: v }))
    apply(parseList(v))
  }

  const patchTeam = (i: number, p: Partial<ComplaintTeam>) =>
    setS(cur => cur && { ...cur, teams: cur.teams.map((t, j) => (j === i ? { ...t, ...p } : t)) })

  const toggle = <T extends string>(list: T[], v: T): T[] => (list.includes(v) ? list.filter(x => x !== v) : [...list, v])

  const save = async () => {
    if (!s) return
    setSaving(true)
    try {
      const res = await fetch('/api/complaints/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teams: s.teams, fallbackTeamId: s.fallbackTeamId, autoAlert: s.autoAlert, digest: s.digest, waDetect: s.waDetect }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      setS(json.data.settings)
      setRaw({})
      toast.success('Complaint settings saved')
      onSaved()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  const digestSend = async (mode: 'test' | 'send') => {
    setSending(mode)
    try {
      const res = await fetch('/api/complaints/digest', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'test' ? { mode, to: parseList(testTo) } : { mode }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      const r = json.data as { status: string; recipients: number; reason?: string }
      if (r.status === 'ok') toast.success(`Digest sent to ${r.recipients} recipient${r.recipients === 1 ? '' : 's'}`)
      else toast.info(`Not sent: ${r.reason ?? r.status}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Send failed')
    } finally {
      setSending(null)
    }
  }

  const tabs: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'teams', label: 'Teams & routing', icon: Users },
    { id: 'alerts', label: 'Instant alerts', icon: BellRing },
    { id: 'digest', label: 'Morning digest', icon: Sun },
    { id: 'detect', label: 'WhatsApp AI', icon: Bot },
  ]

  const ro = !canManage

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div data-theme-keep className="flex items-center gap-3 bg-gradient-to-r from-slate-900 via-indigo-900 to-rose-800 px-6 py-4 text-white">
          <div>
            <div className="text-xs uppercase tracking-[.18em] text-white/60">Complaints</div>
            <div className="text-lg font-extrabold">Who hears about it, and when</div>
          </div>
          <button type="button" onClick={onClose} className="ml-auto rounded-lg bg-white/10 p-1.5 hover:bg-white/20"><X className="h-4 w-4" /></button>
        </div>
        <div className="flex gap-1 border-b border-slate-200 px-4 pt-2">
          {tabs.map(t => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)}
              className={cn('flex items-center gap-1.5 rounded-t-xl px-3 py-2 text-sm font-semibold transition',
                tab === t.id ? 'border-b-2 border-indigo-600 text-indigo-700' : 'text-slate-500 hover:text-slate-800')}>
              <t.icon className="h-4 w-4" />{t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {!s ? <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div> : (
            <fieldset disabled={ro} className="space-y-4">
              {ro && <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">View only — TE and admins can change these settings.</div>}

              {tab === 'teams' && (
                <>
                  <p className="text-sm text-slate-600">
                    Each complaint goes to the <b>first team whose rules match</b> (category, country, channel — empty means any).
                    No match → the fallback team.
                  </p>
                  {s.teams.map((t, i) => (
                    <div key={i} className="rounded-2xl border border-slate-200 p-4" style={{ borderLeft: `5px solid ${t.color}` }}>
                      <div className="flex flex-wrap items-center gap-2">
                        <input value={t.name} onChange={e => patchTeam(i, { name: e.target.value })} placeholder="Team name e.g. Vietnam Ops"
                          className="min-w-[180px] flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-semibold" />
                        <div className="flex gap-1">
                          {COLORS.map(c => (
                            <button key={c} type="button" onClick={() => patchTeam(i, { color: c })}
                              className={cn('h-5 w-5 rounded-full', t.color === c && 'ring-2 ring-offset-1 ring-slate-400')} style={{ background: c }} />
                          ))}
                        </div>
                        <label className="flex items-center gap-1 text-xs text-slate-600">
                          <input type="radio" checked={s.fallbackTeamId === t.id} onChange={() => setS({ ...s, fallbackTeamId: t.id })} /> Fallback
                        </label>
                        <button type="button" onClick={() => setS({ ...s, teams: s.teams.filter((_, j) => j !== i) })}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                      </div>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <label className="text-xs font-semibold text-slate-600">Emails
                          <textarea rows={2} value={rawVal(`t${i}e`, t.emails)} onChange={e => setRawList(`t${i}e`, e.target.value, xs => patchTeam(i, { emails: xs }))}
                            placeholder="ops.vn@…, lead@…" className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-normal" />
                        </label>
                        <label className="text-xs font-semibold text-slate-600">WhatsApp numbers
                          <textarea rows={2} value={rawVal(`t${i}w`, t.whatsapp)} onChange={e => setRawList(`t${i}w`, e.target.value, xs => patchTeam(i, { whatsapp: xs }))}
                            placeholder="94771234567, 84901234567" className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-normal" />
                        </label>
                      </div>
                      <ChipRow label="Categories" options={COMPLAINT_CATEGORIES.map(c => ({ id: c.id, label: c.label }))}
                        value={t.categories} onToggle={v => patchTeam(i, { categories: toggle(t.categories, v) })} />
                      <ChipRow label="Countries" options={COUNTRIES} value={t.countries} onToggle={v => patchTeam(i, { countries: toggle(t.countries, v) })} />
                      <ChipRow label="Channels" options={COMPLAINT_SOURCES.map(x => ({ id: x, label: SOURCE_META[x].label }))}
                        value={t.sources} onToggle={v => patchTeam(i, { sources: toggle(t.sources, v as never) })} />
                    </div>
                  ))}
                  <button type="button" onClick={() => setS({
                    ...s, teams: [...s.teams, { id: '', name: '', color: COLORS[s.teams.length % COLORS.length], emails: [], whatsapp: [], categories: [], countries: [], sources: [] }],
                  })} className="flex items-center gap-1.5 rounded-xl border border-dashed border-slate-300 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                    <Plus className="h-4 w-4" /> Add team
                  </button>
                </>
              )}

              {tab === 'alerts' && (
                <>
                  <Toggle on={s.autoAlert.enabled} onChange={v => setS({ ...s, autoAlert: { ...s.autoAlert, enabled: v } })}
                    title="Alert the team the moment a complaint comes in"
                    sub="Within ~2 minutes of the call / form / message, the owning team gets an email and a WhatsApp with a link straight to the complaint." />
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="text-xs font-semibold text-slate-600">Minimum severity
                      <select value={s.autoAlert.minSeverity} onChange={e => setS({ ...s, autoAlert: { ...s.autoAlert, minSeverity: e.target.value as never } })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-normal">
                        <option value="low">Everything (low and up)</option><option value="medium">Medium and high</option><option value="high">High only</option>
                      </select>
                    </label>
                    <Check on={s.autoAlert.email} onChange={v => setS({ ...s, autoAlert: { ...s.autoAlert, email: v } })} label="Email" icon={Mail} />
                    <Check on={s.autoAlert.whatsapp} onChange={v => setS({ ...s, autoAlert: { ...s.autoAlert, whatsapp: v } })} label="WhatsApp" icon={BellRing} />
                  </div>
                  <label className="block text-xs font-semibold text-slate-600">Always CC (every alert)
                    <input value={rawVal('cc', s.autoAlert.ccEmails)} onChange={e => setRawList('cc', e.target.value, xs => setS(cur => cur && { ...cur, autoAlert: { ...cur.autoAlert, ccEmails: xs } }))}
                      placeholder="te.manager@…" className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-normal" />
                  </label>
                  <div className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
                    Sent from <b>{sender}</b>. Old complaints (older than 3 h when first seen) never trigger an alert, so switching this on doesn&apos;t replay yesterday.
                    <br />WhatsApp: Meta delivers free text only to numbers that messaged our business number in the last 24 h.
                    {waTemplate ? <> Approved template <b>{waTemplate}</b> is used first.</> : <> To reach any number, set <code>COMPLAINT_ALERT_WA_TEMPLATE</code> to an approved template (body: {'{{1}}'} title, {'{{2}}'} booking/guest, {'{{3}}'} link).</>}
                  </div>
                </>
              )}

              {tab === 'digest' && (
                <>
                  <Toggle on={s.digest.enabled} onChange={v => setS({ ...s, digest: { ...s.digest, enabled: v } })}
                    title="Morning brief of yesterday's complaints"
                    sub="One mail every morning: totals, resolution rate, every complaint with who resolved it and how, and anything still open from earlier days." />
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="text-xs font-semibold text-slate-600">Send at
                      <input type="time" value={`${String(s.digest.hour).padStart(2, '0')}:${String(s.digest.minute).padStart(2, '0')}`}
                        onChange={e => { const [h, m] = e.target.value.split(':').map(Number); setS({ ...s, digest: { ...s.digest, hour: h || 0, minute: m || 0 } }) }}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-normal" />
                    </label>
                    <label className="text-xs font-semibold text-slate-600">Timezone
                      <input value={s.digest.timezone} onChange={e => setS({ ...s, digest: { ...s.digest, timezone: e.target.value } })}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-normal" />
                    </label>
                    <Check on={s.digest.includeTeams} onChange={v => setS({ ...s, digest: { ...s.digest, includeTeams: v } })} label="Send to every team's emails" icon={Users} />
                  </div>
                  <label className="block text-xs font-semibold text-slate-600">To (also)
                    <input value={rawVal('dto', s.digest.to)} onChange={e => setRawList('dto', e.target.value, xs => setS(cur => cur && { ...cur, digest: { ...cur.digest, to: xs } }))}
                      placeholder="ops@…" className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-normal" />
                  </label>
                  <label className="block text-xs font-semibold text-slate-600">Boss / management (CC)
                    <input value={rawVal('boss', s.digest.bossEmails)} onChange={e => setRawList('boss', e.target.value, xs => setS(cur => cur && { ...cur, digest: { ...cur.digest, bossEmails: xs } }))}
                      placeholder="director@…" className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-normal" />
                  </label>
                  <label className="block text-xs font-semibold text-slate-600">WhatsApp summary to
                    <input value={rawVal('dwa', s.digest.whatsapp)} onChange={e => setRawList('dwa', e.target.value, xs => setS(cur => cur && { ...cur, digest: { ...cur.digest, whatsapp: xs } }))}
                      placeholder="94771234567" className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-normal" />
                  </label>
                  {s.digest.lastRunAt && (
                    <div className="text-xs text-slate-500">Last run: {new Date(s.digest.lastRunAt).toLocaleString('en-GB')} · {s.digest.lastStatus ?? '—'}{s.digest.lastError ? ` · ${s.digest.lastError}` : ''}</div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 p-3">
                    <a href="/api/complaints/digest" target="_blank" rel="noopener noreferrer"
                      className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                      <Eye className="h-3.5 w-3.5" /> Preview yesterday&apos;s mail
                    </a>
                    <input value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="you@aahaas.com"
                      className="min-w-[180px] flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
                    <button type="button" onClick={() => digestSend('test')} disabled={!!sending || !testTo.trim()}
                      className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                      {sending === 'test' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Test send
                    </button>
                    <button type="button" onClick={() => { if (confirm('Send yesterday\'s digest to every configured recipient now?')) void digestSend('send') }} disabled={!!sending}
                      className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 disabled:opacity-50">
                      {sending === 'send' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />} Send to all now
                    </button>
                  </div>
                </>
              )}

              {tab === 'detect' && (
                <>
                  <Toggle on={s.waDetect.enabled} onChange={v => setS({ ...s, waDetect: { enabled: v } })}
                    title="Spot complaints in WhatsApp chats with AI"
                    sub="Every 2 minutes, new inbound guest messages are read by gpt-4o-mini. Only real complaints become cards — thanks, greetings, flight details and driver logistics are ignored. A guest repeating the same complaint within 12 h is added to the open case (×2, ×3…)." />
                  <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                    AI calls and feedback forms need no AI: call-bot alerts come in as they are; a form becomes a complaint when any area is rated <b>POOR</b>, or the overall experience is <b>AVERAGE</b> / <b>POOR</b>. Test-register bookings are skipped.
                  </div>
                </>
              )}
            </fieldset>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          {s?.updatedAt && <span className="text-xs text-slate-400">Last saved {new Date(s.updatedAt).toLocaleString('en-GB')}{s.updatedBy ? ` by ${s.updatedBy}` : ''}</span>}
          <button type="button" onClick={onClose} className="ml-auto rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Close</button>
          {canManage && (
            <button type="button" onClick={save} disabled={saving || !s}
              className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-indigo-700 disabled:opacity-50">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function ChipRow({ label, options, value, onToggle }: {
  label: string; options: { id: string; label: string }[]; value: string[]; onToggle: (v: string) => void
}) {
  return (
    <div className="mt-3">
      <div className="mb-1 text-xs font-semibold text-slate-600">{label} <span className="font-normal text-slate-400">{value.length ? '' : '· any'}</span></div>
      <div className="flex flex-wrap gap-1.5">
        {options.map(o => (
          <button key={o.id} type="button" onClick={() => onToggle(o.id)}
            className={cn('rounded-full border px-2.5 py-0.5 text-xs font-semibold transition',
              value.includes(o.id) ? 'border-indigo-500 bg-indigo-500 text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-50')}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function Toggle({ on, onChange, title, sub }: { on: boolean; onChange: (v: boolean) => void; title: string; sub: string }) {
  return (
    <button type="button" onClick={() => onChange(!on)}
      className={cn('flex w-full items-start gap-3 rounded-2xl border p-4 text-left transition', on ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200 hover:bg-slate-50')}>
      <span className={cn('mt-0.5 flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition', on ? 'bg-emerald-500' : 'bg-slate-300')}>
        <span className={cn('h-5 w-5 rounded-full bg-white shadow transition', on && 'translate-x-5')} />
      </span>
      <span><span className="block text-sm font-bold text-slate-800">{title}</span><span className="mt-0.5 block text-xs text-slate-500">{sub}</span></span>
    </button>
  )
}

function Check({ on, onChange, label, icon: Icon }: { on: boolean; onChange: (v: boolean) => void; label: string; icon: React.ComponentType<{ className?: string }> }) {
  return (
    <button type="button" onClick={() => onChange(!on)}
      className={cn('mt-5 flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-semibold', on ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-500')}>
      <Icon className="h-4 w-4" /> {label} {on ? 'on' : 'off'}
    </button>
  )
}
