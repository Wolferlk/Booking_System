'use client'

/**
 * VN Suppliers → Settings. Everyone on the desk can read them; admins change them.
 *   - VN services on agendas: on / off
 *   - Email brand: Asia Charm or Aahaas logo (+ upload a logo per brand), sender name
 *   - Default CC on every request, guest contact in emails
 *   - Supplier workbook link + daily sync hour
 *   - AI reading of supplier replies (+ auto-apply), decline alerts
 */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  Bell, Bot, Check, FileSpreadsheet, ImageUp, Loader2, Lock, Mail, Power, RotateCcw, Save, ShieldCheck,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  BRANDS, DEFAULT_SUPPLIER_SHEET_URL, logoFor, senderFor, type VnBrand, type VnServicesSettings,
} from '@/lib/vn-services/settings-shared'

const inputCls = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-teal-400 focus:outline-none focus:ring-2 focus:ring-teal-100 disabled:bg-slate-50 disabled:text-slate-500'

export default function SettingsPanel({ onSaved }: { onSaved?: (s: VnServicesSettings) => void }) {
  const [s, setS] = useState<VnServicesSettings | null>(null)
  const [orig, setOrig] = useState<string>('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState<VnBrand | null>(null)
  const [ccText, setCcText] = useState('')
  const [notifyText, setNotifyText] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadFor = useRef<VnBrand>('ASIA_CHARM')

  const take = (d: { settings: VnServicesSettings; isAdmin: boolean }) => {
    setS(d.settings); setIsAdmin(d.isAdmin); setOrig(JSON.stringify(d.settings))
    setCcText(d.settings.defaultCc.join(', ')); setNotifyText(d.settings.notifyEmails.join(', '))
    onSaved?.(d.settings)
  }

  useEffect(() => {
    fetch('/api/vn-suppliers/settings').then(r => r.json()).then(j => { if (j.success) take(j.data); else toast.error(j.error || 'Could not load settings') })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!s) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>

  const list = (t: string) => t.split(/[,;\s]+/).map(x => x.trim()).filter(Boolean)
  const draft: VnServicesSettings = { ...s, defaultCc: list(ccText), notifyEmails: list(notifyText) }
  const dirty = JSON.stringify(draft) !== orig
  const set = <K extends keyof VnServicesSettings>(k: K, v: VnServicesSettings[K]) => setS(x => (x ? { ...x, [k]: v } : x))
  const ro = !isAdmin

  const save = async () => {
    setBusy(true)
    try {
      const { logos: _logos, ...rest } = draft
      const j = await fetch('/api/vn-suppliers/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rest) }).then(r => r.json())
      if (!j.success) { toast.error(j.error || 'Could not save'); return }
      toast.success('Settings saved')
      take(j.data)
    } finally {
      setBusy(false)
    }
  }

  const upload = async (file: File) => {
    const brand = uploadFor.current
    setUploading(brand)
    try {
      const fd = new FormData()
      fd.append('brand', brand)
      fd.append('file', file)
      const j = await fetch('/api/vn-suppliers/logo', { method: 'POST', body: fd }).then(r => r.json())
      if (!j.success) { toast.error(j.error || 'Upload failed'); return }
      toast.success(`${BRANDS[brand].label} logo saved`)
      // keep unsaved edits, take the new logos only
      setS(x => (x ? { ...x, logos: j.data.settings.logos } : x))
      setOrig(o => JSON.stringify({ ...JSON.parse(o), logos: j.data.settings.logos }))
    } finally {
      setUploading(null)
    }
  }
  const resetLogo = async (brand: VnBrand) => {
    const j = await fetch(`/api/vn-suppliers/logo?brand=${brand}`, { method: 'DELETE' }).then(r => r.json())
    if (!j.success) { toast.error(j.error || 'Failed'); return }
    setS(x => (x ? { ...x, logos: j.data.settings.logos } : x))
    setOrig(o => JSON.stringify({ ...JSON.parse(o), logos: j.data.settings.logos }))
  }

  const previewLogo = logoFor(draft)

  return (
    <div className="space-y-5 pb-24">
      {ro && (
        <p className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          <Lock className="h-4 w-4" />Only a Country Admin (Vietnam) or Ultra admin can change these.
        </p>
      )}

      {/* On / off */}
      <Card icon={Power} title="VN services on agendas" tone="teal">
        <Toggle value={s.enabled} disabled={ro} onChange={v => set('enabled', v)}
          label={s.enabled ? 'On — Vietnam agendas show Transport · Restaurant · Hotel · Day cruise · Tickets and the Request panel' : 'Off — hidden on every agenda (nothing is deleted; supplier replies are not read)'} />
      </Card>

      {/* Brand */}
      <Card icon={Mail} title="Supplier email brand" tone="sky" hint="The logo and name on every availability request">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {(Object.keys(BRANDS) as VnBrand[]).map(b => {
            const on = s.brand === b
            const logo = s.logos[b] || BRANDS[b].defaultLogo
            return (
              <div key={b} role="button" tabIndex={0} onClick={() => !ro && set('brand', b)}
                onKeyDown={e => { if (!ro && (e.key === 'Enter' || e.key === ' ')) set('brand', b) }}
                className={cn('relative rounded-2xl border-2 p-4 text-left transition-all', on ? 'border-teal-500 bg-teal-50/50 shadow-md' : 'border-slate-200 hover:border-slate-300', ro ? 'cursor-default' : 'cursor-pointer')}>
                {on && <span className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full bg-teal-600 text-white"><Check className="h-4 w-4" /></span>}
                <p className="text-sm font-bold text-slate-800">{BRANDS[b].label}</p>
                <div className="mt-3 flex h-20 items-center justify-center rounded-xl border border-slate-200 bg-white px-4">
                  {logo
                    ? <img src={logo} alt={BRANDS[b].label} className="max-h-14 max-w-full object-contain" />
                    : <span className="text-xl font-extrabold tracking-[0.2em] text-teal-700">{BRANDS[b].sender}</span>}
                </div>
                <p className="mt-2 text-[11px] text-slate-500">{logo ? (s.logos[b] ? 'Uploaded logo' : 'Built-in logo') : 'No logo file yet — the name is shown as a text logo'}</p>
                {!ro && (
                  <div className="mt-2 flex gap-1.5" onClick={e => e.stopPropagation()}>
                    <button type="button" onClick={() => { uploadFor.current = b; fileRef.current?.click() }} disabled={!!uploading}
                      className="flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                      {uploading === b ? <Loader2 className="h-3 w-3 animate-spin" /> : <ImageUp className="h-3 w-3" />}Upload logo
                    </button>
                    {s.logos[b] && (
                      <button type="button" onClick={() => void resetLogo(b)} className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100">
                        <RotateCcw className="h-3 w-3" />Default
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Sender name <span className="font-normal normal-case text-slate-400">— blank = {BRANDS[s.brand].sender}</span></span>
            <input value={s.senderName ?? ''} disabled={ro} onChange={e => set('senderName', e.target.value || null)} placeholder={BRANDS[s.brand].sender} className={inputCls} />
          </label>
          <div>
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Email header preview</span>
            <div className="flex h-[42px] items-center rounded-lg border-b-[3px] border-teal-700 bg-white px-3 ring-1 ring-slate-200">
              {previewLogo ? <img src={previewLogo} alt="" className="max-h-8 object-contain" /> : <span className="text-base font-extrabold tracking-[0.15em] text-teal-700">{senderFor(draft)}</span>}
              <span className="ml-auto text-[11px] text-slate-400">{senderFor(draft)} - VN12345 - …</span>
            </div>
          </div>
        </div>
      </Card>

      {/* Email defaults */}
      <Card icon={ShieldCheck} title="Request email defaults" tone="indigo">
        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Default CC <span className="font-normal normal-case text-slate-400">— filled in on every request (staff can still change it)</span></span>
          <input value={ccText} disabled={ro} onChange={e => setCcText(e.target.value)} placeholder="vn.desk@…, ops@…" className={inputCls} />
        </label>
        <div className="mt-3">
          <Toggle value={s.includeGuestContact} disabled={ro} onChange={v => set('includeGuestContact', v)}
            label="Put the lead guest's phone / email in supplier emails (and on the confirm page)" />
        </div>
      </Card>

      {/* Sheet */}
      <Card icon={FileSpreadsheet} title="Supplier workbook (SharePoint)" tone="emerald" hint="Read-only — OPS never writes to it">
        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Share link</span>
          <input value={s.supplierSheetUrl ?? ''} disabled={ro} onChange={e => set('supplierSheetUrl', e.target.value || null)} placeholder={DEFAULT_SUPPLIER_SHEET_URL} className={inputCls} />
        </label>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <Toggle value={s.sheetSyncDaily} disabled={ro} onChange={v => set('sheetSyncDaily', v)} label="Re-read once a day" />
          <label className="flex items-center gap-2 text-sm text-slate-600">
            from
            <select value={s.sheetSyncHour} disabled={ro || !s.sheetSyncDaily} onChange={e => set('sheetSyncHour', Number(e.target.value))}
              className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
            </select>
            Vietnam time
          </label>
        </div>
      </Card>

      {/* AI */}
      <Card icon={Bot} title="Supplier replies — AI" tone="violet" hint="OpenAI reads each new email reply to a request and decides approve / reject">
        <div className="space-y-3">
          <Toggle value={s.aiReplyCheck} disabled={ro} onChange={v => set('aiReplyCheck', v)} label="Read supplier email replies with AI (every 10 minutes, and when an agenda is opened)" />
          <Toggle value={s.aiAutoApply} disabled={ro || !s.aiReplyCheck} onChange={v => set('aiAutoApply', v)}
            label="Apply confident readings straight away (≥ 75% sure) — off = staff press “Accept AI”" />
        </div>
      </Card>

      {/* Notify */}
      <Card icon={Bell} title="When a supplier declines" tone="rose">
        <Toggle value={s.notifyOnDecline} disabled={ro} onChange={v => set('notifyOnDecline', v)} label="Email the person who sent the request (and the list below) so they can reassign" />
        <label className="mt-3 block">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Also alert</span>
          <input value={notifyText} disabled={ro || !s.notifyOnDecline} onChange={e => setNotifyText(e.target.value)} placeholder="vn.lead@…" className={inputCls} />
        </label>
      </Card>

      {isAdmin && (
        <div className={cn('fixed bottom-5 right-6 z-30 flex items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-white shadow-2xl transition-all',
          dirty ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-6 opacity-0')}>
          <span className="text-sm">Unsaved changes</span>
          <button onClick={() => { const o = JSON.parse(orig) as VnServicesSettings; setS(o); setCcText(o.defaultCc.join(', ')); setNotifyText(o.notifyEmails.join(', ')) }}
            className="rounded-lg px-3 py-1.5 text-sm text-slate-300 hover:bg-white/10">Undo</button>
          <button onClick={save} disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-teal-500 px-4 py-1.5 text-sm font-semibold hover:bg-teal-400 disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save
          </button>
        </div>
      )}
    </div>
  )
}

function Card({ icon: Icon, title, hint, tone, children }: { icon: typeof Mail; title: string; hint?: string; tone: string; children: React.ReactNode }) {
  const t: Record<string, string> = {
    teal: 'bg-teal-100 text-teal-700', sky: 'bg-sky-100 text-sky-700', indigo: 'bg-indigo-100 text-indigo-700',
    emerald: 'bg-emerald-100 text-emerald-700', violet: 'bg-violet-100 text-violet-700', rose: 'bg-rose-100 text-rose-700',
  }
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-3">
        <span className={cn('flex h-9 w-9 items-center justify-center rounded-xl', t[tone])}><Icon className="h-[18px] w-[18px]" /></span>
        <div>
          <h3 className="text-sm font-bold text-slate-800">{title}</h3>
          {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

function Toggle({ value, onChange, label, disabled }: { value: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={() => onChange(!value)} className="flex items-center gap-3 text-left disabled:cursor-not-allowed disabled:opacity-60">
      <span className={cn('relative h-6 w-11 flex-shrink-0 rounded-full transition-colors', value ? 'bg-teal-600' : 'bg-slate-300')}>
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', value ? 'translate-x-[22px]' : 'translate-x-0.5')} />
      </span>
      <span className="text-sm text-slate-700">{label}</span>
    </button>
  )
}
