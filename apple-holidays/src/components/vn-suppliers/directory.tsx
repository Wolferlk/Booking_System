'use client'

/**
 * VN Suppliers → Directory: hotels, restaurants, day cruises, ticket and
 * transport suppliers. Rows from the desk's SharePoint workbook (synced daily,
 * or now) plus ones added here. The agenda's supplier picker reads this first.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import {
  CheckCircle2, CloudDownload, Eye, ExternalLink, FileSpreadsheet, Loader2, Mail, MapPin, Pencil, Phone, Plus, Power,
  Search, X, XCircle,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { KIND_CONFIG, SERVICE_KINDS, type ServiceKind, type SupplierSyncMeta, type VnSupplierRow } from '@/lib/vn-services/shared'
import { KindTile } from '@/components/agenda/vn-services/parts'
import type { SupplierPreview } from '@/lib/vn-services/suppliers'

type Data = { installed: boolean; suppliers: VnSupplierRow[]; sync: SupplierSyncMeta | null; canEdit: boolean; isAdmin: boolean }

const inputCls = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-100 disabled:bg-slate-50'

export default function SupplierDirectory() {
  const [data, setData] = useState<Data | null>(null)
  const [kind, setKind] = useState<ServiceKind | null>(null)
  const [q, setQ] = useState('')
  const [inactive, setInactive] = useState(false)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [editing, setEditing] = useState<VnSupplierRow | 'new' | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [preview, setPreview] = useState<SupplierPreview | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const j = await fetch(`/api/vn-suppliers?inactive=${inactive ? 1 : 0}`).then(r => r.json())
      if (j.success) setData(j.data)
      else toast.error(j.error || 'Could not load suppliers')
    } finally {
      setLoading(false)
    }
  }, [inactive])
  useEffect(() => { void load() }, [load])

  const sync = async () => {
    setSyncing(true)
    try {
      const j = await fetch('/api/vn-suppliers/sync', { method: 'POST' }).then(r => r.json())
      if (j.success) { toast.success(j.message || 'Synced'); void load() }
      else { toast.error(j.error || 'Sync failed'); void load() }
    } finally {
      setSyncing(false)
    }
  }

  // Reads the workbook and shows what a sync would do — writes nothing.
  const runPreview = async () => {
    setPreviewing(true)
    try {
      const j = await fetch('/api/vn-suppliers/sync').then(r => r.json())
      if (j.success) setPreview(j.data)
      else toast.error(j.error || 'Could not read the workbook')
    } finally {
      setPreviewing(false)
    }
  }

  const toggle = async (s: VnSupplierRow) => {
    const j = await fetch('/api/vn-suppliers', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: s.id, isActive: !s.isActive }),
    }).then(r => r.json())
    if (j.success) { toast.success(s.isActive ? `${s.name} switched off` : `${s.name} switched on`); void load() }
    else toast.error(j.error || 'Failed')
  }

  const all = useMemo(() => data?.suppliers ?? [], [data])
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const s of all) c[s.kind] = (c[s.kind] ?? 0) + 1
    return c
  }, [all])
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return all.filter(s => (!kind || s.kind === kind)
      && (!t || [s.name, s.contactName, s.city, s.email, s.phone, s.whatsapp].some(x => (x ?? '').toLowerCase().includes(t))))
  }, [all, kind, q])

  if (data && !data.installed) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">
        The supplier directory table is not on this database yet — run <code className="rounded bg-white px-1">prisma/sql/apply-vn-agenda-services.sh</code> first.
      </div>
    )
  }

  const sm = data?.sync
  return (
    <div className="space-y-4">
      {/* Sync card */}
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"><FileSpreadsheet className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-slate-800">Supplier workbook {sm?.fileName ? <span className="font-medium text-slate-500">· {sm.fileName}</span> : null}</p>
          {sm ? (
            <p className="text-xs text-slate-500">
              {sm.ok ? <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-emerald-500" /> : <XCircle className="mr-1 inline h-3.5 w-3.5 text-rose-500" />}
              Last {sm.trigger === 'daily' ? 'daily' : 'manual'} sync {new Date(sm.at).toLocaleString()}
              {sm.ok ? ` — +${sm.added} new, ${sm.updated} updated, ${sm.retired} no longer listed${sm.servicesUpdated ? `, ${sm.servicesUpdated} planned services got new contacts` : ''}` : ` — ${sm.error}`}
            </p>
          ) : <p className="text-xs text-slate-500">Not synced yet. Rows are read from every tab; the tab name (Hotels, Restaurant, Day Cruise…) sets the type.</p>}
          {sm?.ok && sm.tabs.length > 0 && (
            <p className="mt-1 text-[11px] text-slate-500">
              {sm.tabs.filter(t => !t.skipped).map(t => `${t.tab}: ${t.rows}`).join(' · ')}
            </p>
          )}
          {sm?.tabs.some(t => t.skipped) && (
            <p className="mt-1 text-[11px] text-amber-700">Skipped tabs: {sm.tabs.filter(t => t.skipped).map(t => `${t.tab} (${t.skipped})`).join(' · ')}</p>
          )}
        </div>
        {sm?.webUrl && (
          <a href={sm.webUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100">
            <ExternalLink className="h-3.5 w-3.5" />Open workbook
          </a>
        )}
        {data?.canEdit && (
          <button onClick={runPreview} disabled={previewing || syncing} title="Read the workbook and show what a sync would add, change and switch off. Nothing is saved."
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {previewing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}Preview
          </button>
        )}
        {data?.canEdit && (
          <button onClick={sync} disabled={syncing}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50">
            {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}Sync now
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setKind(null)} className={cn('rounded-full px-3 py-1.5 text-xs font-semibold', !kind ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50')}>
          All <span className="opacity-60">{all.length}</span>
        </button>
        {SERVICE_KINDS.map(k => (
          <button key={k} onClick={() => setKind(x => (x === k ? null : k))}
            className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold', kind === k ? 'border-slate-800 bg-slate-800 text-white' : KIND_CONFIG[k].tone.chip)}>
            {KIND_CONFIG[k].label} <span className="opacity-60">{counts[k] ?? 0}</span>
          </button>
        ))}
        <div className="relative ml-auto min-w-[220px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Name, city, phone, email…" className={cn(inputCls, 'py-1.5 pl-8')} />
        </div>
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={inactive} onChange={e => setInactive(e.target.checked)} />Show switched-off
        </label>
        {data?.canEdit && (
          <button onClick={() => setEditing('new')} className="flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700">
            <Plus className="h-3.5 w-3.5" />Add supplier
          </button>
        )}
      </div>

      {/* Cards */}
      {loading && !data ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
      ) : !shown.length ? (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white py-14 text-center text-sm text-slate-400">No suppliers match</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map(s => (
            <div key={s.id} className={cn('group rounded-2xl border bg-white p-4 shadow-sm transition-shadow hover:shadow-md', s.isActive ? 'border-slate-200' : 'border-dashed border-slate-300 opacity-60')}>
              <div className="flex items-start gap-3">
                <KindTile kind={s.kind} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-slate-900" title={s.name}>{s.name}</p>
                  <p className="truncate text-[11px] text-slate-500">
                    {KIND_CONFIG[s.kind].label}{s.city ? <> · <MapPin className="inline h-3 w-3" /> {s.city}</> : null}
                  </p>
                </div>
                <span className={cn('rounded-full px-1.5 py-px text-[10px] font-semibold', s.source === 'SHEET' ? 'bg-emerald-50 text-emerald-700' : 'bg-sky-50 text-sky-700')}
                  title={s.source === 'SHEET' ? `${s.sheetTab ?? ''} row ${s.sheetRow ?? ''}` : 'Added in OPS'}>
                  {s.source === 'SHEET' ? 'Sheet' : 'Manual'}
                </span>
              </div>
              <div className="mt-3 space-y-1 text-xs text-slate-600">
                {s.contactName && <p className="truncate">{s.contactName}</p>}
                {(s.phone || s.whatsapp) && <p className="flex items-center gap-1 truncate"><Phone className="h-3 w-3 text-slate-400" />{[s.phone, s.whatsapp && s.whatsapp !== s.phone ? `WA ${s.whatsapp}` : null].filter(Boolean).join(' · ')}</p>}
                {s.email && <p className="flex items-center gap-1 truncate"><Mail className="h-3 w-3 text-slate-400" />{s.email}</p>}
                {!s.email && <p className="text-[11px] text-amber-600">No email — requests can&apos;t be emailed</p>}
              </div>
              {s.stats && s.stats.total > 0 && (
                <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-500">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.round((s.stats.confirmed / s.stats.total) * 100)}%` }} />
                  </div>
                  {s.stats.confirmed}/{s.stats.total} confirmed{s.stats.lastUsed ? ` · last ${s.stats.lastUsed}` : ''}
                </div>
              )}
              {data?.canEdit && (
                <div className="mt-3 flex gap-1.5 border-t border-slate-100 pt-2.5">
                  <button onClick={() => setEditing(s)} className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100">
                    <Pencil className="h-3 w-3" />{s.source === 'SHEET' ? 'Notes' : 'Edit'}
                  </button>
                  <button onClick={() => void toggle(s)} className={cn('flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold', s.isActive ? 'text-rose-600 hover:bg-rose-50' : 'text-emerald-600 hover:bg-emerald-50')}>
                    <Power className="h-3 w-3" />{s.isActive ? 'Switch off' : 'Switch on'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editing && <SupplierForm value={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load() }} />}
      {preview && <SyncPreview preview={preview} syncing={syncing} onClose={() => setPreview(null)} onSync={async () => { await sync(); setPreview(null) }} />}
    </div>
  )
}

function SupplierForm({ value, onClose, onSaved }: { value: VnSupplierRow | null; onClose: () => void; onSaved: () => void }) {
  const sheet = value?.source === 'SHEET'
  const [f, setF] = useState({
    kind: (value?.kind ?? 'TRANSPORT') as ServiceKind, name: value?.name ?? '', contactName: value?.contactName ?? '',
    phone: value?.phone ?? '', whatsapp: value?.whatsapp ?? '', email: value?.email ?? '', ccEmails: value?.ccEmails ?? '',
    city: value?.city ?? '', address: value?.address ?? '', notes: value?.notes ?? '',
  })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string) => setF(x => ({ ...x, [k]: v }))
  const save = async () => {
    setBusy(true)
    try {
      const body = sheet ? { id: value!.id, notes: f.notes } : { ...(value ? { id: value.id } : {}), ...f }
      const j = await fetch('/api/vn-suppliers', { method: value ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
      if (!j.success) { toast.error(j.error || 'Failed'); return }
      toast.success(j.message || 'Saved')
      onSaved()
    } finally {
      setBusy(false)
    }
  }
  const field = (k: keyof typeof f, label: string, ph = '') => (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</span>
      <input value={f[k]} disabled={sheet} onChange={e => set(k, e.target.value)} placeholder={ph} className={inputCls} />
    </label>
  )
  return createPortal(
    <div className="fixed inset-0 z-[80] flex justify-end bg-slate-900/30" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <header className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
          <KindTile kind={f.kind} />
          <h3 className="flex-1 text-base font-bold text-slate-900">{value ? value.name : 'New supplier'}</h3>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          {sheet && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">From the supplier workbook ({value?.sheetTab}, row {value?.sheetRow}). Change its details there — the next sync brings them in. Notes can be kept here.</p>}
          <div>
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Type</span>
            <div className="flex flex-wrap gap-1.5">
              {SERVICE_KINDS.map(k => (
                <button key={k} type="button" disabled={sheet} onClick={() => setF(x => ({ ...x, kind: k }))}
                  className={cn('rounded-full border px-2.5 py-1 text-xs font-semibold', f.kind === k ? 'border-slate-800 bg-slate-800 text-white' : KIND_CONFIG[k].tone.chip)}>
                  {KIND_CONFIG[k].label}
                </button>
              ))}
            </div>
          </div>
          {field('name', 'Name', 'Paradise Cruise')}
          {field('contactName', 'Contact person')}
          <div className="grid grid-cols-2 gap-3">{field('phone', 'Phone')}{field('whatsapp', 'WhatsApp / Zalo')}</div>
          {field('email', 'Booking email', 'booking@supplier.vn')}
          {field('ccEmails', 'Always CC', 'sales@…, ops@…')}
          <div className="grid grid-cols-2 gap-3">{field('city', 'City')}{field('address', 'Address')}</div>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Notes</span>
            <textarea value={f.notes} onChange={e => set('notes', e.target.value)} rows={3} className={inputCls} />
          </label>
        </div>
        <footer className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
          <button onClick={save} disabled={busy || (!sheet && !f.name.trim())}
            className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}Save
          </button>
        </footer>
      </aside>
    </div>,
    document.body,
  )
}

const CHANGE_CHIP: Record<'new' | 'updated' | 'same', string> = {
  new: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  updated: 'bg-amber-50 text-amber-700 ring-amber-200',
  same: 'bg-slate-50 text-slate-500 ring-slate-200',
}

/** What "Sync now" would do, read from the workbook and saved nowhere. */
function SyncPreview({ preview, syncing, onClose, onSync }: {
  preview: SupplierPreview; syncing: boolean; onClose: () => void; onSync: () => void
}) {
  const [kind, setKind] = useState<ServiceKind | null>(null)
  const [onlyChanges, setOnlyChanges] = useState(false)
  const { meta, suppliers, retire } = preview
  const rows = suppliers.filter(s => (!kind || s.kind === kind) && (!onlyChanges || s.change !== 'same'))
  const counts = Object.fromEntries(SERVICE_KINDS.map(k => [k, suppliers.filter(s => s.kind === k).length])) as Record<ServiceKind, number>
  return createPortal(
    <div className="fixed inset-0 z-[80] flex justify-end bg-slate-900/30" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="flex h-full w-full max-w-4xl flex-col bg-white shadow-2xl">
        <header className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
          <Eye className="h-5 w-5 text-slate-500" />
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-slate-900">Sync preview · {meta.fileName}</h3>
            <p className="text-xs text-slate-500">
              {suppliers.length} suppliers read — {meta.added} new, {meta.updated} changed, {retire.length} would be switched off. Nothing has been saved.
            </p>
          </div>
          <button onClick={onSync} disabled={syncing}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50">
            {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}Sync now
          </button>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {/* Per tab: which columns were used, what was not a supplier */}
          <section className="space-y-2">
            {meta.tabs.map(t => (
              <div key={t.tab} className={cn('rounded-xl border px-3 py-2 text-xs', t.skipped ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50')}>
                <p className="font-semibold text-slate-800">
                  {t.tab} <span className="font-normal text-slate-500">— {t.skipped ? t.skipped : `${t.rows} suppliers${t.mode === 'products' ? ' (from the product list)' : ''}`}</span>
                </p>
                {Object.keys(t.columns).length > 0 && (
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Columns: {Object.entries(t.columns).map(([f, h]) => `${f} ← "${h}"`).join(' · ')}
                  </p>
                )}
                {!!t.ignoredCount && (
                  <details className="mt-1 text-[11px] text-slate-600">
                    <summary className="cursor-pointer">{t.ignoredCount} rows are not suppliers</summary>
                    <ul className="mt-1 space-y-0.5">
                      {t.ignored?.map((i, n) => <li key={n}>Row {i.row}: “{i.value}” — {i.why}</li>)}
                    </ul>
                  </details>
                )}
              </div>
            ))}
          </section>

          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setKind(null)} className={cn('rounded-full px-3 py-1.5 text-xs font-semibold', !kind ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200')}>
              All <span className="opacity-60">{suppliers.length}</span>
            </button>
            {SERVICE_KINDS.map(k => (
              <button key={k} onClick={() => setKind(x => (x === k ? null : k))}
                className={cn('rounded-full border px-3 py-1.5 text-xs font-semibold', kind === k ? 'border-slate-800 bg-slate-800 text-white' : KIND_CONFIG[k].tone.chip)}>
                {KIND_CONFIG[k].label} <span className="opacity-60">{counts[k]}</span>
              </button>
            ))}
            <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-600">
              <input type="checkbox" checked={onlyChanges} onChange={e => setOnlyChanges(e.target.checked)} />Only new / changed
            </label>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-3 py-2">Supplier</th><th className="px-3 py-2">City</th><th className="px-3 py-2">Phone</th><th className="px-3 py-2">Email</th><th className="px-3 py-2">From</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(s => (
                  <tr key={s.key} className="align-top">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-semibold ring-1', CHANGE_CHIP[s.change])}>{s.change}</span>
                        <span className="font-semibold text-slate-800">{s.name}</span>
                        <span className="text-[10px] text-slate-400">{KIND_CONFIG[s.kind].label}</span>
                      </div>
                      {s.sheetNotes.length > 0 && <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">{s.sheetNotes.join(' · ')}</p>}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{s.city ?? '—'}</td>
                    <td className="px-3 py-2 text-slate-600">{s.phone ?? s.whatsapp ?? '—'}</td>
                    <td className="px-3 py-2 text-slate-600">{s.email ?? '—'}{s.ccEmails ? <span className="block text-slate-400">cc {s.ccEmails}</span> : null}</td>
                    <td className="px-3 py-2 text-slate-400">{s.sheetTab} r{s.sheetRow}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {retire.length > 0 && (
            <section className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              <p className="font-semibold">Would be switched off ({retire.length}) — in the directory from an earlier sync, not in the workbook now. Never deleted.</p>
              <p className="mt-1 text-[11px]">{retire.slice(0, 80).map(r => r.name).join(' · ')}{retire.length > 80 ? ' …' : ''}</p>
            </section>
          )}
        </div>
      </aside>
    </div>,
    document.body,
  )
}
