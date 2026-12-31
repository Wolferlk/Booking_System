'use client'

/**
 * Settings → Alert Auto Mail.
 *
 * Every alert that goes out by email is an "issue type": the built-in D-7
 * Amendment (automatic, lib/d7-amendments.ts) plus any custom types the admin
 * adds here — staff raise those from a booking with the "Raise issue" button.
 * Per type: on/off, To, CC, copy the file handler, countries, (D-7) how close,
 * subject prefix, look. lib/alert-mail, /api/admin/alert-mail.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import {
  BellRing, CheckCircle2, ChevronDown, CircleSlash, Copy, Eye, History, Loader2, MailWarning, Plus,
  Save, Sparkles, TestTube2, Trash2, UserCheck, Zap, Hand, AlertTriangle, XCircle,
} from 'lucide-react'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import EmailChips from '@/components/alert-mail/email-chips'
import {
  ALERT_COLORS, ALERT_COUNTRIES, ALERT_EMOJIS, ALERT_TIERS, ISSUE_TEMPLATES, SEVERITIES,
  colorMeta, newCustomType, severityMeta,
  type AlertMailLogEntry, type AlertMailSettings, type AlertMailType,
} from '@/lib/alert-mail/types'

const newId = () => `issue_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`

type Health = 'live' | 'file-handler' | 'no-recipients' | 'off'
/** These two still go to the booking's file handler when no To address is set. */
const fallsBackToFileHandler = (t: AlertMailType) => (t.trigger === 'reconfirm_human' || t.trigger === 'agenda_amended') && t.ccFileHandler
const healthOf = (t: AlertMailType): Health => !t.enabled ? 'off' : t.to.length ? 'live' : fallsBackToFileHandler(t) ? 'file-handler' : 'no-recipients'
const HEALTH: Record<Health, { label: string; dot: string; text: string }> = {
  live:            { label: 'Live',            dot: 'bg-emerald-500', text: 'text-emerald-700' },
  // Not "Live": nobody on the team is set up, and a booking without a file handler email mails no one.
  'file-handler':  { label: 'File handler only', dot: 'bg-amber-400', text: 'text-amber-700' },
  'no-recipients': { label: 'Needs a To address', dot: 'bg-amber-400', text: 'text-amber-700' },
  off:             { label: 'Off',             dot: 'bg-slate-300',  text: 'text-slate-500' },
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-slate-800">{label}</p>
        {hint && <p className="text-xs text-slate-400 mt-0.5">{hint}</p>}
      </div>
      <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${on ? 'bg-emerald-500' : 'bg-slate-300'}`}>
        <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
      </button>
    </div>
  )
}

const timeAgo = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export default function AlertMailSettings() {
  const [saved, setSaved] = useState<AlertMailSettings | null>(null)
  const [cfg, setCfg] = useState<AlertMailSettings | null>(null)
  const [log, setLog] = useState<AlertMailLogEntry[]>([])
  const [selected, setSelected] = useState<string>('d7_amendment')
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)
  const [testTo, setTestTo] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [logFilter, setLogFilter] = useState<string>('all')

  const load = useCallback(async () => {
    try {
      const j = await fetch('/api/admin/alert-mail').then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setSaved(j.data.settings); setCfg(j.data.settings); setLog(j.data.log ?? [])
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load Alert Auto Mail') }
  }, [])
  useEffect(() => { void load() }, [load])

  const dirty = useMemo(() => JSON.stringify(cfg) !== JSON.stringify(saved), [cfg, saved])
  // Closing or reloading the tab with unsaved addresses asks first.
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const savedIds = useMemo(() => new Set(saved?.types.map(t => t.id) ?? []), [saved])

  if (!cfg) {
    return (
      <Card><CardBody className="p-5 text-sm text-slate-400 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading Alert Auto Mail…
      </CardBody></Card>
    )
  }

  const type = cfg.types.find(t => t.id === selected) ?? cfg.types[0]
  const savedType = saved?.types.find(t => t.id === type.id)
  const typeDirty = JSON.stringify(type) !== JSON.stringify(savedType)
  const col = colorMeta(type.color)
  const live = cfg.types.filter(t => healthOf(t) === 'live').length
  const waiting = cfg.types.filter(t => healthOf(t) === 'no-recipients').length

  const patch = (p: Partial<AlertMailType>) =>
    setCfg({ ...cfg, types: cfg.types.map(t => t.id === type.id ? { ...t, ...p } : t) })

  function addType(tpl?: (typeof ISSUE_TEMPLATES)[number]) {
    const id = newId()
    const base = newCustomType(id)
    const t: AlertMailType = tpl ? { ...base, ...tpl } : base
    setCfg({ ...cfg!, types: [...cfg!.types, t] })
    setSelected(id)
    setAddOpen(false)
  }
  function duplicate() {
    const id = newId()
    setCfg({ ...cfg!, types: [...cfg!.types, { ...type, id, builtIn: false, trigger: 'manual', name: `${type.name} (copy)`.slice(0, 60) }] })
    setSelected(id)
  }
  function remove() {
    if (type.builtIn) return
    if (!confirm(`Delete the issue type "${type.name}"? Staff will no longer see it. Save to apply.`)) return
    setCfg({ ...cfg!, types: cfg!.types.filter(t => t.id !== type.id) })
    setSelected('d7_amendment')
  }

  async function save() {
    setBusy('save')
    try {
      const r = await fetch('/api/admin/alert-mail', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', settings: cfg }),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error)
      toast.success('Alert Auto Mail saved')
      await load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Save failed') } finally { setBusy(null) }
  }
  async function test() {
    setBusy('test')
    try {
      const r = await fetch('/api/admin/alert-mail', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'test', typeId: type.id, to: testTo }),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error)
      toast.success(`Test "${type.name}" sent to ${testTo}`)
      const fresh = await fetch('/api/admin/alert-mail').then(x => x.json()).catch(() => null)
      if (fresh?.success) setLog(fresh.data.log ?? [])
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Test failed') } finally { setBusy(null) }
  }

  const subjectPreview = [type.subjectPrefix, 'D-2', 'VN00000', '—',
    type.trigger === 'd7_amendment' ? 'Arrival date changed by Apple System'
      : type.trigger === 'reconfirm_human' ? 'Guest did not reply YES to the WhatsApp reconfirmation'
      : type.trigger === 'agenda_amended' ? 'Amended after the agenda was confirmed — Apple System update' : 'Headline the staff member writes'].filter(Boolean).join(' ')
  const shownLog = log.filter(l => logFilter === 'all' || l.typeId === logFilter)

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <MailWarning className="w-4 h-4 text-rose-500" /> Alert Auto Mail
          </h3>
          <span className="text-[11px] font-semibold rounded-full px-2 py-0.5 bg-emerald-100 text-emerald-700">{live} live</span>
          {waiting > 0 && <span className="text-[11px] font-semibold rounded-full px-2 py-0.5 bg-amber-100 text-amber-700">{waiting} need a To address</span>}
          <button type="button" onClick={save} disabled={!dirty || busy !== null}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40">
            {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            {dirty ? 'Save changes' : 'Saved'}
          </button>
        </div>
      </CardHeader>

      <CardBody className="p-0">
        <p className="px-5 pt-4 text-xs text-slate-500 leading-relaxed">
          Each <strong>issue type</strong> is one kind of alert and its own mailing list.
          <span className="inline-flex items-center gap-1 mx-1 rounded bg-rose-50 px-1.5 text-rose-700"><Zap className="w-3 h-3" />Automatic</span>
          types send by themselves when the event happens.
          <span className="inline-flex items-center gap-1 mx-1 rounded bg-sky-50 px-1.5 text-sky-700"><Hand className="w-3 h-3" />Raised by staff</span>
          types appear in the <strong>Raise issue</strong> button on every booking. Nothing is sent until a type is on and has a To address.
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-0 mt-4 border-t border-slate-100">
          {/* ── Issue type rail ── */}
          <div className="border-b lg:border-b-0 lg:border-r border-slate-100 p-3 space-y-1.5 bg-slate-50/50">
            {cfg.types.map(t => {
              const c = colorMeta(t.color)
              const h = HEALTH[healthOf(t)]
              const active = t.id === type.id
              return (
                <button key={t.id} type="button" onClick={() => setSelected(t.id)}
                  className={`w-full text-left rounded-xl border px-3 py-2.5 transition flex items-center gap-3 ${
                    active ? `bg-white border-slate-300 shadow-sm ring-2 ${c.ring}` : 'border-transparent hover:bg-white hover:border-slate-200'}`}>
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-lg ${c.soft}`}>{t.emoji}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-slate-800">{t.name}</span>
                      {!savedIds.has(t.id) && <span className="text-[9px] font-bold uppercase rounded bg-indigo-100 text-indigo-700 px-1">new</span>}
                    </span>
                    <span className="flex items-center gap-1.5 mt-0.5 text-[11px]">
                      <span className={`h-1.5 w-1.5 rounded-full ${h.dot}`} />
                      <span className={h.text}>{h.label}</span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-400">{t.trigger === 'manual' ? 'Staff' : 'Auto'}</span>
                    </span>
                  </span>
                </button>
              )
            })}

            <div className="relative pt-1">
              <button type="button" onClick={() => setAddOpen(o => !o)}
                className="w-full rounded-xl border-2 border-dashed border-slate-200 px-3 py-2.5 text-sm font-medium text-slate-500 hover:border-indigo-300 hover:text-indigo-600 flex items-center justify-center gap-1.5">
                <Plus className="w-4 h-4" /> Add issue type <ChevronDown className={`w-3.5 h-3.5 transition ${addOpen ? 'rotate-180' : ''}`} />
              </button>
              {addOpen && (
                <div className="mt-1.5 rounded-xl border border-slate-200 bg-white shadow-lg p-1.5 space-y-0.5">
                  <p className="px-2 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 flex items-center gap-1"><Sparkles className="w-3 h-3" />Start from</p>
                  {ISSUE_TEMPLATES.map(tpl => (
                    <button key={tpl.name} type="button" onClick={() => addType(tpl)}
                      className="w-full text-left rounded-lg px-2 py-1.5 hover:bg-slate-50 flex items-center gap-2">
                      <span className="text-base">{tpl.emoji}</span>
                      <span className="text-sm text-slate-700">{tpl.name}</span>
                      <span className={`ml-auto text-[9px] font-bold uppercase rounded px-1.5 py-0.5 ${severityMeta(tpl.severity).badge}`}>{tpl.severity}</span>
                    </button>
                  ))}
                  <button type="button" onClick={() => addType()}
                    className="w-full text-left rounded-lg px-2 py-1.5 hover:bg-slate-50 flex items-center gap-2 border-t border-slate-100 mt-1 pt-2">
                    <Plus className="w-4 h-4 text-slate-400" /><span className="text-sm text-slate-700">Blank issue type</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* ── Editor ── */}
          <div className="p-5 space-y-6 min-w-0">
            {/* Identity strip */}
            <div className={`rounded-2xl p-4 ${col.soft} ring-1 ${col.ring}`}>
              <div className="flex flex-wrap items-start gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white text-2xl shadow-sm">{type.emoji}</span>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <input value={type.name} onChange={e => patch({ name: e.target.value })} maxLength={60}
                    className="w-full bg-transparent text-lg font-bold text-slate-900 outline-none border-b border-transparent focus:border-slate-300" />
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {type.trigger === 'd7_amendment'
                      ? <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 text-white px-2 py-0.5 font-semibold"><Zap className="w-3 h-3" />Automatic · every D-7 amendment</span>
                      : type.trigger === 'reconfirm_human'
                      ? <span className="inline-flex items-center gap-1 rounded-full bg-orange-600 text-white px-2 py-0.5 font-semibold"><Zap className="w-3 h-3" />Automatic · guest did not reply YES on WhatsApp</span>
                      : type.trigger === 'agenda_amended'
                      ? <span className="inline-flex items-center gap-1 rounded-full bg-amber-600 text-white px-2 py-0.5 font-semibold"><Zap className="w-3 h-3" />Automatic · booking amended after agenda confirm</span>
                      : <span className="inline-flex items-center gap-1 rounded-full bg-sky-600 text-white px-2 py-0.5 font-semibold"><Hand className="w-3 h-3" />Raised by staff from a booking</span>}
                    {type.builtIn && <span className="rounded-full bg-white/80 px-2 py-0.5 text-slate-500 font-medium">Built-in</span>}
                    <span className={`inline-flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 font-medium ${HEALTH[healthOf(type)].text}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${HEALTH[healthOf(type)].dot}`} />{HEALTH[healthOf(type)].label}
                    </span>
                    {typeDirty && <span className="rounded-full bg-indigo-600 text-white px-2 py-0.5 font-semibold">Unsaved</span>}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={duplicate} title="Duplicate as a new staff issue type"
                    className="rounded-lg p-2 text-slate-500 hover:bg-white"><Copy className="w-4 h-4" /></button>
                  {!type.builtIn && (
                    <button type="button" onClick={remove} title="Delete this issue type"
                      className="rounded-lg p-2 text-rose-500 hover:bg-white"><Trash2 className="w-4 h-4" /></button>
                  )}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Icon</p>
                  <div className="flex flex-wrap gap-1">
                    {ALERT_EMOJIS.map(e => (
                      <button key={e} type="button" onClick={() => patch({ emoji: e })}
                        className={`h-8 w-8 rounded-lg text-base transition ${type.emoji === e ? 'bg-white shadow ring-2 ring-slate-900/70 scale-110' : 'hover:bg-white/70'}`}>{e}</button>
                    ))}
                  </div>
                </div>
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Colour</p>
                    <div className="flex flex-wrap gap-1.5">
                      {ALERT_COLORS.map(c => (
                        <button key={c.value} type="button" onClick={() => patch({ color: c.value })} title={c.label}
                          className={`h-7 w-7 rounded-full ${c.swatch} transition ${type.color === c.value ? 'ring-2 ring-offset-2 ring-slate-900 scale-110' : 'opacity-80 hover:opacity-100'}`} />
                      ))}
                    </div>
                  </div>
                  {type.trigger === 'manual' && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Default severity</p>
                      <div className="inline-flex rounded-lg bg-white p-0.5 shadow-sm">
                        {SEVERITIES.map(s => (
                          <button key={s.value} type="button" onClick={() => patch({ severity: s.value })}
                            className={`rounded-md px-3 py-1 text-xs font-semibold transition ${type.severity === s.value ? s.badge : 'text-slate-500 hover:text-slate-800'}`}>{s.label}</button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <textarea value={type.description} onChange={e => patch({ description: e.target.value })} rows={2} maxLength={400}
                placeholder="When should staff use this? (shown in the Raise issue dialog)"
                className="mt-4 w-full rounded-lg border border-white bg-white/70 px-3 py-2 text-sm text-slate-700 outline-none focus:bg-white focus:border-slate-200" />
            </div>

            <Toggle on={type.enabled} onChange={v => patch({ enabled: v })}
              label={type.trigger === 'd7_amendment' ? 'Email every new D-7 amendment'
                : type.trigger === 'reconfirm_human' ? 'Email when a reconfirmation needs a human'
                : type.trigger === 'agenda_amended' ? 'Email the team when a confirmed agenda\'s booking is amended' : 'Staff can raise this issue'}
              hint={type.trigger === 'd7_amendment'
                ? 'The header D-7 popup keeps working either way. The same change found again within 7 days is not re-mailed.'
                : type.trigger === 'agenda_amended'
                ? 'The person who confirmed the agenda is emailed separately either way. The same change found again within 6 hours is not re-mailed. With no To address it goes to the booking\'s file handler.'
                : type.trigger === 'reconfirm_human'
                ? 'Only used when Reconfirmation → Settings → "WhatsApp reply reconfirm" is on. With no To address it goes to the booking\'s file handler.'
                : 'Off hides it from the Raise issue button.'} />

            {/* Recipients */}
            <div className="rounded-2xl border border-slate-200 p-4 space-y-4">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4 text-slate-400" />
                <p className="text-sm font-semibold text-slate-800">Who gets it</p>
                <span className="ml-auto text-[11px] text-slate-400">
                  {type.to.length} to · {type.cc.length} cc{type.ccFileHandler ? ' · + file handler' : ''}
                </span>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-600">To <span className="text-rose-500">*</span></p>
                <EmailChips value={type.to} onChange={v => patch({ to: v })} tone="indigo" placeholder="ops.manager@aahaas.com" />
                {!type.to.length && fallsBackToFileHandler(type) && <p className="text-[11px] text-amber-700 flex items-center gap-1"><AlertTriangle className="w-3 h-3 shrink-0" />No team address saved — only the booking&apos;s file handler is emailed, and nobody when the booking has none.</p>}
                {!type.to.length && !fallsBackToFileHandler(type) && <p className="text-[11px] text-amber-700 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />Add at least one address — until then nothing is sent.</p>}
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-600">CC</p>
                <EmailChips value={type.cc} onChange={v => patch({ cc: v })} placeholder="team@aahaas.com" />
              </div>
              <div className="rounded-xl bg-violet-50/60 p-3">
                <Toggle on={type.ccFileHandler} onChange={v => patch({ ccFileHandler: v })}
                  label="Also CC the booking's file handler"
                  hint="Email from Settings → Agenda Email directory, the file-handler portal or staff accounts. No email found = skipped." />
              </div>
            </div>

            {/* Rules */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <p className="text-sm font-medium text-slate-800">Countries</p>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => patch({ countries: [] })}
                    className={`rounded-full border px-3 py-1 text-xs font-medium ${type.countries.length === 0 ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-600'}`}>🌍 All</button>
                  {ALERT_COUNTRIES.map(c => (
                    <button key={c.value} type="button"
                      onClick={() => patch({ countries: type.countries.includes(c.value) ? type.countries.filter(x => x !== c.value) : [...type.countries, c.value] })}
                      className={`rounded-full border px-3 py-1 text-xs font-medium ${type.countries.includes(c.value) ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600'}`}>{c.label}</button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400">Use two issue types with different To lists to route VN and SL to their own desks.</p>
              </div>
              <label className="space-y-1.5 block">
                <span className="text-sm font-medium text-slate-800">Subject prefix</span>
                <input value={type.subjectPrefix} onChange={e => patch({ subjectPrefix: e.target.value })} maxLength={40} className="form-input" />
                <span className="block text-[11px] text-slate-400 truncate" title={subjectPreview}>✉ {subjectPreview}</span>
              </label>
            </div>

            {type.trigger === 'd7_amendment' && (
              <div className="rounded-2xl border border-rose-100 bg-rose-50/40 p-4 space-y-4">
                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-slate-800">Send when the guest arrives within</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {ALERT_TIERS.map(t => (
                      <button key={t.value} type="button" onClick={() => patch({ minTier: t.value })}
                        className={`rounded-xl border px-3 py-2 text-left transition ${type.minTier === t.value ? 'border-rose-400 bg-white shadow-sm ring-2 ring-rose-100' : 'border-slate-200 bg-white/60 hover:bg-white'}`}>
                        <span className="block text-sm font-semibold text-slate-800">{t.label}</span>
                        <span className="block text-[11px] text-slate-500">{t.hint}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <Toggle on={type.skipTestBookings} onChange={v => patch({ skipTestBookings: v })}
                  label="Skip test bookings" hint="Bookings on the Test Bookings register never send this mail." />
              </div>
            )}

            {(type.trigger === 'agenda_amended' || type.trigger === 'reconfirm_human') && (
              <Toggle on={type.skipTestBookings} onChange={v => patch({ skipTestBookings: v })}
                label="Skip test bookings" hint="Bookings on the Test Bookings register never send this mail. Turn it off to try the alert on a test booking." />
            )}

            {/* Try it */}
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
              <a href={`/api/admin/alert-mail?preview=${encodeURIComponent(type.id)}`} target="_blank" rel="noreferrer"
                onClick={e => { if (!savedIds.has(type.id)) { e.preventDefault(); toast.warning('Save first to preview this new issue type') } }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                <Eye className="w-3.5 h-3.5" /> Preview email
              </a>
              {typeDirty && savedIds.has(type.id) && <span className="text-[11px] text-slate-400">Preview and test use the saved version.</span>}
              <div className="flex items-center gap-1.5 ml-auto">
                <input value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="your@email for a test"
                  className="form-input h-8 w-56 text-xs" />
                <button type="button" disabled={!testTo.trim() || busy !== null || !savedIds.has(type.id)} onClick={test}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40">
                  {busy === 'test' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TestTube2 className="w-3.5 h-3.5" />} Test send
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* ── Send log ── */}
        <div className="border-t border-slate-100 p-5 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <History className="w-4 h-4 text-slate-400" />
            <p className="text-sm font-semibold text-slate-800">Recent alert mails</p>
            <div className="ml-auto flex flex-wrap gap-1">
              <button type="button" onClick={() => setLogFilter('all')}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${logFilter === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>All</button>
              {cfg.types.map(t => (
                <button key={t.id} type="button" onClick={() => setLogFilter(t.id)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${logFilter === t.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>{t.emoji} {t.name}</button>
              ))}
            </div>
          </div>
          {shownLog.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">No alert mails yet.</p>
          ) : (
            <ol className="relative border-l border-slate-200 ml-2 space-y-3">
              {shownLog.slice(0, 25).map(l => (
                <li key={l.id} className="ml-4">
                  <span className={`absolute -left-[7px] mt-1 flex h-3.5 w-3.5 items-center justify-center rounded-full ring-2 ring-white ${
                    l.status === 'sent' ? 'bg-emerald-500' : l.status === 'skipped' ? 'bg-amber-400' : 'bg-rose-500'}`} />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold text-slate-800">{l.emoji} {l.typeName}</span>
                    {l.bookingRef && (
                      <a href={`/dashboard/bookings/${encodeURIComponent(l.bookingRef)}`} className="font-mono font-semibold text-indigo-600 hover:underline">{l.bookingRef}</a>
                    )}
                    <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      l.status === 'sent' ? 'bg-emerald-100 text-emerald-700' : l.status === 'skipped' ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'}`}>
                      {l.status === 'sent' ? <CheckCircle2 className="w-3 h-3" /> : l.status === 'skipped' ? <CircleSlash className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                      {l.status}
                    </span>
                    <span className="text-slate-400">{l.trigger === 'auto' ? 'automatic' : l.trigger === 'manual' ? 'raised' : 'test'}{l.by ? ` · ${l.by}` : ''}</span>
                    <span className="text-slate-400 ml-auto">{timeAgo(l.at)}</span>
                  </div>
                  {l.note && <p className="text-xs text-slate-600 mt-0.5 truncate" title={l.note}>{l.note}</p>}
                  {(l.to.length > 0 || l.cc.length > 0) && (
                    <p className="text-[11px] text-slate-400 mt-0.5 truncate flex items-center gap-1" title={[...l.to, ...l.cc].join(', ')}>
                      <UserCheck className="w-3 h-3 shrink-0" />{l.to.join(', ')}{l.cc.length ? ` · cc ${l.cc.join(', ')}` : ''}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </CardBody>

      {/* The Save button at the top is off-screen while the addresses are being
          typed, so unsaved changes get their own bar. On <body>: always in view. */}
      {dirty && createPortal(
        <div role="status" className="fixed bottom-5 left-1/2 z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-white shadow-2xl">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span className="text-sm">Alert Auto Mail has <strong>unsaved changes</strong>. New addresses get no mail until you save.</span>
          <button type="button" onClick={() => setCfg(saved)} disabled={busy !== null}
            className="shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white disabled:opacity-40">Discard</button>
          <button type="button" onClick={save} disabled={busy !== null}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-400 disabled:opacity-40">
            {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save changes
          </button>
        </div>, document.body)}
    </Card>
  )
}
