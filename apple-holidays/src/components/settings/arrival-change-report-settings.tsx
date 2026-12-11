'use client'

/**
 * Settings → File Arrival Change Report (QA #41).
 *
 * A daily email (default 06:00) of everything that changed on the files
 * arriving in the next N days: who changed what, Apple System updates with the
 * file handler, new TC versions, cancellations and changes after the agenda
 * was confirmed. lib/arrival-change-report, /api/admin/arrival-change-report.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { CalendarClock, Eye, FileSpreadsheet, Loader2, Save, Send, TestTube2 } from 'lucide-react'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import CcEmailField from '@/components/agenda/cc-email-field'

type Country = 'VIETNAM' | 'SRILANKA' | 'SINGAPORE' | 'MALAYSIA' | 'SINGAPORE_MALAYSIA'

interface Run {
  at: string; trigger: 'schedule' | 'manual' | 'test'; by: string | null; status: 'ok' | 'skipped' | 'error'
  note: string | null; bookings: number; changed: number; changes: number; recipients: number
}
interface Settings {
  enabled: boolean; hour: number; minute: number; timezone: string
  to: string[]; cc: string[]; arrivalDays: number; lookbackHours: number; countries: Country[]
  ccFileHandlersOnAppleUpdates: boolean; showQuietFiles: boolean; hideRoutineAutomation: boolean
  lastRunKey: string | null; lastRunAt: string | null; lastStatus: string | null; lastError: string | null
  history: Run[]
}

const COUNTRIES: { value: Country; label: string }[] = [
  { value: 'VIETNAM', label: '🇻🇳 Vietnam' },
  { value: 'SRILANKA', label: '🇱🇰 Sri Lanka' },
  { value: 'SINGAPORE', label: '🇸🇬 Singapore' },
  { value: 'MALAYSIA', label: '🇲🇾 Malaysia' },
]
const TIMEZONES = ['Asia/Colombo', 'Asia/Ho_Chi_Minh', 'Asia/Singapore', 'Asia/Kuala_Lumpur', 'Asia/Dubai']

const pad = (n: number) => String(n).padStart(2, '0')
const EDITABLE = ['enabled', 'hour', 'minute', 'timezone', 'to', 'cc', 'arrivalDays', 'lookbackHours', 'countries',
  'ccFileHandlersOnAppleUpdates', 'showQuietFiles', 'hideRoutineAutomation'] as const
const pick = (s: Settings | null) => s ? JSON.stringify(EDITABLE.map(k => s[k])) : ''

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

export default function ArrivalChangeReportSettings() {
  const [saved, setSaved] = useState<Settings | null>(null)
  const [cfg, setCfg] = useState<Settings | null>(null)
  const [busy, setBusy] = useState<'save' | 'test' | 'send' | null>(null)
  const [testTo, setTestTo] = useState('')

  const load = useCallback(async () => {
    try {
      const j = await fetch('/api/admin/arrival-change-report').then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setSaved(j.data.settings); setCfg(j.data.settings)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load the file arrival report settings') }
  }, [])
  useEffect(() => { void load() }, [load])

  const dirty = useMemo(() => pick(cfg) !== pick(saved), [cfg, saved])

  if (!cfg) {
    return (
      <Card><CardBody className="p-5 text-sm text-slate-400 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading file arrival report…
      </CardBody></Card>
    )
  }
  const set = (patch: Partial<Settings>) => setCfg({ ...cfg, ...patch })

  async function post(action: 'save' | 'test' | 'send', extra: Record<string, unknown> = {}) {
    setBusy(action)
    try {
      const r = await fetch('/api/admin/arrival-change-report', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error)
      if (action === 'save') toast.success('File arrival report saved')
      else {
        const res = j.data.result as { status: string; reason?: string; recipients: number; changed: number; bookings: number }
        if (res.status === 'skipped') toast.warning(`Not sent: ${res.reason ?? 'skipped'}`)
        else toast.success(`Sent to ${res.recipients} address(es) — ${res.changed} of ${res.bookings} arriving files changed`)
      }
      await load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Failed') } finally { setBusy(null) }
  }

  const time = `${pad(cfg.hour)}:${pad(cfg.minute)}`
  const toggleCountry = (c: Country) => set({
    countries: cfg.countries.includes(c) ? cfg.countries.filter(x => x !== c) : [...cfg.countries, c],
  })

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-slate-400" /> File Arrival Change Report
          </h3>
          <span className={`text-[11px] font-semibold rounded-full px-2 py-0.5 ${saved?.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
            {saved?.enabled ? `Daily at ${pad(saved.hour)}:${pad(saved.minute)}` : 'Off'}
          </span>
          <button type="button" onClick={() => post('save', { settings: cfg })} disabled={!dirty || busy !== null}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40">
            {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            {dirty ? 'Save changes' : 'Saved'}
          </button>
        </div>
      </CardHeader>
      <CardBody className="p-5 space-y-6">
        <p className="text-xs text-slate-500 leading-relaxed">
          Every morning, one email lists what changed on the files arriving in the next {cfg.arrivalDays} days:
          who changed what (staff, Apple System, Aahaas store, new TC versions, file-handler portal), the file handler of
          every file Apple System updated, cancellations, and changes made after the agenda was confirmed.
          A CSV with every change is attached.
        </p>

        <Toggle on={cfg.enabled} onChange={v => set({ enabled: v })} label="Send the report every day"
          hint="Nothing is sent until this is on and saved." />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="space-y-1">
            <span className="text-sm font-medium text-slate-800">Send time</span>
            <input type="time" value={time} className="form-input"
              onChange={e => { const [h, m] = e.target.value.split(':').map(Number); if (Number.isFinite(h) && Number.isFinite(m)) set({ hour: h, minute: m }) }} />
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium text-slate-800">Time zone</span>
            <select value={cfg.timezone} onChange={e => set({ timezone: e.target.value })} className="form-select">
              {Array.from(new Set([cfg.timezone, ...TIMEZONES])).map(tz => <option key={tz} value={tz}>{tz}</option>)}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium text-slate-800">Files arriving within</span>
            <select value={cfg.arrivalDays} onChange={e => set({ arrivalDays: Number(e.target.value) })} className="form-select">
              {[1, 2, 3, 5, 7, 10, 14, 21, 30].map(d => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''} (today → +{d})</option>)}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium text-slate-800">Changes made in the last</span>
            <select value={cfg.lookbackHours} onChange={e => set({ lookbackHours: Number(e.target.value) })} className="form-select">
              {[12, 24, 48, 72, 168].map(h => <option key={h} value={h}>{h === 168 ? '7 days' : `${h} hours`}{h === 24 ? ' (since yesterday’s report)' : ''}</option>)}
            </select>
          </label>
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-medium text-slate-800">To</p>
          <CcEmailField value={cfg.to} onChange={v => set({ to: v })} defaults={null} />
          <p className="text-xs text-slate-400">Arusha and Sikkandar are filled in. Add the Boss&apos;s address here.</p>
        </div>
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-slate-800">CC</p>
          <CcEmailField value={cfg.cc} onChange={v => set({ cc: v })} defaults={null} />
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-medium text-slate-800">Countries</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => set({ countries: [] })}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${cfg.countries.length === 0 ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-600'}`}>
              🌍 All
            </button>
            {COUNTRIES.map(c => (
              <button key={c.value} type="button" onClick={() => toggleCountry(c.value)}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${cfg.countries.includes(c.value) ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600'}`}>
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-slate-100 bg-slate-50/60 p-4">
          <Toggle on={cfg.ccFileHandlersOnAppleUpdates} onChange={v => set({ ccFileHandlersOnAppleUpdates: v })}
            label="Copy the file handler when Apple System changed their file"
            hint="Emails come from Settings → Agenda Email → file-handler directory. Names with no email there are skipped." />
          <Toggle on={cfg.hideRoutineAutomation} onChange={v => set({ hideRoutineAutomation: v })}
            label="Hide routine automation"
            hint="Agenda auto-generate, flight-time fill and agenda release holds. Apple System, store and TC changes always show." />
          <Toggle on={cfg.showQuietFiles} onChange={v => set({ showQuietFiles: v })}
            label="List arriving files with no changes" hint="A short list per arrival day at the bottom." />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <a href="/api/admin/arrival-change-report?preview=1" target="_blank" rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <Eye className="w-3.5 h-3.5" /> Preview today&apos;s report
          </a>
          <a href="/api/admin/arrival-change-report?csv=1"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <FileSpreadsheet className="w-3.5 h-3.5" /> Download CSV
          </a>
          <div className="flex items-center gap-1.5 ml-auto">
            <input value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="your@email for a test"
              className="form-input h-8 w-56 text-xs" />
            <button type="button" disabled={!testTo.trim() || busy !== null} onClick={() => post('test', { to: testTo })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40">
              {busy === 'test' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TestTube2 className="w-3.5 h-3.5" />} Test send
            </button>
            <button type="button" disabled={dirty || busy !== null || !saved?.to.length}
              onClick={() => { if (confirm(`Send the report now to ${saved?.to.join(', ')}?`)) void post('send') }}
              title={dirty ? 'Save first' : 'Send to the saved recipients now'}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40">
              {busy === 'send' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />} Send now
            </button>
          </div>
        </div>

        {saved && saved.history.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Recent sends</p>
            {saved.history.slice(0, 6).map(r => (
              <div key={r.at} className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span className={`rounded-full px-2 py-0.5 font-semibold ${r.status === 'ok' ? 'bg-emerald-100 text-emerald-700' : r.status === 'skipped' ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'}`}>{r.status}</span>
                <span>{new Date(r.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                <span className="text-slate-400">{r.trigger}{r.by ? ` · ${r.by}` : ''}</span>
                <span>{r.changed}/{r.bookings} files changed · {r.changes} changes · {r.recipients} recipient(s)</span>
                {r.note && <span className="text-slate-400 truncate max-w-md" title={r.note}>{r.note}</span>}
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  )
}
