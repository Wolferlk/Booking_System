'use client'

/** Team Performance → Settings: points per action, timezone, excluded accounts, online time. */
import { useEffect, useState } from 'react'
import { Loader2, RotateCcw } from 'lucide-react'
import { METRICS, METRIC_GROUPS, type MetricKey } from '@/lib/team-performance/metrics'
import type { TeamPerfSettings } from '@/lib/team-performance/settings'
import { Modal } from './ui'

export const TIMEZONES = ['Asia/Colombo', 'Asia/Ho_Chi_Minh', 'Asia/Singapore', 'Asia/Kuala_Lumpur', 'Asia/Kolkata', 'Asia/Dubai', 'UTC']

export default function ScoringSettings({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<TeamPerfSettings | null>(null)
  const [defaults, setDefaults] = useState<Record<string, number>>({})
  const [points, setPoints] = useState<Record<string, string>>({})
  const [exclude, setExclude] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/team-performance/settings').then(r => r.json()).then(j => {
      if (!j.success) { setErr(j.error ?? 'Could not load'); return }
      setS(j.data.settings); setDefaults(j.data.defaults)
      setPoints(Object.fromEntries(METRICS.map(m => [m.key, String(j.data.settings.points[m.key] ?? j.data.defaults[m.key])])))
      setExclude((j.data.settings.excludeNames as string[]).join(', '))
    }).catch(() => setErr('Could not load'))
  }, [])

  const save = async () => {
    if (!s) return
    setSaving(true); setErr(null)
    try {
      const body = {
        ...s,
        points: Object.fromEntries(Object.entries(points).map(([k, v]) => [k, Number(v)]).filter(([, v]) => Number.isFinite(v as number))),
        excludeNames: exclude.split(/[,;\n]/).map(x => x.trim()).filter(Boolean),
      }
      const j = await (await fetch('/api/team-performance/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
      if (!j.success) throw new Error(j.error ?? 'Could not save')
      onSaved(); onClose()
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save') } finally { setSaving(false) }
  }

  return (
    <Modal open onClose={onClose} title="Team performance settings" subtitle="How actions are scored, which accounts are left out, and online time."
      footer={<>
        {err && <span className="text-[12px] text-rose-600">{err}</span>}
        <button type="button" onClick={() => setPoints(Object.fromEntries(METRICS.map(m => [m.key, String(defaults[m.key])])))} className="inline-flex items-center gap-1 text-[12px] text-slate-500 hover:text-slate-700"><RotateCcw className="h-3.5 w-3.5" /> Default points</button>
        <button type="button" onClick={onClose} className="ml-auto rounded-lg px-3 py-1.5 text-[12.5px] text-slate-600 hover:bg-slate-100">Cancel</button>
        <button type="button" onClick={save} disabled={!s || saving} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save
        </button>
      </>}>
      {!s ? <p className="flex items-center gap-2 text-[13px] text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[12px] font-semibold text-slate-600">Report timezone
              <select value={s.timezone} onChange={e => setS({ ...s, timezone: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-[13px] font-normal">
                {Array.from(new Set([s.timezone, ...TIMEZONES])).map(t => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label className="text-[12px] font-semibold text-slate-600">Award threshold (active minutes)
              <input type="number" min={0} max={600} value={s.minActiveMinutes} onChange={e => setS({ ...s, minActiveMinutes: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-[13px] font-normal" />
              <span className="mt-0.5 block text-[11px] font-normal text-slate-400">First-in / last-out awards only count people with at least this much activity.</span>
            </label>
          </div>

          <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3">
            <input type="checkbox" checked={s.presence} onChange={e => setS({ ...s, presence: e.target.checked })} className="mt-0.5 h-4 w-4 accent-indigo-600" />
            <span className="text-[12.5px] text-slate-600"><b className="text-slate-800">Record online time</b> — while someone has OPS open and in use, their tab ticks one 5-minute block. Adds &ldquo;online&rdquo; hours and makes in → out and active time more accurate for reading and planning work that leaves no log.</span>
          </label>

          <label className="block text-[12px] font-semibold text-slate-600">Leave out these accounts (bots, shared logins)
            <textarea value={exclude} onChange={e => setExclude(e.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-[13px] font-normal" placeholder="Super Admin, developer, …" />
          </label>

          <div>
            <p className="mb-2 text-[12px] font-semibold text-slate-600">Points per action</p>
            <div className="space-y-3">
              {METRIC_GROUPS.map(g => (
                <div key={g.id}>
                  <p className="mb-1 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-400"><span className="h-2 w-2 rounded-sm" style={{ background: g.color }} />{g.label}</p>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {METRICS.filter(m => m.group === g.id).map(m => (
                      <label key={m.key} className="flex items-center gap-2 rounded-lg border border-slate-100 px-2.5 py-1.5 text-[12px] text-slate-600" title={m.source}>
                        <span>{m.emoji}</span><span className="min-w-0 flex-1 truncate">{m.label}</span>
                        <input type="number" min={0} max={100} step={0.5} value={points[m.key] ?? ''} onChange={e => setPoints(p => ({ ...p, [m.key as MetricKey]: e.target.value }))}
                          className={`w-16 rounded-md border px-1.5 py-0.5 text-right text-[12.5px] ${Number(points[m.key]) !== defaults[m.key] ? 'border-indigo-300 bg-indigo-50 font-bold text-indigo-700' : 'border-slate-200'}`} />
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
