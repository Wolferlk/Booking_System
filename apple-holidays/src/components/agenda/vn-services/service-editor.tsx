'use client'

/**
 * Add / edit a Vietnam movement service — transport, restaurant, hotel, day
 * cruise or tickets (several at once).
 *
 * Left: the form, pre-filled from the movement and the booking (date, pax, the
 * hotel the guests sleep in, meal times, the day's flight), with the title
 * searchable in the Vietnam product sheet and the supplier picked from the ones
 * the desk has used before or the partner directory.
 *
 * Right: the supplier request, live, in the desk's bilingual layout — copy it,
 * or open WhatsApp / email with it filled in. "Save · Request & email" saves,
 * marks Requested and emails the supplier from OPS (with the Confirm link) when
 * an email is saved for them; it also copies the request text.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import {
  CalendarDays, Check, ClipboardCopy, Clock, FileText, Loader2, Mail, MessageCircle, Minus, Plus, Search, Send,
  Sparkles, Store, Trash2, Users, Wallet, X, History, Building2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { TimeInput } from '@/components/ui/time-input'
import { formatVnd, type IncludeProduct } from '@/lib/vn-includes/shared'
import {
  CURRENCIES, KIND_CONFIG, KIND_FIELDS, SERVICE_KINDS,
  REQUEST_LANGS, longDate, mailtoLink, nightsBetween, prefillService, supplierRequestDoc, supplierRequestText, whatsappLink,
  type RequestLang, type SupplierRequestDoc,
  type BookingContext, type MovementContext, type ProviderSuggestion, type ServiceInput, type ServiceKind,
  type ServiceMeta, type ServiceStatus, type VnService,
} from '@/lib/vn-services/shared'
import { KIND_ICON, KindTile, StatusStepper } from './parts'
import { MultiChips, SaveTemplateBox, SicTemplatePicker, markTemplateUsed, saveSicTemplate, useSicTemplates, type SaveTemplateChoice } from './sic-templates-ui'
import { sicCost, templateMeta, type SicTemplate } from '@/lib/vn-services/sic-templates-shared'
import type { VnServicesState } from './use-vn-services'

export type EditorTarget =
  | { type: 'create'; kind: ServiceKind; movement: MovementContext & { id: string } }
  | { type: 'edit'; service: VnService; movement?: MovementContext | null }

interface Props {
  target: EditorTarget | null
  onClose: () => void
  booking: BookingContext
  state: VnServicesState
  canEdit: boolean
  /** Edit mode: email this service's supplier a booking request (with a confirm link). */
  onSendEmail?: (s: VnService) => void
  /** Signed-in user — CC'd on requests sent from "Save · Request & email". */
  myEmail?: string | null
}

/** Form state — numbers kept as text so a field can be empty while typing. */
interface Form {
  kind: ServiceKind
  status: ServiceStatus
  title: string
  providerName: string
  contactName: string
  contactPhone: string
  contactEmail: string
  serviceDate: string
  endDate: string
  timeFrom: string
  timeTo: string
  adults: string
  children: string
  quantity: string
  meta: ServiceMeta
  confirmationRef: string
  costAmount: string
  currency: string
  notes: string
}

interface TicketRow { key: number; title: string; quantity: string; adults: string; children: string; costAmount: string }

const n2s = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))
const s2n = (s: string): number | null => {
  const t = s.replace(/[,\s₫$]/g, '')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function toForm(s: ServiceInput | VnService): Form {
  return {
    kind: s.kind,
    status: s.status ?? 'PLANNED',
    title: s.title ?? '',
    providerName: s.providerName ?? '',
    contactName: s.contactName ?? '',
    contactPhone: s.contactPhone ?? '',
    contactEmail: s.contactEmail ?? '',
    serviceDate: s.serviceDate ?? '',
    endDate: s.endDate ?? '',
    timeFrom: s.timeFrom ?? '',
    timeTo: s.timeTo ?? '',
    adults: n2s(s.adults),
    children: n2s(s.children),
    quantity: n2s(s.quantity ?? 1),
    meta: { ...(s.meta ?? {}) },
    confirmationRef: s.confirmationRef ?? '',
    costAmount: n2s(s.costAmount),
    currency: s.currency ?? 'VND',
    notes: s.notes ?? '',
  }
}

function toInput(f: Form, override: Partial<ServiceInput> = {}): ServiceInput {
  return {
    kind: f.kind,
    status: f.status,
    title: f.title.trim(),
    providerName: f.providerName.trim() || null,
    contactName: f.contactName.trim() || null,
    contactPhone: f.contactPhone.trim() || null,
    contactEmail: f.contactEmail.trim() || null,
    serviceDate: f.serviceDate,
    endDate: f.kind === 'HOTEL' ? (f.endDate || null) : null,
    timeFrom: f.timeFrom || null,
    timeTo: f.timeTo || null,
    adults: s2n(f.adults),
    children: s2n(f.children),
    quantity: Math.max(1, s2n(f.quantity) ?? 1),
    meta: f.meta,
    confirmationRef: f.confirmationRef.trim() || null,
    costAmount: s2n(f.costAmount),
    currency: f.currency,
    notes: f.notes.trim() || null,
    ...override,
  }
}

// ── Small inputs ─────────────────────────────────────────────────────────────

const inputCls = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50'

function Label({ children, hint }: { children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="mb-1 flex items-center justify-between gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{children}</span>
      {hint && <span className="text-[10px] text-slate-400">{hint}</span>}
    </div>
  )
}

function Section({ icon: Icon, title, children, className }: { icon: typeof Clock; title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-xl border border-slate-100 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]', className)}>
      <h4 className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-700">
        <Icon className="h-3.5 w-3.5 text-slate-400" />
        {title}
      </h4>
      {children}
    </section>
  )
}

function Stepper({ value, onChange, label, min = 0, disabled }: { value: string; onChange: (v: string) => void; label: string; min?: number; disabled?: boolean }) {
  const n = s2n(value) ?? 0
  return (
    <div>
      <Label>{label}</Label>
      <div className="flex items-center overflow-hidden rounded-lg border border-slate-200 bg-white">
        <button type="button" disabled={disabled || n <= min} onClick={() => onChange(String(Math.max(min, n - 1)))}
          className="px-2.5 py-2 text-slate-500 hover:bg-slate-50 disabled:opacity-40"><Minus className="h-3.5 w-3.5" /></button>
        <input value={value} disabled={disabled} onChange={e => onChange(e.target.value.replace(/[^\d]/g, ''))}
          className="w-full min-w-0 border-x border-slate-100 py-2 text-center text-sm font-semibold text-slate-800 focus:outline-none" />
        <button type="button" disabled={disabled} onClick={() => onChange(String(n + 1))}
          className="px-2.5 py-2 text-slate-500 hover:bg-slate-50 disabled:opacity-40"><Plus className="h-3.5 w-3.5" /></button>
      </div>
    </div>
  )
}

function Chips({ options, value, onChange, disabled }: { options: string[]; value: string | null; onChange: (v: string | null) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(o => (
        <button key={o} type="button" disabled={disabled}
          onClick={() => onChange(value === o ? null : o)}
          className={cn(
            'rounded-full border px-2.5 py-1 text-xs font-medium transition-all',
            value === o ? 'border-indigo-300 bg-indigo-50 text-indigo-700 shadow-sm' : 'border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50',
          )}>
          {value === o && <Check className="-ml-0.5 mr-1 inline h-3 w-3" />}{o}
        </button>
      ))}
    </div>
  )
}

function Toggle({ value, onChange, label, disabled }: { value: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={() => onChange(!value)} className="flex items-center gap-2 text-sm text-slate-700">
      <span className={cn('relative h-5 w-9 rounded-full transition-colors', value ? 'bg-emerald-500' : 'bg-slate-200')}>
        <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', value ? 'left-[18px]' : 'left-0.5')} />
      </span>
      {label}
    </button>
  )
}

// ── Title search in the Vietnam product sheet ────────────────────────────────

const catalogCache = new Map<string, IncludeProduct[]>()
let catalogUnavailable = false

function CatalogTitle({ kind, value, onChange, onPick, placeholder, disabled, autoFocus }: {
  kind: ServiceKind; value: string; onChange: (v: string) => void; onPick: (p: IncludeProduct) => void
  placeholder: string; disabled?: boolean; autoFocus?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [hits, setHits] = useState<IncludeProduct[]>([])
  const [busy, setBusy] = useState(false)
  const [cursor, setCursor] = useState(0)
  const codes = KIND_CONFIG[kind].catalogCodes.map(c => c.toLowerCase())

  useEffect(() => {
    if (!open || catalogUnavailable) return
    const q = value.trim()
    if (q.length < 2) { setHits([]); return }
    const key = `${kind}|${q.toLowerCase()}`
    if (catalogCache.has(key)) { setHits(catalogCache.get(key)!); return }
    const t = setTimeout(async () => {
      setBusy(true)
      try {
        const res = await fetch(`/api/vn-includes/products?q=${encodeURIComponent(q)}&limit=25`)
        if (res.status === 503) { catalogUnavailable = true; return }
        const json = await res.json()
        const all: IncludeProduct[] = Array.isArray(json.data) ? json.data : []
        const mine = all.filter(p => codes.includes(p.code.toLowerCase()))
        const list = (mine.length >= 3 ? mine : [...mine, ...all.filter(p => !mine.includes(p))]).slice(0, 8)
        catalogCache.set(key, list)
        setHits(list)
        setCursor(0)
      } catch { /* the field still works as plain text */ } finally { setBusy(false) }
    }, 220)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, open, kind])

  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          value={value} disabled={disabled} autoFocus={autoFocus} placeholder={placeholder}
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={e => { onChange(e.target.value); setOpen(true) }}
          onKeyDown={e => {
            if (!open || !hits.length) return
            if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(hits.length - 1, c + 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(0, c - 1)) }
            if (e.key === 'Enter') { e.preventDefault(); onPick(hits[cursor]); setOpen(false) }
          }}
          className={cn(inputCls, 'pl-8 pr-8')}
        />
        {busy && <Loader2 className="absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-slate-400" />}
      </div>
      {open && hits.length > 0 && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
          <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">From the Vietnam product sheet</p>
          {hits.map((p, i) => (
            <button key={p.productKey} type="button"
              onMouseDown={e => { e.preventDefault(); onPick(p); setOpen(false) }}
              onMouseEnter={() => setCursor(i)}
              className={cn('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm', i === cursor ? 'bg-indigo-50' : 'hover:bg-slate-50')}>
              <span className="rounded bg-slate-100 px-1.5 py-px text-[10px] font-semibold text-slate-600">{p.code}</span>
              <span className="min-w-0 flex-1 truncate text-slate-700">{p.name}</span>
              {p.minPriceVnd !== null && <span className="text-[11px] font-medium text-emerald-700">{formatVnd(p.minPriceVnd)}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Supplier picker ──────────────────────────────────────────────────────────

const providerCache = new Map<string, ProviderSuggestion[]>()

export function ProviderInput({ bookingRef, kind, value, onChange, onPick, disabled }: {
  bookingRef: string; kind: ServiceKind; value: string; onChange: (v: string) => void
  onPick: (p: ProviderSuggestion) => void; disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<ProviderSuggestion[]>(providerCache.get(kind) ?? [])

  useEffect(() => {
    if (providerCache.has(kind)) { setList(providerCache.get(kind)!); return }
    let live = true
    fetch(`/api/bookings/${encodeURIComponent(bookingRef)}/vn-services?providers=${kind}`)
      .then(r => r.json())
      .then(j => {
        const l: ProviderSuggestion[] = Array.isArray(j.data) ? j.data : []
        providerCache.set(kind, l)
        if (live) setList(l)
      })
      .catch(() => undefined)
    return () => { live = false }
  }, [bookingRef, kind])

  const q = value.trim().toLowerCase()
  const shown = (q ? list.filter(p => p.name.toLowerCase().includes(q) || (p.phone ?? '').includes(q)) : list).slice(0, 10)

  return (
    <div className="relative">
      <Store className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
      <input value={value} disabled={disabled} placeholder={`${KIND_CONFIG[kind].providerLabel} name`}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={e => { onChange(e.target.value); setOpen(true) }}
        className={cn(inputCls, 'pl-8')} />
      {open && shown.length > 0 && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
          {shown.map(p => (
            <button key={`${p.source}|${p.name}|${p.phone}`} type="button"
              onMouseDown={e => { e.preventDefault(); onPick(p); setOpen(false) }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50">
              {p.source === 'history'
                ? <History className="h-3.5 w-3.5 flex-shrink-0 text-indigo-400" />
                : <Building2 className="h-3.5 w-3.5 flex-shrink-0 text-slate-400" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-700">{p.name}</span>
                <span className="block truncate text-[11px] text-slate-400">
                  {[p.contactName, p.phone, p.email].filter(Boolean).join(' · ') || (p.source === 'history' ? 'Used before' : 'Partner directory')}
                </span>
              </span>
              {p.uses > 0 && <span className="rounded-full bg-indigo-50 px-1.5 py-px text-[10px] font-semibold text-indigo-600">{p.uses}×</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Editor ───────────────────────────────────────────────────────────────────

export default function ServiceEditor({ target, onClose, booking, state, canEdit, onSendEmail, myEmail }: Props) {
  const isCreate = target?.type === 'create'
  const [form, setForm] = useState<Form | null>(null)
  const [tickets, setTickets] = useState<TicketRow[]>([])
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Supplier request: English email by default; the desk's last choice is remembered.
  const [reqLang, setReqLang] = useState<RequestLang>('en')
  const [reqView, setReqView] = useState<'email' | 'text'>('email')
  useEffect(() => {
    try {
      const l = localStorage.getItem(REQ_LANG_KEY)
      if (l === 'en' || l === 'vi' || l === 'both') setReqLang(l)
      const v = localStorage.getItem(REQ_VIEW_KEY)
      if (v === 'email' || v === 'text') setReqView(v)
    } catch { /* private mode */ }
  }, [])
  const chooseLang = (l: RequestLang) => { setReqLang(l); try { localStorage.setItem(REQ_LANG_KEY, l) } catch { /* ignore */ } }
  const chooseView = (v: 'email' | 'text') => { setReqView(v); try { localStorage.setItem(REQ_VIEW_KEY, v) } catch { /* ignore */ } }
  const ticketKey = useRef(1)
  // SIC: the template it was filled from, and "save as template".
  const isSicForm = form?.kind === 'SIC'
  const sicTemplates = useSicTemplates(!!target && (target.type === 'create' ? true : target.service.kind === 'SIC'))
  const [saveTpl, setSaveTpl] = useState<SaveTemplateChoice>({ on: false, name: '', mode: 'new' })
  const lastAutoCost = useRef<string | null>(null)

  const movement: MovementContext | null = target?.type === 'create' ? target.movement : target?.movement ?? null

  // Read through a ref: a background refresh of the booking must never re-fill
  // (and so wipe) a form someone is typing in. Pre-fill happens on open only.
  const bookingNow = useRef(booking)
  bookingNow.current = booking

  const reset = useCallback((kind: ServiceKind) => {
    if (!target || target.type !== 'create') return
    const pre = prefillService(kind, target.movement, bookingNow.current)
    setForm(toForm(pre))
    setTickets(kind === 'TICKET'
      ? [{ key: ticketKey.current++, title: pre.title, quantity: n2s(pre.quantity), adults: n2s(pre.adults), children: n2s(pre.children), costAmount: '' }]
      : [])
  }, [target])

  useEffect(() => {
    setConfirmDelete(false)
    setSaveTpl({ on: false, name: '', mode: 'new' })
    lastAutoCost.current = null
    if (!target) { setForm(null); return }
    if (target.type === 'create') reset(target.kind)
    else { setForm(toForm(target.service)); setTickets([]) }
  }, [target, reset])

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => (f ? { ...f, [k]: v } : f))
  const setMeta = (k: string, v: string | boolean | null) => setForm(f => (f ? { ...f, meta: { ...f.meta, [k]: v } } : f))

  // SIC cost follows the per-pax rates × pax, until someone types their own cost.
  const sicAuto = isSicForm && form ? sicCost(form.meta.rateAdult, form.meta.rateChild, s2n(form.adults), s2n(form.children)) : null
  useEffect(() => {
    if (sicAuto === null) return
    const next = String(Math.round(sicAuto * 100) / 100)
    setForm(f => {
      if (!f || f.kind !== 'SIC') return f
      const typed = f.costAmount.trim()
      if (typed && typed !== lastAutoCost.current) return f
      lastAutoCost.current = next
      return typed === next ? f : { ...f, costAmount: next }
    })
  }, [sicAuto, form?.costAmount === '']) // eslint-disable-line react-hooks/exhaustive-deps

  const appliedTemplate: SicTemplate | null = isSicForm && form?.meta.templateId
    ? sicTemplates.list.find(t => t.id === form.meta.templateId) ?? null : null

  function applyTemplate(t: SicTemplate) {
    lastAutoCost.current = null
    setForm(f => f ? {
      ...f,
      title: t.title || t.name,
      providerName: t.providerName ?? f.providerName,
      contactName: t.contactName ?? f.contactName,
      contactPhone: t.contactPhone ?? f.contactPhone,
      contactEmail: t.contactEmail ?? f.contactEmail,
      timeFrom: t.timeFrom ?? f.timeFrom,
      timeTo: t.timeTo ?? f.timeTo,
      currency: t.currency || f.currency,
      notes: f.notes || t.notes || '',
      costAmount: '',
      meta: templateMeta(t, f.meta),
    } : f)
    setSaveTpl({ on: false, name: t.name, mode: 'update' })
    toast.success(`Filled from “${t.name}”`)
  }

  /** The form as a template body. */
  function templateBody(f: Form, name: string): Record<string, unknown> {
    return {
      name, title: f.title.trim() || name,
      providerName: f.providerName, contactName: f.contactName, contactPhone: f.contactPhone, contactEmail: f.contactEmail,
      includes: f.meta.includes ?? '', timeFrom: f.timeFrom, timeTo: f.timeTo,
      pickupPoint: f.meta.pickupPoint, dropPoint: f.meta.dropPoint, itinerary: f.meta.itinerary, guideLanguage: f.meta.guideLanguage,
      rateAdult: f.meta.rateAdult, rateChild: f.meta.rateChild, currency: f.currency,
      city: movement?.location ?? appliedTemplate?.city ?? null,
      keywords: appliedTemplate?.keywords ?? null,
      notes: appliedTemplate?.notes ?? null,
      isActive: true,
    }
  }

  const multiTickets = isCreate && form?.kind === 'TICKET'
  const readOnly = !canEdit

  const requestDoc = useMemo<SupplierRequestDoc | null>(() => {
    if (!form) return null
    const first = multiTickets ? tickets[0] : null
    const input = toInput(form, first ? {
      title: tickets.map(t => t.title.trim()).filter(Boolean).join(' + ') || form.title,
      quantity: tickets.reduce((n, t) => n + (s2n(t.quantity) ?? 0), 0) || 1,
      adults: s2n(first.adults), children: s2n(first.children),
    } : {})
    const svc = { ...input, meta: input.meta ?? {}, endDate: input.endDate ?? null, timeFrom: input.timeFrom ?? null, timeTo: input.timeTo ?? null, adults: input.adults ?? null, children: input.children ?? null, quantity: input.quantity ?? 1, notes: input.notes ?? null, providerName: input.providerName ?? null, status: input.status ?? 'PLANNED', confirmationRef: input.confirmationRef ?? null }
    return supplierRequestDoc(svc, booking, { cancel: form.status === 'CANCELLED', lang: reqLang })
  }, [form, tickets, multiTickets, booking, reqLang])
  // The same request as text — what Copy, WhatsApp and the mail link carry.
  const preview = useMemo(() => (requestDoc ? supplierRequestText(requestDoc) : ''), [requestDoc])

  if (!target || !form) return null
  const k = KIND_CONFIG[form.kind]
  const KindIcon = KIND_ICON[form.kind]
  const nights = form.kind === 'HOTEL' ? nightsBetween(form.serviceDate, form.endDate) : 0
  const wa = whatsappLink(form.contactPhone, preview)
  const mail = mailtoLink(form.contactEmail, requestDoc?.subject ?? `${booking.bookingRef} – ${k.label} – ${form.title || k.label}`, preview)

  async function save(after?: 'request') {
    if (!form || !target || saving) return
    const status: ServiceStatus = after === 'request' && form.status === 'PLANNED' ? 'REQUESTED' : form.status
    setSaving(true)
    let savedIds: string[] = []
    try {
      if (target.type === 'create') {
        const inputs = multiTickets
          ? tickets.filter(t => t.title.trim()).map(t => toInput({ ...form, status }, {
              title: t.title.trim(), quantity: Math.max(1, s2n(t.quantity) ?? 1),
              adults: s2n(t.adults), children: s2n(t.children), costAmount: s2n(t.costAmount),
            }))
          : [toInput({ ...form, status })]
        if (!inputs.length || inputs.some(i => !i.title)) { toast.error(`${k.titleLabel} is required`); return }
        const created = await state.add(target.movement.id, inputs)
        if (!created) return
        savedIds = created.map(c => c.id)
      } else {
        // Cancelling a part the supplier already has: save the other edits, then
        // cancel through the request path so the supplier gets the cancellation
        // email in their thread (the part is only cancelled once it went).
        const was = target.service.status
        const cancelWithSupplier = status === 'CANCELLED' && (was === 'REQUESTED' || was === 'CONFIRMED') && !!form.providerName?.trim()
        const saved = await state.update(target.service.id, toInput({ ...form, status: cancelWithSupplier ? was : status }))
        if (!saved) return
        savedIds = [saved.id]
        if (cancelWithSupplier) {
          const res = await state.cancel([saved.id], { reason: null, notify: state.requestsInstalled })
          if (!res || res.held.length) return
        }
      }
      if (form.kind === 'SIC') await afterSicSave(form)
      if (after === 'request') {
        await navigator.clipboard.writeText(preview).catch(() => undefined)
        const emailed = await emailSupplier(savedIds)
        if (!emailed) toast.success('Request copied — paste it to the supplier')
      }
      onClose()
    } finally {
      setSaving(false)
    }
  }

  /** SIC: count the template's use; save / update a template when ticked. Never blocks the service save. */
  async function afterSicSave(f: Form) {
    const usedId = typeof f.meta.templateId === 'string' ? f.meta.templateId : null
    if (usedId && isCreate) markTemplateUsed(usedId)
    if (!saveTpl.on) return
    const name = saveTpl.name.trim() || f.title.trim()
    if (!name) { toast.error('Template not saved — give it a name'); return }
    const updateId = saveTpl.mode === 'update' && appliedTemplate ? appliedTemplate.id : null
    const res = await saveSicTemplate(templateBody(f, name), updateId)
    if (res.ok) toast.success(updateId ? `Template “${res.template.name}” updated` : `Saved as SIC template “${res.template.name}”`)
    else toast.error(`Service saved, template not: ${res.error}`)
  }

  /** Email the request from OPS (Confirm link, replies read by AI). False when it could not go. */
  async function emailSupplier(ids: string[]): Promise<boolean> {
    const provider = form?.providerName?.trim()
    if (!provider || !ids.length || !state.requestsInstalled) return false
    const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
    const d = await state.compose({ providerName: provider, serviceIds: ids, note: null })
    if (!d) return false
    const to = Array.from(new Set([...d.to, form?.contactEmail?.trim() ?? ''].filter(isEmail)))
    if (!to.length) { toast.info('No supplier email saved — request copied instead'); return false }
    // CC everyone: Settings default CC + the person pressing the button.
    const cc = Array.from(new Set([...d.cc, ...(myEmail ? [myEmail] : [])].map(a => a.trim()).filter(isEmail)))
      .filter(a => !to.some(t => t.toLowerCase() === a.toLowerCase()))
    const sent = await state.sendRequest({ providerName: provider, serviceIds: ids, to, cc, note: null, subject: d.subject, bodyHtml: null })
    return !!sent
  }

  async function remove() {
    if (target?.type !== 'edit') return
    setSaving(true)
    const ok = await state.remove(target.service.id)
    setSaving(false)
    if (ok) onClose()
  }

  const copy = () => navigator.clipboard.writeText(preview).then(() => toast.success('Copied')).catch(() => toast.error('Could not copy'))

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={e => { if (e.target === e.currentTarget && !saving) onClose() }}
      onKeyDown={e => {
        if (e.key === 'Escape' && !saving) onClose()
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canEdit) { e.preventDefault(); void save() }
      }}>
      <div className="flex max-h-[96vh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl bg-slate-50 shadow-2xl sm:rounded-2xl">
        {/* Header */}
        <div className={cn('relative flex items-start gap-3 border-b border-slate-200 bg-white px-5 py-4')}>
          <span className={cn('absolute inset-x-0 top-0 h-1', k.tone.bar)} />
          <KindTile kind={form.kind} size="lg" />
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-slate-900">
              {isCreate ? `Add ${multiTickets ? 'tickets' : k.label.toLowerCase()}` : `${k.label} · ${form.title || 'untitled'}`}
            </h3>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {booking.bookingRef} · {longDate(movement?.date ?? form.serviceDate)}
              {movement?.toPoint ? ` · ${movement.toPoint}` : ''}
            </p>
          </div>
          <button onClick={onClose} disabled={saving} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X className="h-5 w-5" /></button>
        </div>

        {/* Kind switcher (new only) */}
        {isCreate && (
          <div className="flex gap-1.5 overflow-x-auto border-b border-slate-200 bg-white px-5 py-2">
            {SERVICE_KINDS.map(kind => {
              const Icon = KIND_ICON[kind]
              const on = kind === form.kind
              return (
                <button key={kind} type="button" onClick={() => reset(kind)}
                  className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition-all',
                    on ? cn(KIND_CONFIG[kind].tone.chip, 'shadow-sm') : 'border-transparent text-slate-500 hover:bg-slate-100')}>
                  <Icon className="h-3.5 w-3.5" />{KIND_CONFIG[kind].label}
                </button>
              )
            })}
          </div>
        )}

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_380px] lg:overflow-hidden">
          {/* ── Form ── */}
          <div className="space-y-3 p-4 lg:overflow-y-auto">
            {multiTickets ? (
              <Section icon={KindIcon} title={`Tickets · ${tickets.length}`}>
                <div className="space-y-2">
                  {tickets.map((t, idx) => (
                    <div key={t.key} className="grid grid-cols-12 items-end gap-2 rounded-lg bg-purple-50/40 p-2 ring-1 ring-purple-100">
                      <div className="col-span-12 md:col-span-5">
                        {idx === 0 && <Label>Ticket</Label>}
                        <CatalogTitle kind="TICKET" value={t.title} autoFocus={idx === tickets.length - 1}
                          placeholder={k.titlePlaceholder}
                          onChange={v => setTickets(ts => ts.map(x => x.key === t.key ? { ...x, title: v } : x))}
                          onPick={p => setTickets(ts => ts.map(x => x.key === t.key ? {
                            ...x, title: p.name,
                            costAmount: x.costAmount || (p.minPriceVnd !== null ? String(Math.round(p.minPriceVnd * (s2n(x.quantity) ?? 1))) : ''),
                          } : x))} />
                      </div>
                      <div className="col-span-3 md:col-span-2"><Stepper label={idx === 0 ? 'Qty' : ''} min={1} value={t.quantity} onChange={v => setTickets(ts => ts.map(x => x.key === t.key ? { ...x, quantity: v } : x))} /></div>
                      <div className="col-span-3 md:col-span-1">
                        {idx === 0 && <Label>Adt</Label>}
                        <input value={t.adults} onChange={e => setTickets(ts => ts.map(x => x.key === t.key ? { ...x, adults: e.target.value.replace(/\D/g, '') } : x))} className={cn(inputCls, 'text-center')} />
                      </div>
                      <div className="col-span-3 md:col-span-1">
                        {idx === 0 && <Label>Chd</Label>}
                        <input value={t.children} onChange={e => setTickets(ts => ts.map(x => x.key === t.key ? { ...x, children: e.target.value.replace(/\D/g, '') } : x))} className={cn(inputCls, 'text-center')} />
                      </div>
                      <div className="col-span-2 md:col-span-2">
                        {idx === 0 && <Label>Cost ₫</Label>}
                        <input value={t.costAmount} placeholder="0" onChange={e => setTickets(ts => ts.map(x => x.key === t.key ? { ...x, costAmount: e.target.value } : x))} className={inputCls} />
                      </div>
                      <div className="col-span-1 flex justify-end pb-2">
                        <button type="button" disabled={tickets.length === 1}
                          onClick={() => setTickets(ts => ts.filter(x => x.key !== t.key))}
                          className="text-slate-300 hover:text-rose-500 disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </div>
                  ))}
                  <button type="button"
                    onClick={() => setTickets(ts => [...ts, { key: ticketKey.current++, title: '', quantity: ts[0]?.quantity ?? '1', adults: ts[0]?.adults ?? '', children: ts[0]?.children ?? '', costAmount: '' }])}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-purple-300 py-2 text-xs font-semibold text-purple-600 hover:bg-purple-50">
                    <Plus className="h-3.5 w-3.5" /> Add another ticket
                  </button>
                </div>
              </Section>
            ) : (
              <>
              {isSicForm && !readOnly && (
                <SicTemplatePicker movement={movement} appliedId={(form.meta.templateId as string) ?? null} onApply={applyTemplate} />
              )}
              <Section icon={KindIcon} title={k.titleLabel}>
                <CatalogTitle kind={form.kind} value={form.title} disabled={readOnly} autoFocus={isCreate}
                  placeholder={k.titlePlaceholder}
                  onChange={v => set('title', v)}
                  onPick={p => setForm(f => f ? {
                    ...f, title: p.name,
                    costAmount: f.costAmount || (p.minPriceVnd !== null ? String(Math.round(p.minPriceVnd * (form.kind === 'TICKET' ? (s2n(f.quantity) ?? 1) : 1))) : ''),
                  } : f)} />
                {isSicForm && (
                  <p className="mt-2 text-[11px] text-fuchsia-700/80">
                    One SIC = one operator&apos;s shared tour. Tick what it includes below (coach, meals, day cruise, tickets, guide) instead of adding them one by one.
                  </p>
                )}
              </Section>
              </>
            )}

            <Section icon={Store} title="Supplier">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label>{k.providerLabel}</Label>
                  <ProviderInput bookingRef={booking.bookingRef} kind={form.kind} value={form.providerName} disabled={readOnly}
                    onChange={v => set('providerName', v)}
                    onPick={p => setForm(f => f ? {
                      ...f, providerName: p.name,
                      contactName: p.contactName ?? f.contactName,
                      contactPhone: p.phone ?? f.contactPhone,
                      contactEmail: p.email ?? f.contactEmail,
                    } : f)} />
                </div>
                <div><Label>Contact person</Label><input value={form.contactName} disabled={readOnly} onChange={e => set('contactName', e.target.value)} className={inputCls} placeholder="e.g. Ms. Mến – Điều hành" /></div>
                <div><Label>Phone / WhatsApp / Zalo</Label><input value={form.contactPhone} disabled={readOnly} onChange={e => set('contactPhone', e.target.value)} className={inputCls} placeholder="0905 485 999" /></div>
                <div className="sm:col-span-2"><Label>Email</Label><input value={form.contactEmail} disabled={readOnly} onChange={e => set('contactEmail', e.target.value)} className={inputCls} placeholder="supplier@example.com" /></div>
              </div>
            </Section>

            <Section icon={CalendarDays} title="When & who">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <div className={form.kind === 'HOTEL' ? '' : 'col-span-2 md:col-span-1'}>
                  <Label>{form.kind === 'HOTEL' ? 'Check-in' : 'Date'}</Label>
                  <input type="date" value={form.serviceDate} disabled={readOnly} onChange={e => set('serviceDate', e.target.value)} className={inputCls} />
                </div>
                {form.kind === 'HOTEL' && (
                  <div>
                    <Label hint={nights ? `${nights} night${nights === 1 ? '' : 's'}` : undefined}>Check-out</Label>
                    <input type="date" value={form.endDate} min={form.serviceDate} disabled={readOnly} onChange={e => set('endDate', e.target.value)} className={inputCls} />
                  </div>
                )}
                <div>
                  <Label>{form.kind === 'HOTEL' ? 'Check-in time' : 'From'}</Label>
                  <TimeInput value={form.timeFrom} disabled={readOnly} onChange={v => set('timeFrom', v)} />
                </div>
                <div>
                  <Label>{form.kind === 'HOTEL' ? 'Check-out time' : 'To'}</Label>
                  <TimeInput value={form.timeTo} disabled={readOnly} onChange={v => set('timeTo', v)} />
                </div>
                {!multiTickets && (
                  <>
                    <Stepper label="Adults" value={form.adults} disabled={readOnly} onChange={v => set('adults', v)} />
                    <Stepper label="Children" value={form.children} disabled={readOnly} onChange={v => set('children', v)} />
                    {form.kind === 'TICKET' && <Stepper label="Tickets" min={1} value={form.quantity} disabled={readOnly} onChange={v => set('quantity', v)} />}
                  </>
                )}
              </div>
              {booking.childAges && <p className="mt-2 text-[11px] text-slate-400"><Users className="mr-1 inline h-3 w-3" />Child age: {booking.childAges}</p>}
            </Section>

            <Section icon={Sparkles} title={isSicForm ? 'What the SIC tour includes' : `${k.label} details`}>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {KIND_FIELDS[form.kind].filter(f => !f.hidden).map(f => (
                  <div key={f.key} className={cn(f.span === 3 ? 'md:col-span-3' : f.span === 2 ? 'md:col-span-2' : '')}>
                    {f.type !== 'toggle' && <Label>{f.label}</Label>}
                    {f.type === 'text' && (
                      <input value={String(form.meta[f.key] ?? '')} disabled={readOnly} placeholder={f.placeholder}
                        onChange={e => setMeta(f.key, e.target.value || null)} className={inputCls} />
                    )}
                    {f.type === 'chips' && (
                      <Chips options={f.options ?? []} disabled={readOnly} value={(form.meta[f.key] as string) ?? null} onChange={v => setMeta(f.key, v)} />
                    )}
                    {f.type === 'multi' && (
                      <MultiChips options={f.options ?? []} disabled={readOnly} value={(form.meta[f.key] as string) ?? null} onChange={v => setMeta(f.key, v)} />
                    )}
                    {f.type === 'select' && (
                      <select value={String(form.meta[f.key] ?? '')} disabled={readOnly} onChange={e => setMeta(f.key, e.target.value || null)} className={inputCls}>
                        <option value="">—</option>
                        {(f.options ?? []).map(o => <option key={o}>{o}</option>)}
                      </select>
                    )}
                    {f.type === 'toggle' && (
                      <div className="pt-5"><Toggle label={f.label} disabled={readOnly} value={form.meta[f.key] === true} onChange={v => setMeta(f.key, v)} /></div>
                    )}
                  </div>
                ))}
              </div>
            </Section>

            <Section icon={Wallet} title="Booking status & cost">
              <StatusStepper value={form.status} disabled={readOnly} onChange={s => set('status', s)} />
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <Label>Supplier confirmation no.</Label>
                  <input value={form.confirmationRef} disabled={readOnly} onChange={e => set('confirmationRef', e.target.value)} className={inputCls} placeholder="e.g. COZY-15122" />
                </div>
                {!multiTickets && (
                  <div>
                    <Label>Cost (total)</Label>
                    <div className="flex">
                      <input value={form.costAmount} disabled={readOnly} onChange={e => set('costAmount', e.target.value)} className={cn(inputCls, 'rounded-r-none')} placeholder="0" />
                      <select value={form.currency} disabled={readOnly} onChange={e => set('currency', e.target.value)}
                        className="rounded-r-lg border border-l-0 border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-600">
                        {CURRENCIES.map(c => <option key={c}>{c}</option>)}
                      </select>
                    </div>
                    {sicAuto !== null && (
                      <p className="mt-1 text-[10.5px] text-slate-500">
                        {s2n(form.adults) ?? 0} × {formatMoneyShort(form.meta.rateAdult)}
                        {(s2n(form.children) ?? 0) > 0 && ` + ${s2n(form.children)} × ${formatMoneyShort(form.meta.rateChild ?? form.meta.rateAdult)}`}
                        {form.costAmount !== lastAutoCost.current && (
                          <button type="button" onClick={() => { lastAutoCost.current = null; set('costAmount', '') }}
                            className="ml-1.5 font-semibold text-fuchsia-700 hover:underline">use rates</button>
                        )}
                      </p>
                    )}
                  </div>
                )}
                <div className={multiTickets ? 'sm:col-span-2' : ''}>
                  <Label>Notes</Label>
                  <input value={form.notes} disabled={readOnly} onChange={e => set('notes', e.target.value)} className={inputCls} placeholder="Shown on the supplier request" />
                </div>
              </div>
              {target.type === 'edit' && (
                <p className="mt-3 text-[11px] text-slate-400">
                  Added by {target.service.createdByName ?? '—'} · {new Date(target.service.createdAt).toLocaleString()}
                  {target.service.requestedAt && ` · requested ${new Date(target.service.requestedAt).toLocaleString()}`}
                  {target.service.confirmedAt && ` · confirmed ${new Date(target.service.confirmedAt).toLocaleString()}`}
                  {target.service.updatedByName && ` · last edit ${target.service.updatedByName}`}
                </p>
              )}
            </Section>

            {isSicForm && canEdit && (
              <SaveTemplateBox value={saveTpl} applied={appliedTemplate} disabled={saving}
                onChange={v => setSaveTpl(v.on && !v.name.trim() ? { ...v, name: v.mode === 'update' && appliedTemplate ? appliedTemplate.name : form.title } : v)} />
            )}
          </div>

          {/* ── Live supplier request ── */}
          <aside className="flex min-h-0 flex-col border-t border-slate-200 bg-gradient-to-b from-slate-900 to-slate-800 p-4 text-slate-100 lg:border-l lg:border-t-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
                <Send className="h-3.5 w-3.5" /> Supplier request
              </p>
              <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-semibold', form.status === 'CANCELLED' ? 'bg-rose-500/20 text-rose-200' : 'bg-white/10 text-slate-300')}>
                {form.status === 'CANCELLED' ? 'Cancellation' : 'Booking'}
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                <div className="flex rounded-lg bg-white/10 p-0.5" role="group" aria-label="Request language">
                  {REQUEST_LANGS.map(l => (
                    <button key={l.value} type="button" onClick={() => chooseLang(l.value)}
                      className={cn('rounded-md px-2 py-0.5 text-[10px] font-semibold', reqLang === l.value ? 'bg-white text-slate-900' : 'text-slate-300 hover:text-white')}>
                      {l.value === 'en' ? 'EN' : l.value === 'vi' ? 'VI' : 'VI + EN'}
                    </button>
                  ))}
                </div>
                <div className="flex rounded-lg bg-white/10 p-0.5" role="group" aria-label="Request view">
                  <button type="button" onClick={() => chooseView('email')} title="As the supplier sees the email"
                    className={cn('flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold', reqView === 'email' ? 'bg-white text-slate-900' : 'text-slate-300 hover:text-white')}>
                    <Mail className="h-3 w-3" />Email
                  </button>
                  <button type="button" onClick={() => chooseView('text')} title="Plain text, as Copy and WhatsApp send it"
                    className={cn('flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold', reqView === 'text' ? 'bg-white text-slate-900' : 'text-slate-300 hover:text-white')}>
                    <FileText className="h-3 w-3" />Text
                  </button>
                </div>
              </div>
            </div>
            {reqView === 'email' && requestDoc ? (
              <RequestEmailCard doc={requestDoc} to={form.contactEmail} kind={form.kind} />
            ) : (
              <pre className="min-h-[180px] flex-1 overflow-auto whitespace-pre-wrap rounded-xl bg-black/30 p-3 font-sans text-[12px] leading-relaxed text-slate-100 ring-1 ring-white/10">
                {preview}
              </pre>
            )}
            <div className="mt-3 grid grid-cols-3 gap-2">
              <button type="button" onClick={copy}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2 py-2 text-xs font-semibold hover:bg-white/20">
                <ClipboardCopy className="h-3.5 w-3.5" /> Copy
              </button>
              <a href={wa ?? undefined} target="_blank" rel="noreferrer"
                aria-disabled={!wa} onClick={e => { if (!wa) { e.preventDefault(); toast.info('Add the supplier phone first') } }}
                className={cn('flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold', wa ? 'bg-emerald-500 text-white hover:bg-emerald-600' : 'bg-white/5 text-slate-500')}>
                <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
              </a>
              {target.type === 'edit' && onSendEmail && canEdit && state.requestsInstalled ? (
                <button type="button" onClick={() => onSendEmail(target.service)}
                  title="Email the supplier from OPS with a Confirm link — their answer updates this chart"
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-2 py-2 text-xs font-semibold text-white hover:bg-sky-600">
                  <Send className="h-3.5 w-3.5" /> Send email
                </button>
              ) : (
                <a href={mail ?? undefined}
                  aria-disabled={!mail} onClick={e => { if (!mail) { e.preventDefault(); toast.info(isCreate ? 'Save first, then send the email' : 'Add the supplier email first') } }}
                  className={cn('flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold', mail ? 'bg-sky-500 text-white hover:bg-sky-600' : 'bg-white/5 text-slate-500')}>
                  <Mail className="h-3.5 w-3.5" /> Email
                </a>
              )}
            </div>
            <p className="mt-2 text-[10px] leading-snug text-slate-400">
              WhatsApp opens on your device with this text ready. &quot;Save · Request &amp; email&quot; emails the supplier from OPS straight away.
            </p>
          </aside>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-white px-5 py-3">
          {target.type === 'edit' && canEdit && (
            confirmDelete ? (
              <span className="flex items-center gap-2 text-xs">
                <span className="text-rose-600">Remove this {k.label.toLowerCase()}?</span>
                <button onClick={remove} disabled={saving} className="rounded-md bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700">Remove</button>
                <button onClick={() => setConfirmDelete(false)} className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100">Keep</button>
              </span>
            ) : (
              <button onClick={() => setConfirmDelete(true)} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </button>
            )
          )}
          <span className="hidden text-[10px] text-slate-400 md:inline">Ctrl + Enter to save</span>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={onClose} disabled={saving} className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">
              {canEdit ? 'Cancel' : 'Close'}
            </button>
            {canEdit && form.status === 'PLANNED' && (
              <button onClick={() => save('request')} disabled={saving}
                className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 hover:bg-amber-100"
                title="Save, mark Requested, email the supplier from OPS and copy the request">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Save · Request & email
              </button>
            )}
            {canEdit && (
              <button onClick={() => save()} disabled={saving}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {isCreate ? (multiTickets && tickets.length > 1 ? `Add ${tickets.filter(t => t.title.trim()).length} tickets` : 'Add') : 'Save'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

const formatMoneyShort = (v: unknown) => {
  const n = s2n(String(v ?? ''))
  return n === null ? '0' : n.toLocaleString('en-US')
}

const REQ_LANG_KEY = 'vn-services:request-lang'
const REQ_VIEW_KEY = 'vn-services:request-view'

/** The supplier request as the supplier will see it in their inbox. */
function RequestEmailCard({ doc, to, kind }: { doc: SupplierRequestDoc; to: string; kind: ServiceKind }) {
  const k = KIND_CONFIG[kind]
  const KindIcon = KIND_ICON[kind]
  const lines = (t: string) => t.split('\n').map((l, i) => <span key={i} className={cn('block', i > 0 && 'text-slate-500')}>{l}</span>)
  return (
    <div className="min-h-[180px] flex-1 overflow-auto rounded-xl bg-white text-slate-800 shadow-lg ring-1 ring-white/10">
      {/* Inbox header */}
      <div className="space-y-0.5 border-b border-slate-100 px-4 py-2.5 text-[11px] text-slate-500">
        <p><span className="inline-block w-12 font-semibold text-slate-400">To</span>{to.trim() || <span className="italic text-slate-400">supplier email not set</span>}</p>
        <p className="truncate"><span className="inline-block w-12 font-semibold text-slate-400">Subject</span><span className="font-semibold text-slate-800">{doc.subject}</span></p>
      </div>
      {/* Brand band */}
      <div className={cn('flex items-center gap-2 px-4 py-3 text-white', doc.cancel ? 'bg-gradient-to-r from-rose-600 to-rose-500' : 'bg-gradient-to-r from-teal-700 to-emerald-600')}>
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15"><KindIcon className="h-4 w-4" /></span>
        <div className="min-w-0">
          <p className="text-[13px] font-extrabold tracking-wide">{doc.sender}</p>
          <p className="text-[10px] uppercase tracking-wider text-white/80">{doc.cancel ? 'Cancellation request' : `${k.label} booking request`}</p>
        </div>
      </div>
      <div className="space-y-3 px-4 py-3 text-[12.5px] leading-relaxed">
        <p className="font-semibold">{lines(doc.greeting)}</p>
        <p>{lines(doc.intro)}</p>
        <table className="w-full overflow-hidden rounded-lg text-[12px] ring-1 ring-slate-200">
          <tbody>
            {doc.rows.map((r, i) => (
              <tr key={i} className={i % 2 ? 'bg-white' : 'bg-slate-50'}>
                <td className="w-[38%] border-r border-slate-200 px-2.5 py-1.5 align-top font-medium text-slate-500">{r.label}</td>
                <td className="px-2.5 py-1.5 align-top font-semibold text-slate-800">{r.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>{lines(doc.closing)}</p>
        <p>{doc.signOff},<br /><span className="font-bold text-teal-700">{doc.sender}</span></p>
      </div>
    </div>
  )
}
