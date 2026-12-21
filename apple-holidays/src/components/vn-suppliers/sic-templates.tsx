'use client'

/**
 * VN Suppliers → SIC Templates. The desk's saved seat-in-coach tours: operator,
 * what is included (coach, meals, day cruise, tickets, guide), the pickup
 * window, itinerary and per-pax rates. The service editor offers them on any
 * SIC movement (best match first); "Save as SIC template" in the editor adds
 * new ones from a manual assignment.
 */
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import {
  BookmarkPlus, Check, Clock, Copy, Layers, Loader2, MapPin, Pencil, Plus, Search, Store, Trash2, TrendingUp, Users, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { to12h } from '@/lib/clock-time'
import { TimeInput } from '@/components/ui/time-input'
import { CURRENCIES, KIND_CONFIG, SIC_GUIDE_LANGS, SIC_INCLUDES, formatMoney, joinMulti, type VnSupplierRow } from '@/lib/vn-services/shared'
import type { SicTemplate } from '@/lib/vn-services/sic-templates-shared'
import { MultiChips, invalidateSicTemplates, saveSicTemplate } from '@/components/agenda/vn-services/sic-templates-ui'

const inputCls = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-fuchsia-400 focus:outline-none focus:ring-2 focus:ring-fuchsia-100 disabled:bg-slate-50'

interface Draft {
  id: string | null
  name: string; title: string; city: string; keywords: string
  providerName: string; supplierId: string | null; contactName: string; contactPhone: string; contactEmail: string
  includes: string | null; timeFrom: string; timeTo: string
  pickupPoint: string; dropPoint: string; itinerary: string; guideLanguage: string | null
  rateAdult: string; rateChild: string; currency: string; notes: string; isActive: boolean
}

const blank: Draft = {
  id: null, name: '', title: '', city: '', keywords: '', providerName: '', supplierId: null, contactName: '', contactPhone: '', contactEmail: '',
  includes: 'Transport, Lunch', timeFrom: '', timeTo: '', pickupPoint: '', dropPoint: '', itinerary: '', guideLanguage: 'English',
  rateAdult: '', rateChild: '', currency: 'VND', notes: '', isActive: true,
}

const toDraft = (t: SicTemplate, copy = false): Draft => ({
  id: copy ? null : t.id,
  name: copy ? `${t.name} (copy)` : t.name, title: t.title, city: t.city ?? '', keywords: t.keywords ?? '',
  providerName: t.providerName ?? '', supplierId: t.supplierId, contactName: t.contactName ?? '', contactPhone: t.contactPhone ?? '', contactEmail: t.contactEmail ?? '',
  includes: joinMulti(t.includes), timeFrom: t.timeFrom ?? '', timeTo: t.timeTo ?? '',
  pickupPoint: t.pickupPoint ?? '', dropPoint: t.dropPoint ?? '', itinerary: t.itinerary ?? '', guideLanguage: t.guideLanguage,
  rateAdult: t.rateAdult === null ? '' : String(t.rateAdult), rateChild: t.rateChild === null ? '' : String(t.rateChild),
  currency: t.currency, notes: t.notes ?? '', isActive: t.isActive,
})

function Label({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="mb-1 flex items-center justify-between gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{children}</span>
      {hint && <span className="text-[10px] text-slate-400">{hint}</span>}
    </div>
  )
}

export default function SicTemplates() {
  const [list, setList] = useState<SicTemplate[]>([])
  const [canEdit, setCanEdit] = useState(false)
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [city, setCity] = useState<string | null>(null)
  const [showRetired, setShowRetired] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    try {
      const j = await fetch('/api/vn-suppliers/sic-templates').then(r => r.json())
      if (j.success) { setList(j.data.templates); setCanEdit(!!j.data.canEdit) } else toast.error(j.error || 'Could not load templates')
    } catch { toast.error('Could not load templates') } finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  const cities = useMemo(() => Array.from(new Set(list.map(t => t.city).filter((c): c is string => !!c))).sort(), [list])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return list
      .filter(t => showRetired || t.isActive)
      .filter(t => !city || t.city === city)
      .filter(t => !s || `${t.name} ${t.title} ${t.providerName ?? ''} ${t.city ?? ''} ${t.keywords ?? ''} ${t.includes.join(' ')}`.toLowerCase().includes(s))
      .sort((a, b) => Number(b.isActive) - Number(a.isActive) || b.uses - a.uses || a.name.localeCompare(b.name))
  }, [list, q, city, showRetired])

  const active = list.filter(t => t.isActive)
  const totalUses = list.reduce((n, t) => n + t.uses, 0)
  const top = [...active].sort((a, b) => b.uses - a.uses)[0]

  async function remove(t: SicTemplate) {
    const res = await fetch(`/api/vn-suppliers/sic-templates?id=${encodeURIComponent(t.id)}`, { method: 'DELETE' }).then(r => r.json()).catch(() => null)
    setDeleting(null)
    if (!res?.success) { toast.error(res?.error || 'Could not delete'); return }
    invalidateSicTemplates()
    toast.success(`Deleted “${t.name}”`)
    setList(l => l.filter(x => x.id !== t.id))
  }

  const tone = KIND_CONFIG.SIC.tone

  return (
    <div className="space-y-4">
      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { icon: Layers, label: 'Active templates', value: String(active.length), sub: list.length - active.length ? `${list.length - active.length} retired` : 'ready in the editor' },
          { icon: TrendingUp, label: 'Times used', value: String(totalUses), sub: 'filled a SIC service' },
          { icon: Store, label: 'Operators', value: String(new Set(active.map(t => (t.providerName ?? '').toLowerCase()).filter(Boolean)).size), sub: 'running SIC tours' },
          { icon: Users, label: 'Most used', value: top?.uses ? `${top.uses}×` : '—', sub: top?.uses ? top.name : 'nothing used yet' },
        ].map(c => (
          <div key={c.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500"><c.icon className="h-3.5 w-3.5 text-fuchsia-500" />{c.label}</p>
            <p className="mt-1 text-2xl font-black text-slate-900">{c.value}</p>
            <p className="truncate text-[11px] text-slate-400">{c.sub}</p>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search tour, operator, city, includes…" className={cn(inputCls, 'pl-8')} />
        </div>
        <div className="flex flex-wrap gap-1">
          <button onClick={() => setCity(null)} className={cn('rounded-full border px-2.5 py-1 text-xs font-medium', !city ? tone.chip : 'border-slate-200 text-slate-600 hover:bg-slate-50')}>All cities</button>
          {cities.map(c => (
            <button key={c} onClick={() => setCity(city === c ? null : c)}
              className={cn('rounded-full border px-2.5 py-1 text-xs font-medium', city === c ? tone.chip : 'border-slate-200 text-slate-600 hover:bg-slate-50')}>
              <MapPin className="mr-0.5 inline h-3 w-3" />{c}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-500">
          <input type="checkbox" checked={showRetired} onChange={e => setShowRetired(e.target.checked)} className="rounded border-slate-300" /> Show retired
        </label>
        {canEdit && (
          <button onClick={() => setDraft({ ...blank })}
            className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-fuchsia-600 to-violet-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-95">
            <Plus className="h-4 w-4" /> New SIC template
          </button>
        )}
      </div>

      {/* Cards */}
      {loading ? (
        <p className="flex items-center gap-2 p-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading SIC templates…</p>
      ) : !shown.length ? (
        <div className="rounded-2xl border border-dashed border-fuchsia-200 bg-gradient-to-br from-fuchsia-50 to-violet-50 p-8 text-center">
          <Layers className="mx-auto h-8 w-8 text-fuchsia-400" />
          <p className="mt-2 text-sm font-semibold text-slate-700">{list.length ? 'No template matches the filter' : 'No SIC templates yet'}</p>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
            Create one here, or on any Vietnam movement add an <b>SIC</b> service, fill it once and tick <b>Save as SIC template</b>.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map(t => (
            <div key={t.id} className={cn('group relative flex flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition-all hover:shadow-md', t.isActive ? 'border-slate-200' : 'border-dashed border-slate-300 opacity-70')}>
              <span className={cn('h-1', tone.bar)} />
              <div className="flex flex-1 flex-col gap-2 p-4">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-900">{t.name}</p>
                    {t.title !== t.name && <p className="truncate text-xs text-slate-500">{t.title}</p>}
                  </div>
                  {!t.isActive && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">Retired</span>}
                  {t.uses > 0 && <span className="rounded-full bg-fuchsia-50 px-2 py-0.5 text-[10px] font-bold text-fuchsia-700">{t.uses}×</span>}
                </div>
                <p className="flex items-center gap-1.5 text-xs text-slate-600">
                  <Store className="h-3.5 w-3.5 text-slate-400" />
                  <span className="truncate">{t.providerName || <i className="text-slate-400">no operator</i>}</span>
                  {t.city && <span className="ml-auto flex items-center gap-0.5 text-slate-400"><MapPin className="h-3 w-3" />{t.city}</span>}
                </p>
                {t.includes.length > 0 && (
                  <div className="flex flex-wrap gap-1">{t.includes.map(i => <span key={i} className="rounded-md bg-fuchsia-50 px-1.5 py-0.5 text-[10.5px] font-medium text-fuchsia-700">{i}</span>)}</div>
                )}
                {t.itinerary && <p className="line-clamp-2 text-[11.5px] text-slate-500">{t.itinerary}</p>}
                <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] text-slate-500">
                  {t.timeFrom && <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{to12h(t.timeFrom)}{t.timeTo ? ` – ${to12h(t.timeTo)}` : ''}</span>}
                  {(t.rateAdult !== null || t.rateChild !== null) && (
                    <span className="font-semibold text-emerald-700">Adt {formatMoney(t.rateAdult, t.currency)}{t.rateChild !== null ? ` · Chd ${formatMoney(t.rateChild, t.currency)}` : ''}</span>
                  )}
                </div>
                <p className="text-[10px] text-slate-400">
                  {t.lastUsedAt ? `Last used ${new Date(t.lastUsedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · ` : ''}
                  by {t.updatedByName ?? t.createdByName ?? '—'}
                </p>
              </div>
              {canEdit && (
                <div className="flex items-center gap-1 border-t border-slate-100 bg-slate-50/60 px-3 py-2">
                  <button onClick={() => setDraft(toDraft(t))} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-white hover:text-fuchsia-700"><Pencil className="h-3.5 w-3.5" />Edit</button>
                  <button onClick={() => setDraft(toDraft(t, true))} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-white hover:text-fuchsia-700"><Copy className="h-3.5 w-3.5" />Duplicate</button>
                  {deleting === t.id ? (
                    <span className="ml-auto flex items-center gap-1 text-xs">
                      <span className="text-rose-600">Delete?</span>
                      <button onClick={() => remove(t)} className="rounded-md bg-rose-600 px-2 py-0.5 font-semibold text-white hover:bg-rose-700">Yes</button>
                      <button onClick={() => setDeleting(null)} className="rounded-md px-2 py-0.5 text-slate-500 hover:bg-white">No</button>
                    </span>
                  ) : (
                    <button onClick={() => setDeleting(t.id)} className="ml-auto rounded-md p-1 text-slate-300 hover:bg-rose-50 hover:text-rose-600" title="Delete template"><Trash2 className="h-3.5 w-3.5" /></button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {draft && (
        <TemplateEditor draft={draft} onClose={() => setDraft(null)}
          onSaved={t => {
            setList(l => (l.some(x => x.id === t.id) ? l.map(x => (x.id === t.id ? t : x)) : [...l, t]))
            setDraft(null)
          }} />
      )}
    </div>
  )
}

// ── Editor ───────────────────────────────────────────────────────────────────

let supplierCache: VnSupplierRow[] | null = null

function TemplateEditor({ draft: initial, onClose, onSaved }: { draft: Draft; onClose: () => void; onSaved: (t: SicTemplate) => void }) {
  const [d, setD] = useState<Draft>(initial)
  const [saving, setSaving] = useState(false)
  const [suppliers, setSuppliers] = useState<VnSupplierRow[]>(supplierCache ?? [])
  const [pickOpen, setPickOpen] = useState(false)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(x => ({ ...x, [k]: v }))

  useEffect(() => {
    if (supplierCache) return
    fetch('/api/vn-suppliers').then(r => r.json()).then(j => {
      const all: VnSupplierRow[] = j.success && Array.isArray(j.data?.suppliers) ? j.data.suppliers : []
      // SIC operators first, then transport / cruise / ticket suppliers who also run tours.
      const order = ['SIC', 'TRANSPORT', 'DAY_CRUISE', 'TICKET', 'RESTAURANT', 'HOTEL']
      supplierCache = all.filter(s => s.isActive).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name))
      setSuppliers(supplierCache)
    }).catch(() => undefined)
  }, [])

  const sq = d.providerName.trim().toLowerCase()
  const supplierHits = (sq ? suppliers.filter(s => s.name.toLowerCase().includes(sq)) : suppliers).slice(0, 8)

  async function save() {
    if (!d.name.trim()) { toast.error('Give the template a name'); return }
    setSaving(true)
    const { id, ...body } = d
    const res = await saveSicTemplate({ ...body, title: d.title.trim() || d.name.trim() }, id)
    setSaving(false)
    if (!res.ok) { toast.error(res.error); return }
    toast.success(id ? 'Template updated' : 'Template created')
    onSaved(res.template)
  }

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={e => { if (e.target === e.currentTarget && !saving) onClose() }}
      onKeyDown={e => {
        if (e.key === 'Escape' && !saving) onClose()
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save() }
      }}>
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-slate-50 shadow-2xl sm:rounded-2xl">
        <div className="relative flex items-center gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <span className={cn('absolute inset-x-0 top-0 h-1', KIND_CONFIG.SIC.tone.bar)} />
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-fuchsia-100"><BookmarkPlus className="h-5 w-5 text-fuchsia-600" /></span>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-slate-900">{d.id ? 'Edit SIC template' : 'New SIC template'}</h3>
            <p className="text-xs text-slate-500">Offered on every Vietnam SIC service — best match for the movement first.</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        <div className="space-y-3 overflow-y-auto p-4">
          <section className="grid grid-cols-1 gap-3 rounded-xl border border-slate-100 bg-white p-4 md:grid-cols-2">
            <div><Label>Template name *</Label><input autoFocus value={d.name} onChange={e => set('name', e.target.value)} className={inputCls} placeholder="Vung Tau full day · VN Lotus" /></div>
            <div><Label hint="shown to the supplier">Tour title</Label><input value={d.title} onChange={e => set('title', e.target.value)} className={inputCls} placeholder="Full-Day Vung Tau Tour with Lunch" /></div>
            <div><Label>City</Label><input value={d.city} onChange={e => set('city', e.target.value)} className={inputCls} placeholder="Ho Chi Minh City" /></div>
            <div><Label hint="helps auto-match">Match words</Label><input value={d.keywords} onChange={e => set('keywords', e.target.value)} className={inputCls} placeholder="vung tau, jesus statue, bach dinh" /></div>
          </section>

          <section className="grid grid-cols-1 gap-3 rounded-xl border border-slate-100 bg-white p-4 md:grid-cols-2">
            <div className="relative md:col-span-2">
              <Label>SIC operator</Label>
              <Store className="pointer-events-none absolute left-3 top-[34px] h-3.5 w-3.5 text-slate-400" />
              <input value={d.providerName} onFocus={() => setPickOpen(true)} onBlur={() => setTimeout(() => setPickOpen(false), 150)}
                onChange={e => { set('providerName', e.target.value); set('supplierId', null); setPickOpen(true) }}
                className={cn(inputCls, 'pl-8')} placeholder="Pick from VN Suppliers or type a name" />
              {pickOpen && supplierHits.length > 0 && (
                <div className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
                  {supplierHits.map(s => (
                    <button key={s.id} type="button"
                      onMouseDown={e => {
                        e.preventDefault()
                        setD(x => ({ ...x, providerName: s.name, supplierId: s.id, contactName: s.contactName ?? x.contactName, contactPhone: s.whatsapp || s.phone || x.contactPhone, contactEmail: s.email ?? x.contactEmail, city: x.city || s.city || '' }))
                        setPickOpen(false)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50">
                      <span className={cn('rounded border px-1.5 py-px text-[10px] font-semibold', KIND_CONFIG[s.kind].tone.chip)}>{KIND_CONFIG[s.kind].label}</span>
                      <span className="min-w-0 flex-1 truncate text-sm text-slate-700">{s.name}</span>
                      <span className="truncate text-[11px] text-slate-400">{s.city ?? ''}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div><Label>Contact person</Label><input value={d.contactName} onChange={e => set('contactName', e.target.value)} className={inputCls} /></div>
            <div><Label>Phone / WhatsApp / Zalo</Label><input value={d.contactPhone} onChange={e => set('contactPhone', e.target.value)} className={inputCls} /></div>
            <div className="md:col-span-2"><Label>Email</Label><input value={d.contactEmail} onChange={e => set('contactEmail', e.target.value)} className={inputCls} placeholder="ops@operator.vn" /></div>
          </section>

          <section className="space-y-3 rounded-xl border border-slate-100 bg-white p-4">
            <div><Label>Includes</Label><MultiChips options={[...SIC_INCLUDES]} value={d.includes} onChange={v => set('includes', v)} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Pickup from</Label><TimeInput value={d.timeFrom} onChange={v => set('timeFrom', v)} /></div>
              <div><Label>To</Label><TimeInput value={d.timeTo} onChange={v => set('timeTo', v)} /></div>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div><Label hint="blank = guest's hotel">Pickup point</Label><input value={d.pickupPoint} onChange={e => set('pickupPoint', e.target.value)} className={inputCls} /></div>
              <div><Label>Drop point</Label><input value={d.dropPoint} onChange={e => set('dropPoint', e.target.value)} className={inputCls} /></div>
            </div>
            <div><Label>Itinerary</Label><textarea rows={2} value={d.itinerary} onChange={e => set('itinerary', e.target.value)} className={inputCls} placeholder="Jesus Statue → seafood lunch → Bach Dinh → return" /></div>
            <div>
              <Label>Guide</Label>
              <div className="flex flex-wrap gap-1.5">
                {SIC_GUIDE_LANGS.map(o => (
                  <button key={o} type="button" onClick={() => set('guideLanguage', d.guideLanguage === o ? null : o)}
                    className={cn('rounded-full border px-2.5 py-1 text-xs font-medium', d.guideLanguage === o ? 'border-fuchsia-300 bg-fuchsia-50 text-fuchsia-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50')}>
                    {d.guideLanguage === o && <Check className="-ml-0.5 mr-1 inline h-3 w-3" />}{o}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="grid grid-cols-2 gap-3 rounded-xl border border-slate-100 bg-white p-4 md:grid-cols-4">
            <div><Label>Rate / adult</Label><input value={d.rateAdult} onChange={e => set('rateAdult', e.target.value)} className={inputCls} placeholder="0" /></div>
            <div><Label hint="blank = adult rate">Rate / child</Label><input value={d.rateChild} onChange={e => set('rateChild', e.target.value)} className={inputCls} placeholder="0" /></div>
            <div><Label>Currency</Label>
              <select value={d.currency} onChange={e => set('currency', e.target.value)} className={inputCls}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={d.isActive} onChange={e => set('isActive', e.target.checked)} className="rounded border-slate-300" />Active</label>
            </div>
            <div className="col-span-2 md:col-span-4"><Label hint="added to the service notes">Notes</Label><input value={d.notes} onChange={e => set('notes', e.target.value)} className={inputCls} placeholder="Meet the guide at the lobby 10 min early" /></div>
          </section>
        </div>

        <div className="flex items-center gap-2 border-t border-slate-200 bg-white px-5 py-3">
          <span className="hidden text-[10px] text-slate-400 md:inline">Ctrl + Enter to save</span>
          <button onClick={onClose} disabled={saving} className="ml-auto rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">Cancel</button>
          <button onClick={save} disabled={saving}
            className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-fuchsia-600 to-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-sm disabled:opacity-60">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{d.id ? 'Save template' : 'Create template'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
