'use client'

/**
 * The gear on the agenda page: every rule used when an agenda is generated,
 * as it is set now, and the log of who changed what (lib/agenda-settings.ts).
 *
 * Changes are a draft until Save: the footer spells out each one (old → new),
 * takes a reason, and one save = one log entry. "Undo" on a log entry only
 * loads the old values into the draft. Non-admins get the same view, read-only.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import {
  Ban, BusFront, Check, Clock3, FileText, History, ListChecks, Loader2, Lock, Minus, Plus, RotateCcw, Search,
  Settings, Sparkles, Tags, TriangleAlert, Undo2, X,
} from 'lucide-react'
import {
  AGENDA_RULES, DEFAULT_RULE_VALUES, RULE_BY_ID, RULE_GROUPS, listedHotelFor, listedHotelKey, valueText,
  type AgendaRule, type AgendaSettingsView, type RuleGroup, type RuleScope, type RuleValues, type SettingChange, type SettingLogEntry,
} from '@/lib/agenda-settings'
import { NO_TYPE_OPS, typeKey, type TypeOps } from '@/lib/service-type-list'
import ServiceTypesTab from '@/components/agenda/service-types-tab'

const RULES = AGENDA_RULES as readonly AgendaRule[]
const GROUP_ICON: Record<RuleGroup, typeof Clock3> = { sic: BusFront, services: ListChecks, times: Clock3, text: FileText }
const SCOPE_TEXT: Record<RuleScope, string> = { ALL: '', VIETNAM: 'Vietnam', SRILANKA: 'Sri Lanka', B2C: 'Aahaas (B2C)' }
const API = '/api/agenda-settings'

interface HotelDraft { hotel: string; note: string }
interface Draft { values: RuleValues; add: HotelDraft[]; remove: string[]; types: TypeOps }
const EMPTY: Draft = { values: {}, add: [], remove: [], types: NO_TYPE_OPS }

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export default function AgendaSettingsButton({ bookingRef, hotels, onSaved, className = '' }: {
  bookingRef: string
  /** This booking's hotels, offered as one-tap additions to the no-SIC list. */
  hotels: string[]
  /** The page re-reads the rules it applies itself. */
  onSaved: () => void
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="Agenda settings: rules used when an agenda is generated" aria-label="Agenda settings"
        className={`group inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-600 ${className}`}>
        <Settings className="h-4 w-4 transition-transform duration-300 group-hover:rotate-90" />
      </button>
      {open && <Drawer bookingRef={bookingRef} hotels={hotels} onSaved={onSaved} onClose={() => setOpen(false)} />}
    </>
  )
}

function Drawer({ bookingRef, hotels, onSaved, onClose }: { bookingRef: string; hotels: string[]; onSaved: () => void; onClose: () => void }) {
  const [view, setView] = useState<AgendaSettingsView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<'rules' | 'types' | 'history'>('rules')
  const [q, setQ] = useState('')
  const [changedOnly, setChangedOnly] = useState(false)
  const [askClose, setAskClose] = useState(false)
  const [shown, setShown] = useState(false)
  const [log, setLog] = useState<SettingLogEntry[] | null>(null)
  const [logNext, setLogNext] = useState<string | null>(null)
  const [logError, setLogError] = useState<string | null>(null)
  const [logBusy, setLogBusy] = useState(false)

  const loadView = useCallback(async () => {
    setError(null)
    try {
      const j = await (await fetch(API, { cache: 'no-store' })).json()
      if (!j.success) throw new Error(j.error ?? 'Could not load the settings')
      setView(j.data)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the settings') }
  }, [])

  const loadLog = useCallback(async (before?: string) => {
    setLogBusy(true); setLogError(null)
    try {
      const j = await (await fetch(`${API}?log=1${before ? `&before=${encodeURIComponent(before)}` : ''}`, { cache: 'no-store' })).json()
      if (!j.success) throw new Error(j.error ?? 'Could not load the history')
      setLog(cur => (before && cur ? [...cur, ...j.data.entries] : j.data.entries))
      setLogNext(j.data.next)
    } catch (e) { setLogError(e instanceof Error ? e.message : 'Could not load the history') } finally { setLogBusy(false) }
  }, [])

  useEffect(() => { void loadView(); void loadLog() }, [loadView, loadLog])

  // ── draft ──
  const values = useMemo<RuleValues>(() => ({ ...DEFAULT_RULE_VALUES, ...view?.values, ...draft.values }), [view, draft.values])
  const removed = useMemo(() => new Set(draft.remove.map(listedHotelKey)), [draft.remove])
  const pending = useMemo<SettingChange[]>(() => {
    if (!view) return []
    const out: SettingChange[] = RULES.flatMap(r =>
      r.id in draft.values && draft.values[r.id] !== view.values[r.id]
        ? [{ id: r.id, label: r.label, from: view.values[r.id], to: draft.values[r.id] }] : [])
    if (draft.add.length || draft.remove.length) {
      out.push({ id: 'hotels', label: 'Hotels without SIC transfers', added: draft.add, removed: draft.remove.map(hotel => ({ hotel, note: '' })) })
    }
    const { types } = draft
    if (types.add.length || types.edit.length || types.remove.length) {
      const byId = new Map(view.serviceTypes.map(t => [t.id, t]))
      out.push({
        id: 'serviceTypes', label: 'Service Type dropdown',
        types: {
          added: types.add,
          removed: types.remove.flatMap(id => byId.get(id) ?? []),
          edited: types.edit.flatMap(e => { const from = byId.get(e.id); return from ? [{ from, to: e }] : [] }),
        },
      })
    }
    return out
  }, [view, draft])
  const dirty = pending.length > 0
  const canManage = !!view?.canManage

  const requestClose = useCallback(() => { if (dirty) setAskClose(true); else onClose() }, [dirty, onClose])

  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true))
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { cancelAnimationFrame(id); document.body.style.overflow = prev }
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])
  useEffect(() => { if (!dirty) setAskClose(false) }, [dirty])

  const setValue = (id: string, v: boolean | number) => setDraft(d => {
    const next = { ...d.values, [id]: v }
    if (view && view.values[id] === v) delete next[id]
    return { ...d, values: next }
  })
  const addHotel = (hotel: string, why: string) => {
    const name = hotel.replace(/\s+/g, ' ').trim()
    const key = listedHotelKey(name)
    if (!key) { toast.error('Type the hotel’s name'); return false }
    if (removed.has(key)) { setDraft(d => ({ ...d, remove: d.remove.filter(h => listedHotelKey(h) !== key) })); return true }
    if ([...(view?.hotels ?? []), ...draft.add].some(h => listedHotelKey(h.hotel) === key)) { toast.info(`${name} is already listed`); return false }
    setDraft(d => ({ ...d, add: [...d.add, { hotel: name, note: why.trim() }] }))
    return true
  }
  const removeHotel = (hotel: string) => setDraft(d => {
    const key = listedHotelKey(hotel)
    if (d.add.some(h => listedHotelKey(h.hotel) === key)) return { ...d, add: d.add.filter(h => listedHotelKey(h.hotel) !== key) }
    return d.remove.some(h => listedHotelKey(h) === key) ? d : { ...d, remove: [...d.remove, hotel] }
  })

  /** Old values of a log entry → the draft. Nothing is saved until Save. */
  function undo(entry: SettingLogEntry) {
    if (!view) return
    const next: Draft = { values: {}, add: [], remove: [], types: { add: [], edit: [], remove: [] } }
    const typeNow = (name: string) => view.serviceTypes.find(t => typeKey(t.name) === typeKey(name))
    const have = new Set(view.hotels.map(h => listedHotelKey(h.hotel)))
    for (const c of entry.changes) {
      if ('added' in c) {
        next.remove.push(...c.added.filter(h => have.has(listedHotelKey(h.hotel))).map(h => h.hotel))
        next.add.push(...c.removed.filter(h => !have.has(listedHotelKey(h.hotel))))
      } else if ('types' in c) {
        next.types.remove.push(...c.types.added.flatMap(t => typeNow(t.name)?.id ?? []))
        next.types.add.push(...c.types.removed.filter(t => !typeNow(t.name)))
        for (const e of c.types.edited) {
          const cur = typeNow(e.to.name)
          if (cur) next.types.edit.push({ ...e.from, id: cur.id, was: cur.name })
        }
      } else if ('from' in c && RULE_BY_ID.has(c.id) && view.values[c.id] !== c.from) next.values[c.id] = c.from
    }
    if (!Object.keys(next.values).length && !next.add.length && !next.remove.length
      && !next.types.add.length && !next.types.edit.length && !next.types.remove.length) {
      toast.info('Already back to how it was before that change')
      return
    }
    setDraft(next)
    setNote(`Undo of ${entry.by}’s change, ${when(entry.at)}`)
    setTab(entry.changes.every(c => c.id === 'serviceTypes') ? 'types' : 'rules')
    toast.info('Old values loaded. Check them, then Save.')
  }

  async function save() {
    if (!view || !dirty || saving) return
    setSaving(true)
    try {
      const res = await fetch(API, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          values: draft.values,
          base: Object.fromEntries(Object.keys(draft.values).map(id => [id, view.values[id]])),
          addHotels: draft.add, removeHotels: draft.remove, serviceTypes: draft.types, note, bookingRef,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.success) {
        toast.error(j.error || 'Could not save. Nothing was changed.')
        if (res.status === 409) {
          // The list moved under this draft: its type edits no longer point at what is stored.
          setDraft(d => ({ ...d, types: { ...d.types, edit: [], remove: [] } }))
          void loadView()
        }
        return
      }
      setView(j.data); setDraft(EMPTY); setNote('')
      toast.success('Agenda settings saved', { description: pending.every(c => c.id === 'serviceTypes')
        ? 'The Service Type dropdown is updated. Saved agendas are unchanged.'
        : 'Used for agendas generated from now on. Saved agendas are unchanged.' })
      onSaved()
      void loadLog()
    } catch { toast.error('Could not reach the server. Nothing was changed.') } finally { setSaving(false) }
  }

  // ── what is listed ──
  const isChanged = (id: string) => values[id] !== DEFAULT_RULE_VALUES[id]
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const visible = RULES.filter(r =>
    (!changedOnly || isChanged(r.id)) &&
    words.every(w => `${r.label} ${r.about} ${SCOPE_TEXT[r.scope]}`.toLowerCase().includes(w)))
  const switches = RULES.filter(r => r.type === 'switch')
  const onCount = switches.filter(r => values[r.id] === true).length
  const changedCount = RULES.filter(r => isChanged(r.id)).length
  const last = log?.[0]

  return createPortal(
    <div className="fixed inset-0 z-[90]" role="dialog" aria-modal="true" aria-label="Agenda settings">
      <div className={`absolute inset-0 bg-slate-900/30 backdrop-blur-[2px] transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'}`} onClick={requestClose} />
      <aside className={`absolute inset-y-0 right-0 flex w-full max-w-[600px] flex-col bg-slate-50 shadow-2xl transition-transform duration-300 ease-out ${shown ? 'translate-x-0' : 'translate-x-full'}`}>
        {/* Header */}
        <header className="border-b border-slate-200 bg-white px-5 pt-4">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white"><Settings className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1">
              <h3 className="text-[15px] font-semibold text-slate-900">Agenda settings</h3>
              <p className="text-[12px] text-slate-500">Used for every booking. Lines already on a saved agenda are never changed.</p>
            </div>
            <button type="button" onClick={requestClose} title="Close (Esc)" aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
          </div>
          {view && (
            <dl className="mt-3 grid grid-cols-3 divide-x divide-slate-200 rounded-lg border border-slate-200 text-[12px]">
              <div className="px-3 py-2"><dt className="text-slate-500">Rules on</dt><dd className="font-semibold text-slate-900">{onCount} of {switches.length}</dd></div>
              <div className="px-3 py-2"><dt className="text-slate-500">Changed from default</dt><dd className="font-semibold text-slate-900">{changedCount || 'None'}</dd></div>
              <div className="min-w-0 px-3 py-2"><dt className="text-slate-500">Last change</dt>
                <dd className="truncate font-semibold text-slate-900" title={last ? `${last.by}, ${when(last.at)}` : undefined}>{last ? last.by : log ? 'None yet' : '…'}</dd></div>
            </dl>
          )}
          <div className="mt-3 flex gap-5" role="tablist">
            {([['rules', 'Rules', Settings], ['types', 'Service types', Tags], ['history', 'History', History]] as const).map(([id, text, Icon]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={`-mb-px flex items-center gap-1.5 border-b-2 pb-2 text-[13px] font-semibold ${tab === id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                <Icon className="h-3.5 w-3.5" /> {text}
              </button>
            ))}
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === 'history' ? (
            <HistoryList log={log} error={logError} busy={logBusy} next={logNext} canManage={canManage} onMore={() => logNext && void loadLog(logNext)} onUndo={undo} />
          ) : error ? (
            <div className="rounded-lg bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">{error} <button type="button" onClick={() => void loadView()} className="font-semibold underline">Try again</button></div>
          ) : !view ? (
            <div className="space-y-3">{[0, 1, 2, 3, 4].map(i => <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-100" />)}</div>
          ) : tab === 'types' ? (
            <>
              {!canManage && (
                <p className="mb-4 flex items-center gap-2 text-[12px] text-slate-600"><Lock className="h-3.5 w-3.5" /> You can view this list. Only admins can change it.</p>
              )}
              <ServiceTypesTab view={view} ops={draft.types} disabled={!canManage || saving} onChange={types => setDraft(d => ({ ...d, types }))} />
            </>
          ) : (
            <div className="space-y-6">
              <div className="flex items-center gap-2">
                <label className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a rule" aria-label="Find a rule"
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-[12.5px] focus:border-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                </label>
                <button type="button" aria-pressed={changedOnly} onClick={() => setChangedOnly(v => !v)}
                  className={`h-8 rounded-lg border px-2.5 text-[12px] font-semibold ${changedOnly ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'}`}>
                  Changed only
                </button>
              </div>
              {!canManage && (
                <p className="flex items-center gap-2 text-[12px] text-slate-600"><Lock className="h-3.5 w-3.5" /> You can view these settings. Only admins can change them.</p>
              )}
              {RULE_GROUPS.map(g => {
                const rules = visible.filter(r => r.group === g.id)
                if (!rules.length) return null
                const Icon = GROUP_ICON[g.id]
                return (
                  <section key={g.id}>
                    <h4 className="flex items-center gap-2 text-[13px] font-semibold text-slate-900"><Icon className="h-4 w-4 text-indigo-600" /> {g.title}</h4>
                    <p className="mb-2 text-[12px] text-slate-500">{g.hint}</p>
                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                      {rules.map(r => (
                        <RuleRow key={r.id} rule={r} values={values} saved={view.values[r.id]} disabled={!canManage || saving} onChange={v => setValue(r.id, v)}>
                          {r.id === 'noSicHotels' && (
                            <HotelList on={values.noSicHotels === true} view={view} draft={draft} removed={removed} bookingHotels={hotels}
                              disabled={!canManage || saving} onAdd={addHotel} onRemove={removeHotel} />
                          )}
                        </RuleRow>
                      ))}
                    </div>
                  </section>
                )
              })}
              {!visible.length && <p className="py-10 text-center text-[13px] text-slate-500">{words.length ? 'No rule matches that search.' : 'Every rule is at its default.'}</p>}
              <p className="flex items-start gap-2 text-[12px] text-slate-500">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>Automatic agenda building is <b className="text-slate-700">{view.autoGenerate ? 'ON' : 'OFF'}</b>. That switch needs a password, so it stays in Settings with the airport exceptions and the SIC pickup time list.</span>
              </p>
            </div>
          )}
        </div>

        {/* Draft → Save */}
        {dirty && (
          <footer className="border-t border-slate-200 bg-white px-5 py-3 shadow-[0_-8px_20px_-12px_rgba(15,23,42,0.25)]">
            <p className="mb-1.5 text-[12px] font-semibold text-slate-900">{askClose ? 'Close without saving these changes?' : 'Not saved yet'}</p>
            <div className="max-h-32 space-y-1 overflow-y-auto"><ChangeLines changes={pending} /></div>
            <div className="mt-2.5 flex items-center gap-2">
              {askClose ? (
                <>
                  <span className="flex-1" />
                  <button type="button" onClick={() => setAskClose(false)} className="btn btn-secondary btn-sm">Keep editing</button>
                  <button type="button" onClick={onClose} className="btn btn-sm bg-rose-600 text-white hover:bg-rose-700">Discard and close</button>
                </>
              ) : (
                <>
                  <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="Reason (kept in the history)" aria-label="Reason for the change"
                    className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 text-[12.5px] focus:border-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-100" />
                  <button type="button" onClick={() => { setDraft(EMPTY); setNote('') }} disabled={saving} className="btn btn-secondary btn-sm">Discard</button>
                  <button type="button" onClick={() => void save()} disabled={saving} className="btn btn-primary btn-sm flex items-center gap-1.5">
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Save
                  </button>
                </>
              )}
            </div>
          </footer>
        )}
      </aside>
    </div>,
    document.body,
  )
}

// ─── one rule ────────────────────────────────────────────────────────────────

function RuleRow({ rule, values, saved, disabled, onChange, children }: {
  rule: AgendaRule
  values: RuleValues
  saved: boolean | number
  disabled: boolean
  onChange: (v: boolean | number) => void
  children?: React.ReactNode
}) {
  const value = values[rule.id]
  const def = rule.default
  const parent = rule.needs ? RULE_BY_ID.get(rule.needs) : undefined
  const idle = !!parent && values[parent.id] !== true
  const unsaved = value !== saved
  return (
    <div className={`px-4 py-3 ${unsaved ? 'bg-indigo-50/60' : ''} ${rule.needs ? 'pl-8' : ''}`}>
      <div className="flex items-start gap-4">
        <div className={`min-w-0 flex-1 ${idle ? 'opacity-60' : ''}`}>
          <p className="text-[13px] font-semibold text-slate-900">
            {rule.label}
            {rule.id === 'noSicHotels' && <span className="ml-1.5 rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">New</span>}
            {SCOPE_TEXT[rule.scope] && <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600">{SCOPE_TEXT[rule.scope]}</span>}
          </p>
          <p className="mt-0.5 text-[12px] leading-snug text-slate-500">{rule.about}</p>
          {idle && <p className="mt-1 text-[11.5px] text-slate-600">Does nothing while “{parent!.label}” is off.</p>}
          {rule.caution && value !== def && (
            <p className="mt-1.5 flex items-start gap-1.5 text-[11.5px] text-amber-800"><TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" /> {rule.caution}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {rule.type === 'switch' ? (
            <button type="button" role="switch" aria-checked={value === true} aria-label={rule.label} disabled={disabled} onClick={() => onChange(value !== true)}
              className={`relative h-6 w-11 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${value === true ? 'bg-emerald-600' : 'bg-slate-300'}`}>
              <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${value === true ? 'translate-x-5' : ''}`} />
            </button>
          ) : (
            <div className="flex items-center rounded-lg border border-slate-200 bg-white">
              <button type="button" aria-label={`Less: ${rule.label}`} disabled={disabled || Number(value) <= rule.min} onClick={() => onChange(Math.max(rule.min, Number(value) - 15))}
                className="flex h-7 w-7 items-center justify-center text-slate-500 hover:text-slate-900 disabled:opacity-30"><Minus className="h-3.5 w-3.5" /></button>
              <span className="w-20 text-center text-[12.5px] font-semibold tabular-nums text-slate-900" aria-live="polite">{valueText(rule.id, value)}</span>
              <button type="button" aria-label={`More: ${rule.label}`} disabled={disabled || Number(value) >= rule.max} onClick={() => onChange(Math.min(rule.max, Number(value) + 15))}
                className="flex h-7 w-7 items-center justify-center text-slate-500 hover:text-slate-900 disabled:opacity-30"><Plus className="h-3.5 w-3.5" /></button>
            </div>
          )}
          {value === def ? (
            <span className="text-[11px] text-slate-500">Default</span>
          ) : disabled ? (
            <span className="text-[11px] text-slate-600">Default: {valueText(rule.id, def)}</span>
          ) : (
            <button type="button" onClick={() => onChange(def)} title="Put the default back" className="flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:underline">
              <RotateCcw className="h-3 w-3" /> Default: {valueText(rule.id, def)}
            </button>
          )}
        </div>
      </div>
      {children}
    </div>
  )
}

// ─── hotels without SIC ──────────────────────────────────────────────────────

function HotelList({ on, view, draft, removed, bookingHotels, disabled, onAdd, onRemove }: {
  on: boolean
  view: AgendaSettingsView
  draft: Draft
  removed: Set<string>
  bookingHotels: string[]
  disabled: boolean
  onAdd: (hotel: string, note: string) => boolean
  onRemove: (hotel: string) => void
}) {
  const [name, setName] = useState('')
  const [why, setWhy] = useState('')
  const now = [
    ...view.hotels.filter(h => !removed.has(listedHotelKey(h.hotel))),
    ...draft.add.map(h => ({ ...h, by: '', at: '' })),
  ]
  const here = Array.from(new Set(bookingHotels.filter(h => listedHotelKey(h))))
  const matched = here.filter(h => listedHotelFor(h, now))
  const suggest = here.filter(h => !listedHotelFor(h, now))

  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-[12px] font-semibold text-slate-800">Hotels without SIC transfers{now.length ? ` (${now.length})` : ''}</p>
      {now.length ? (
        <ul className="mt-2 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
          {now.map(h => (
            <li key={listedHotelKey(h.hotel)} title={h.by ? `Added by ${h.by}, ${when(h.at)}` : 'Not saved yet'}
              className={`inline-flex max-w-full items-center gap-1.5 rounded-md border bg-white py-1 pl-2 pr-1 text-[12px] text-slate-800 ${h.by ? 'border-slate-200' : 'border-dashed border-indigo-400'}`}>
              <Ban className="h-3 w-3 shrink-0 text-rose-600" />
              <span className="truncate">{h.hotel}{h.note && <span className="text-slate-500">: {h.note}</span>}</span>
              {!disabled && <button type="button" onClick={() => onRemove(h.hotel)} aria-label={`Remove ${h.hotel}`} className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600"><X className="h-3 w-3" /></button>}
            </li>
          ))}
        </ul>
      ) : <p className="mt-1 text-[12px] text-slate-500">No hotel listed, so SIC is offered everywhere.</p>}

      {!disabled && (
        <form className="mt-2.5 flex gap-1.5" onSubmit={e => { e.preventDefault(); if (onAdd(name, why)) { setName(''); setWhy('') } }}>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder="Hotel name" aria-label="Hotel name" className="h-8 min-w-0 flex-[3] rounded-lg border border-slate-200 bg-white px-2.5 text-[12.5px] focus:border-indigo-300 focus:outline-none" />
          <input value={why} onChange={e => setWhy(e.target.value)} maxLength={120} placeholder="Why (optional)" aria-label="Why" className="h-8 min-w-0 flex-[2] rounded-lg border border-slate-200 bg-white px-2.5 text-[12.5px] focus:border-indigo-300 focus:outline-none" />
          <button type="submit" className="btn btn-secondary btn-sm h-8">Add</button>
        </form>
      )}
      {!disabled && suggest.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="text-slate-500">On this booking:</span>
          {suggest.map(h => (
            <button key={h} type="button" onClick={() => onAdd(h, '')} className="inline-flex max-w-full items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-slate-700 hover:border-indigo-300 hover:text-indigo-700">
              <Plus className="h-3 w-3 shrink-0" /> <span className="truncate">{h}</span>
            </button>
          ))}
        </div>
      )}
      {matched.length > 0 && (
        <p className="mt-2 text-[12px] text-slate-700">{on && view.values.noSicHotels === true && !draft.add.length ? 'SIC is hidden on this booking at' : 'Once on and saved, SIC is hidden on this booking at'} <b>{matched.join(', ')}</b>.</p>
      )}
      {on !== now.length > 0 && (
        <p className="mt-2 text-[12px] text-amber-800">{on ? 'Add at least one hotel. Until then nothing is hidden.' : 'The rule is off, so these hotels still offer SIC.'}</p>
      )}
    </div>
  )
}

// ─── changes and history ─────────────────────────────────────────────────────

function ChangeLines({ changes }: { changes: SettingChange[] }) {
  return (
    <>
      {changes.map((c, i) => 'added' in c ? (
        <div key={i} className="text-[12px] text-slate-700">
          {c.label}
          {c.added.map(h => <span key={`a${h.hotel}`} className="block pl-3 text-emerald-800">Added {h.hotel}{h.note && `: ${h.note}`}</span>)}
          {c.removed.map(h => <span key={`r${h.hotel}`} className="block pl-3 text-rose-700">Removed {h.hotel}</span>)}
        </div>
      ) : 'types' in c ? (
        <div key={i} className="text-[12px] text-slate-700">
          {c.label}
          {c.types.added.map(t => <span key={`a${t.name}`} className="block pl-3 text-emerald-800">Added {t.name}</span>)}
          {c.types.edited.map(e => <span key={`e${e.from.name}`} className="block pl-3 text-slate-900">{e.from.name !== e.to.name ? `Renamed ${e.from.name} → ${e.to.name}` : `New look for ${e.to.name}`}</span>)}
          {c.types.removed.map(t => <span key={`r${t.name}`} className="block pl-3 text-rose-700">Removed {t.name}</span>)}
        </div>
      ) : 'text' in c ? (
        <p key={i} className="text-[12px] text-slate-700">{c.label}: <b className="text-slate-900">{c.text}</b></p>
      ) : (
        <p key={i} className="flex items-baseline justify-between gap-3 text-[12px] text-slate-700">
          <span>{c.label}</span>
          <span className="shrink-0 tabular-nums"><span className="text-slate-500">{valueText(c.id, c.from)}</span> → <b className="text-slate-900">{valueText(c.id, c.to)}</b></span>
        </p>
      ))}
    </>
  )
}

function HistoryList({ log, error, busy, next, canManage, onMore, onUndo }: {
  log: SettingLogEntry[] | null
  error: string | null
  busy: boolean
  next: string | null
  canManage: boolean
  onMore: () => void
  onUndo: (e: SettingLogEntry) => void
}) {
  if (error) return <p className="rounded-lg bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">{error}</p>
  if (!log) return <div className="space-y-3">{[0, 1, 2].map(i => <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-100" />)}</div>
  if (!log.length) {
    return (
      <div className="py-16 text-center">
        <p className="text-[13px] font-medium text-slate-700">No changes yet</p>
        <p className="mt-1 text-[12px] text-slate-500">Each change is recorded here with who made it, when, and the old and new value.</p>
      </div>
    )
  }
  return (
    <>
      <ol className="space-y-3">
        {log.map(e => {
          const undoable = canManage && e.changes.some(c => !('text' in c))
          return (
            <li key={e.id} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div className="mb-2 flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[12px] font-semibold text-indigo-800" aria-hidden>
                  {e.by.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-slate-900">{e.by}</p>
                  <p className="text-[11.5px] text-slate-500">{when(e.at)}, {e.source === 'settings' ? 'on the Settings page' : e.bookingRef ? `from ${e.bookingRef}’s agenda` : 'from an agenda'}</p>
                </div>
                {undoable && (
                  <button type="button" onClick={() => onUndo(e)} title="Load the old values, then Save" className="flex items-center gap-1 text-[12px] font-medium text-indigo-700 hover:underline"><Undo2 className="h-3.5 w-3.5" /> Undo</button>
                )}
              </div>
              <div className="space-y-1"><ChangeLines changes={e.changes} /></div>
              {e.note && <p className="mt-2 text-[12px] text-slate-600">Reason: {e.note}</p>}
            </li>
          )
        })}
      </ol>
      {next && (
        <button type="button" onClick={onMore} disabled={busy} className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white py-2 text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60">
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Load older
        </button>
      )}
    </>
  )
}
