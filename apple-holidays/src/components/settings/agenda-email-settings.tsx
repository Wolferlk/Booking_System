'use client'

/**
 * Settings → Agenda Email: who is copied when the agenda / movement chart is
 * emailed (lib/agenda-email-config.ts, /api/admin/agenda-email-config).
 *
 *   Default CC        addresses on every agenda email
 *   CC file handler   also copy the booking's file handler (default ON)
 *   Directory         file-handler name (+ spellings) → email. Names come from
 *                     the TC as free text, so recent ones are listed with the
 *                     email each resolves to; the desk fills in the gaps.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Mail, Plus, Save, Trash2, UserCheck } from 'lucide-react'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import CcEmailField from '@/components/agenda/cc-email-field'

interface Handler { name: string; aliases: string[]; email: string }
interface Config { defaultCc: string[]; ccFileHandler: boolean; handlers: Handler[] }
interface Recent { name: string; bookings: number; email: string | null; source: 'directory' | 'portal' | 'staff' | null }

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/
const SOURCE_LABEL = { directory: 'directory', portal: 'File Handler portal', staff: 'staff user' } as const

/** Same normalisation as lib/agenda-email-config handlerKey (client copy, no prisma). */
function handlerKey(name: string): string {
  return name.toLowerCase()
    .replace(/\b(mr|mrs|ms|miss|dr)\b\.?/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/).filter(w => w.length > 1).sort().join(' ')
}

export default function AgendaEmailSettings() {
  const [saved, setSaved] = useState<Config | null>(null)
  const [cfg, setCfg] = useState<Config | null>(null)
  const [recent, setRecent] = useState<Recent[]>([])
  const [saving, setSaving] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [showAll, setShowAll] = useState(false)

  const load = useCallback(async () => {
    try {
      const j = await fetch('/api/admin/agenda-email-config').then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setSaved(j.data.config); setCfg(j.data.config); setRecent(j.data.recent ?? [])
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not load agenda email settings') }
  }, [])
  useEffect(() => { void load() }, [load])

  const dirty = useMemo(() => JSON.stringify(cfg) !== JSON.stringify(saved), [cfg, saved])

  // A recent name already covered by a directory row (as name or spelling) in the unsaved draft.
  const inDraft = useCallback((name: string) => {
    const k = handlerKey(name)
    return !!cfg?.handlers.some(h => [h.name, ...h.aliases].some(n => handlerKey(n) === k))
  }, [cfg])

  if (!cfg) {
    return (
      <Card><CardBody className="p-5 text-sm text-slate-400 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading agenda email settings…
      </CardBody></Card>
    )
  }

  const set = (patch: Partial<Config>) => setCfg({ ...cfg, ...patch })
  const setHandler = (i: number, patch: Partial<Handler>) =>
    set({ handlers: cfg.handlers.map((h, j) => (j === i ? { ...h, ...patch } : h)) })

  async function save() {
    if (!cfg) return
    const badRow = cfg.handlers.find(h => !h.name.trim() || !EMAIL_RE.test(h.email.trim()))
    if (badRow) { toast.error(`Each person needs a name and a valid email${badRow.name ? ` (${badRow.name})` : ''}`); return }
    setSaving(true)
    try {
      const r = await fetch('/api/admin/agenda-email-config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error)
      toast.success('Agenda email settings saved')
      await load()
      setDrafts({})
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Save failed') } finally { setSaving(false) }
  }

  function addFromRecent(name: string) {
    if (!cfg) return
    const v = (drafts[name] ?? '').trim()
    if (v.startsWith('alias:')) {
      const target = Number(v.slice(6))
      const h = cfg.handlers[target]
      if (h) setHandler(target, { aliases: [...h.aliases, name] })
    } else {
      if (!EMAIL_RE.test(v)) { toast.error(`Enter a valid email for ${name}`); return }
      set({ handlers: [...cfg.handlers, { name, aliases: [], email: v }] })
    }
    setDrafts(d => { const n = { ...d }; delete n[name]; return n })
  }

  const missing = recent.filter(r => !r.email && !inDraft(r.name))
  const shown = showAll ? recent : recent.slice(0, 15)

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Mail className="w-4 h-4 text-slate-400" /> Agenda Email — CC &amp; File Handlers
          </h3>
          <button type="button" onClick={save} disabled={!dirty || saving}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40">
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            {dirty ? 'Save changes' : 'Saved'}
          </button>
        </div>
      </CardHeader>
      <CardBody className="p-5 space-y-6">
        <p className="text-xs text-slate-500 leading-relaxed">
          When the agenda is emailed from a booking (Agenda → Email), the CC box starts with these addresses
          and the booking&apos;s file handler. Staff can remove or add any address before sending.
        </p>

        {/* Default CC */}
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-slate-800">Default CC</p>
          <CcEmailField value={cfg.defaultCc} onChange={v => set({ defaultCc: v })} defaults={null} />
          <p className="text-xs text-slate-400">Copied on every agenda email, e.g. your operations inbox.</p>
        </div>

        {/* CC file handler */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-800 flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-violet-500" /> CC the booking&apos;s file handler
            </p>
            <p className="text-xs text-slate-400">Looked up from the booking&apos;s File Handler name using the list below.</p>
          </div>
          <button
            onClick={() => set({ ccFileHandler: !cfg.ccFileHandler })}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${cfg.ccFileHandler ? 'bg-emerald-500' : 'bg-slate-300'}`}
            aria-label="Toggle CC file handler"
          >
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${cfg.ccFileHandler ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        </div>

        {/* Directory */}
        <div className="space-y-2 border-t border-slate-100 pt-5">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium text-slate-800">File handler emails</p>
            <button type="button" onClick={() => set({ handlers: [...cfg.handlers, { name: '', aliases: [], email: '' }] })}
              className="ml-auto inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50">
              <Plus className="w-3.5 h-3.5" /> Add person
            </button>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Booking file-handler names are typed differently on each TC (&ldquo;Esther R&rdquo;, &ldquo;R. Esther&rdquo;).
            Add the other spellings so they all reach the same person. Titles, initials, capitals and word order are
            ignored when matching.
          </p>
          {cfg.handlers.length === 0 && <p className="text-xs italic text-slate-400">No one yet. Fill in the names below.</p>}
          {cfg.handlers.map((h, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 items-center">
              <input className="form-input col-span-3 text-sm" placeholder="Name" value={h.name}
                onChange={e => setHandler(i, { name: e.target.value })} />
              <input className="form-input col-span-4 text-sm" placeholder="Other spellings, comma separated"
                value={h.aliases.join(', ')}
                onChange={e => setHandler(i, { aliases: e.target.value.split(',').map(s => s.trimStart()) })}
                onBlur={e => setHandler(i, { aliases: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} />
              <input className={`form-input col-span-4 text-sm ${h.email && !EMAIL_RE.test(h.email) ? 'border-red-300' : ''}`}
                placeholder="email@aahaas.com" value={h.email}
                onChange={e => setHandler(i, { email: e.target.value.trim() })} />
              <button type="button" onClick={() => set({ handlers: cfg.handlers.filter((_, j) => j !== i) })}
                className="col-span-1 justify-self-center rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>

        {/* Recent names */}
        <div className="space-y-2 border-t border-slate-100 pt-5">
          <p className="text-sm font-medium text-slate-800">
            Names on recent bookings
            {missing.length > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">{missing.length} without email</span>}
          </p>
          <p className="text-xs text-slate-400">Last 120 days, most bookings first. Save after adding.</p>
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {shown.map(r => {
              const pending = !r.email && inDraft(r.name)
              return (
                <div key={r.name} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-[160px] font-medium text-slate-800">{r.name}</span>
                  <span className="text-[11px] text-slate-400 tabular-nums">{r.bookings} bookings</span>
                  <span className="ml-auto flex items-center gap-2">
                    {r.email ? (
                      <span className="text-xs text-emerald-700">{r.email} <span className="text-slate-400">· {SOURCE_LABEL[r.source ?? 'directory']}</span></span>
                    ) : pending ? (
                      <span className="text-xs text-violet-700">added, not saved yet</span>
                    ) : (
                      <>
                        <input className="form-input h-8 w-52 text-xs" placeholder="email@aahaas.com"
                          value={drafts[r.name]?.startsWith('alias:') ? '' : drafts[r.name] ?? ''}
                          onChange={e => setDrafts(d => ({ ...d, [r.name]: e.target.value }))}
                          onKeyDown={e => { if (e.key === 'Enter') addFromRecent(r.name) }} />
                        {cfg.handlers.length > 0 && (
                          <select className="form-input h-8 w-40 text-xs" value={drafts[r.name]?.startsWith('alias:') ? drafts[r.name] : ''}
                            onChange={e => setDrafts(d => ({ ...d, [r.name]: e.target.value }))}>
                            <option value="">or same person as…</option>
                            {cfg.handlers.map((h, i) => h.name && <option key={i} value={`alias:${i}`}>{h.name}</option>)}
                          </select>
                        )}
                        <button type="button" onClick={() => addFromRecent(r.name)} disabled={!drafts[r.name]}
                          className="rounded-lg bg-violet-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40">Add</button>
                      </>
                    )}
                  </span>
                </div>
              )
            })}
            {recent.length === 0 && <p className="px-3 py-3 text-xs text-slate-400">No file-handler names on recent bookings.</p>}
          </div>
          {recent.length > 15 && (
            <button type="button" onClick={() => setShowAll(v => !v)} className="text-xs font-medium text-slate-500 hover:text-slate-700">
              {showAll ? 'Show fewer' : `Show all ${recent.length}`}
            </button>
          )}
        </div>
      </CardBody>
    </Card>
  )
}
