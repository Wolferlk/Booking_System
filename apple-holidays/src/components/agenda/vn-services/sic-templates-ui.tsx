'use client'

/**
 * SIC templates inside the service editor:
 *   SicTemplatePicker — best matches for this movement as cards; one click fills
 *                       the SIC service (operator, includes, times, pickup,
 *                       itinerary, per-pax rates → cost).
 *   SaveTemplateBox   — save what was typed as a new template, or update the
 *                       one it came from. Runs after the service is saved.
 *   MultiChips        — several chips on at once ("Transport, Lunch, Day cruise").
 */
import { useEffect, useMemo, useState } from 'react'
import { BookmarkPlus, Check, Clock, Layers, Loader2, RefreshCw, Search, Sparkles, Star, Store, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { to12h } from '@/lib/clock-time'
import { formatMoney, joinMulti, splitMulti, type MovementContext } from '@/lib/vn-services/shared'
import { rankTemplates, type SicTemplate } from '@/lib/vn-services/sic-templates-shared'

// ── Data ─────────────────────────────────────────────────────────────────────

let cache: { at: number; list: SicTemplate[] } | null = null
const listeners = new Set<(l: SicTemplate[]) => void>()

export async function loadSicTemplates(fresh = false): Promise<SicTemplate[]> {
  if (!fresh && cache && Date.now() - cache.at < 60_000) return cache.list
  const res = await fetch('/api/vn-suppliers/sic-templates')
  const json = await res.json().catch(() => null)
  const list: SicTemplate[] = json?.success && Array.isArray(json.data?.templates) ? json.data.templates : []
  cache = { at: Date.now(), list }
  listeners.forEach(fn => fn(list))
  return list
}

/** Forget the cached list (after a save on the settings tab). */
export function invalidateSicTemplates() { cache = null }

export function useSicTemplates(enabled = true) {
  const [list, setList] = useState<SicTemplate[]>(cache?.list ?? [])
  const [loading, setLoading] = useState(!cache)
  useEffect(() => {
    if (!enabled) return
    let live = true
    listeners.add(setList)
    loadSicTemplates().then(l => { if (live) setList(l) }).catch(() => undefined).finally(() => { if (live) setLoading(false) })
    return () => { live = false; listeners.delete(setList) }
  }, [enabled])
  return { list, loading, reload: () => loadSicTemplates(true) }
}

/** Save a template from the editor. Returns the saved template or null (toast shown by caller). */
export async function saveSicTemplate(body: Record<string, unknown>, id?: string | null): Promise<{ ok: true; template: SicTemplate } | { ok: false; error: string }> {
  const res = await fetch('/api/vn-suppliers/sic-templates', {
    method: id ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(id ? { ...body, id } : body),
  })
  const json = await res.json().catch(() => null)
  if (!json?.success) return { ok: false, error: json?.error || 'Could not save the template' }
  void loadSicTemplates(true)
  return { ok: true, template: json.data }
}

export function markTemplateUsed(id: string) {
  void fetch('/api/vn-suppliers/sic-templates', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, use: true }),
  }).catch(() => undefined)
}

// ── Multi chips ──────────────────────────────────────────────────────────────

export function MultiChips({ options, value, onChange, disabled }: {
  options: string[]; value: string | null; onChange: (v: string | null) => void; disabled?: boolean
}) {
  const on = splitMulti(value)
  const extra = on.filter(v => !options.includes(v))
  return (
    <div className="flex flex-wrap gap-1.5">
      {[...options, ...extra].map(o => {
        const active = on.includes(o)
        return (
          <button key={o} type="button" disabled={disabled}
            onClick={() => onChange(joinMulti(active ? on.filter(x => x !== o) : [...on, o]))}
            className={cn('rounded-full border px-2.5 py-1 text-xs font-medium transition-all',
              active ? 'border-fuchsia-300 bg-fuchsia-50 text-fuchsia-700 shadow-sm' : 'border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50')}>
            {active && <Check className="-ml-0.5 mr-1 inline h-3 w-3" />}{o}
          </button>
        )
      })}
    </div>
  )
}

// ── Picker ───────────────────────────────────────────────────────────────────

export function SicTemplatePicker({ movement, appliedId, onApply, disabled }: {
  movement: MovementContext | null
  appliedId: string | null
  onApply: (t: SicTemplate) => void
  disabled?: boolean
}) {
  const { list, loading } = useSicTemplates()
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const ranked = useMemo(() => rankTemplates(list, movement, q), [list, movement, q])
  const shown = all || q ? ranked : ranked.slice(0, 4)
  const best = ranked[0]?.score >= 40 ? ranked[0] : null

  return (
    <section className="overflow-hidden rounded-xl border border-fuchsia-200 bg-gradient-to-br from-fuchsia-50 via-white to-violet-50 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <h4 className="flex items-center gap-2 text-xs font-bold text-fuchsia-800">
          <Layers className="h-3.5 w-3.5" /> SIC templates
          {list.length > 0 && <span className="rounded-full bg-fuchsia-100 px-1.5 py-px text-[10px] font-semibold text-fuchsia-700">{list.filter(t => t.isActive).length}</span>}
        </h4>
        {best && best.id !== appliedId && (
          <span className="flex items-center gap-1 rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-semibold text-white">
            <Sparkles className="h-3 w-3" /> Best match: {best.name}
          </span>
        )}
        <div className="relative ml-auto w-full sm:w-56">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search templates…"
            className="w-full rounded-lg border border-fuchsia-200 bg-white py-1.5 pl-8 pr-2 text-xs focus:border-fuchsia-400 focus:outline-none focus:ring-2 focus:ring-fuchsia-100" />
        </div>
      </div>
      <div className="p-3">
        {loading && !list.length ? (
          <p className="flex items-center gap-2 px-1 py-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading templates…</p>
        ) : !ranked.length ? (
          <p className="rounded-lg border border-dashed border-fuchsia-200 bg-white/60 px-3 py-2.5 text-xs text-slate-500">
            {q ? 'No template matches.' : 'No SIC templates yet.'} Fill the tour below and tick <b>Save as SIC template</b> — next time it is one click.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {shown.map(t => {
              const applied = t.id === appliedId
              return (
                <button key={t.id} type="button" disabled={disabled} onClick={() => onApply(t)}
                  className={cn('group relative flex flex-col gap-1 rounded-xl border bg-white p-2.5 text-left transition-all hover:-translate-y-0.5 hover:shadow-md',
                    applied ? 'border-fuchsia-400 ring-2 ring-fuchsia-200' : 'border-slate-200 hover:border-fuchsia-300')}>
                  <span className="flex items-start gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-bold text-slate-800">{t.name}</span>
                      <span className="flex items-center gap-1 truncate text-[11px] text-slate-500">
                        <Store className="h-3 w-3 flex-shrink-0" />{t.providerName || 'No operator set'}{t.city ? ` · ${t.city}` : ''}
                      </span>
                    </span>
                    {applied
                      ? <span className="flex items-center gap-0.5 rounded-full bg-fuchsia-600 px-1.5 py-px text-[10px] font-bold text-white"><Check className="h-3 w-3" />Applied</span>
                      : t.score >= 40 && <span className="flex items-center gap-0.5 rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-bold text-violet-700"><Star className="h-3 w-3" />{t.score}%</span>}
                  </span>
                  {t.includes.length > 0 && (
                    <span className="flex flex-wrap gap-1">
                      {t.includes.slice(0, 5).map(i => <span key={i} className="rounded bg-fuchsia-50 px-1.5 py-px text-[10px] font-medium text-fuchsia-700">{i}</span>)}
                      {t.includes.length > 5 && <span className="text-[10px] text-slate-400">+{t.includes.length - 5}</span>}
                    </span>
                  )}
                  <span className="flex flex-wrap items-center gap-x-2.5 text-[10.5px] text-slate-500">
                    {t.timeFrom && <span className="flex items-center gap-0.5"><Clock className="h-3 w-3" />{to12h(t.timeFrom)}{t.timeTo ? `–${to12h(t.timeTo)}` : ''}</span>}
                    {(t.rateAdult !== null || t.rateChild !== null) && (
                      <span className="flex items-center gap-0.5 font-semibold text-emerald-700">
                        <Users className="h-3 w-3" />{formatMoney(t.rateAdult, t.currency)}{t.rateChild !== null ? ` / ch ${formatMoney(t.rateChild, t.currency)}` : ''}
                      </span>
                    )}
                    {t.uses > 0 && <span className="ml-auto text-slate-400">used {t.uses}×</span>}
                  </span>
                </button>
              )
            })}
          </div>
        )}
        {!q && ranked.length > 4 && (
          <button type="button" onClick={() => setAll(a => !a)} className="mt-2 text-[11px] font-semibold text-fuchsia-700 hover:underline">
            {all ? 'Show fewer' : `Show all ${ranked.length}`}
          </button>
        )}
      </div>
    </section>
  )
}

// ── Save as template ─────────────────────────────────────────────────────────

export interface SaveTemplateChoice {
  on: boolean
  name: string
  /** 'new' = a new template; 'update' = overwrite the applied one. */
  mode: 'new' | 'update'
}

export function SaveTemplateBox({ value, onChange, applied, disabled }: {
  value: SaveTemplateChoice
  onChange: (v: SaveTemplateChoice) => void
  applied: SicTemplate | null
  disabled?: boolean
}) {
  return (
    <div className={cn('rounded-xl border p-3 transition-colors', value.on ? 'border-fuchsia-300 bg-fuchsia-50/60' : 'border-dashed border-slate-200 bg-white')}>
      <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
        <input type="checkbox" checked={value.on} disabled={disabled} onChange={e => onChange({ ...value, on: e.target.checked })}
          className="h-4 w-4 rounded border-slate-300 text-fuchsia-600 focus:ring-fuchsia-500" />
        <BookmarkPlus className="h-4 w-4 text-fuchsia-600" />
        {applied ? 'Save changes to a template' : 'Save as SIC template'}
        <span className="ml-auto text-[10px] font-normal text-slate-400">reuse it on the next booking in one click</span>
      </label>
      {value.on && (
        <div className="mt-2.5 space-y-2 pl-6">
          {applied && (
            <div className="flex flex-wrap gap-1.5">
              {(['update', 'new'] as const).map(m => (
                <button key={m} type="button" disabled={disabled} onClick={() => onChange({ ...value, mode: m, name: m === 'update' ? applied.name : value.name })}
                  className={cn('flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium',
                    value.mode === m ? 'border-fuchsia-300 bg-white text-fuchsia-700 shadow-sm' : 'border-slate-200 text-slate-600 hover:bg-white')}>
                  {m === 'update' ? <><RefreshCw className="h-3 w-3" />Update “{applied.name}”</> : <><BookmarkPlus className="h-3 w-3" />Save as a new template</>}
                </button>
              ))}
            </div>
          )}
          <input value={value.name} disabled={disabled} onChange={e => onChange({ ...value, name: e.target.value })}
            placeholder="Template name — e.g. Vung Tau full day · VN Lotus"
            className="w-full rounded-lg border border-fuchsia-200 bg-white px-3 py-2 text-sm focus:border-fuchsia-400 focus:outline-none focus:ring-2 focus:ring-fuchsia-100" />
          <p className="text-[10.5px] text-slate-500">Saves the operator, contacts, includes, times, pickup / drop, itinerary, guide and per-pax rates — not the guests or dates.</p>
        </div>
      )}
    </div>
  )
}
