'use client'

/** AI Mails — small building blocks: avatar, sandboxed mail body, address chips, CC Team drawer. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Lock, X, Plus, Users, Loader2, Trash2, ShieldCheck, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { gradientFor, initials, isEmail, splitQuoted } from '@/lib/ai-mails/shared'

// ─── Avatar ───────────────────────────────────────────────────────────────────
export function Avatar({ name, seed, size = 'md', us = false }: { name: string | null | undefined; seed?: string; size?: 'sm' | 'md' | 'lg'; us?: boolean }) {
  const dim = size === 'sm' ? 'w-7 h-7 text-[10px]' : size === 'lg' ? 'w-11 h-11 text-sm' : 'w-9 h-9 text-xs'
  const grad = us ? 'from-violet-600 to-indigo-600' : gradientFor(seed || name || '?')
  return (
    <span className={`${dim} shrink-0 rounded-full bg-gradient-to-br ${grad} text-white font-bold grid place-items-center shadow-sm ring-2 ring-white`}>
      {us ? 'AH' : initials(name)}
    </span>
  )
}

// ─── Mail body (sandboxed iframe, no scripts) ─────────────────────────────────
const FRAME_CSS = `
  html,body{margin:0;padding:0;background:#fff}
  body{font-family:'Segoe UI',system-ui,-apple-system,Arial,sans-serif;font-size:14px;line-height:1.55;color:#1e293b;word-wrap:break-word;overflow-wrap:anywhere}
  img{max-width:100%;height:auto}
  table{max-width:100%}
  a{color:#6d28d9}
  blockquote{margin:0 0 0 8px;padding-left:10px;border-left:3px solid #e2e8f0;color:#475569}
  p{margin:0 0 10px}
`

function Frame({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [h, setH] = useState(60)
  const measure = useCallback(() => {
    const doc = ref.current?.contentDocument
    if (!doc?.body) return
    // Measure the content wrapper, not the document: the document is never shorter than the frame itself.
    const box = doc.getElementById('m')
    const content = box ? box.getBoundingClientRect().height : doc.body.scrollHeight
    setH(Math.min(Math.max(Math.ceil(content), 24) + 6, 4000))
  }, [])
  useEffect(() => {
    const t1 = setTimeout(measure, 150)
    const t2 = setTimeout(measure, 900)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [html, measure])
  const srcDoc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>${FRAME_CSS}</style></head><body><div id="m" style="display:flow-root">${html}</div></body></html>`
  return (
    <iframe ref={ref} title="Email" srcDoc={srcDoc} onLoad={measure}
      // No allow-scripts: email HTML can never run code. allow-same-origin only lets us read its height.
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      className="w-full border-0 block" style={{ height: h }} />
  )
}

export function MailBody({ html, text }: { html: string; text: string }) {
  const [showQuoted, setShowQuoted] = useState(false)
  if (!html?.trim()) {
    return <div className="whitespace-pre-wrap text-sm text-slate-700 leading-relaxed">{text || <span className="italic text-slate-400">(empty message)</span>}</div>
  }
  const { main, quoted } = splitQuoted(html)
  return (
    <div data-theme-keep className="bg-white rounded-lg">
      <Frame html={main || html} />
      {quoted && (
        <div className="mt-1">
          <button type="button" onClick={() => setShowQuoted(v => !v)}
            className="inline-flex items-center gap-1 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 text-[11px] font-semibold px-2.5 py-0.5"
            title={showQuoted ? 'Hide the earlier mails quoted underneath' : 'Show the earlier mails quoted underneath'}>
            ••• {showQuoted ? 'Hide quoted history' : 'Show quoted history'}
          </button>
          {showQuoted && <div className="mt-2 opacity-80"><Frame html={quoted} /></div>}
        </div>
      )}
    </div>
  )
}

// ─── Address chips ────────────────────────────────────────────────────────────
export function AddressChips({
  label, values, onChange, locked = [], placeholder, tone = 'violet', suggestions = [],
}: {
  label: string
  values: string[]
  onChange: (v: string[]) => void
  locked?: { email: string; name?: string }[]
  placeholder?: string
  tone?: 'violet' | 'sky'
  suggestions?: string[]
}) {
  const [draft, setDraft] = useState('')
  const has = (a: string) => values.some(v => v.toLowerCase() === a.toLowerCase()) || locked.some(l => l.email.toLowerCase() === a.toLowerCase())
  const add = (raw: string) => {
    const parts = raw.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)
    const good = parts.filter(isEmail).filter(a => !has(a))
    const bad = parts.filter(p => !isEmail(p))
    if (good.length) onChange([...values, ...good])
    if (bad.length) toast.error(`Not an email address: ${bad.join(', ')}`)
    setDraft(bad.join(' '))
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (['Enter', ',', ';', 'Tab'].includes(e.key) && draft.trim()) { e.preventDefault(); add(draft) }
    else if (e.key === 'Backspace' && !draft && values.length) onChange(values.slice(0, -1))
  }
  const chip = tone === 'violet' ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-sky-50 text-sky-700 border-sky-200'
  const offer = suggestions.filter(s => !has(s)).slice(0, 6)
  return (
    <div className="flex items-start gap-2 py-1.5">
      <span className="w-8 shrink-0 pt-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</span>
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-1">
          {locked.map(l => (
            <span key={l.email} title={`${l.name ? `${l.name} · ` : ''}Team copy — added to every mail (Mail Box → internal list)`}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 text-slate-600 px-2 py-0.5 text-xs">
              <Lock className="w-3 h-3 opacity-60" /> {l.email}
            </span>
          ))}
          {values.map(v => (
            <span key={v} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${chip}`}>
              {v}
              <button type="button" onClick={() => onChange(values.filter(x => x !== v))} className="opacity-60 hover:opacity-100" aria-label={`Remove ${v}`}>
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          <input value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={onKey} onBlur={() => draft.trim() && add(draft)}
            placeholder={placeholder ?? 'Add email…'}
            className="flex-1 min-w-[140px] bg-transparent border-0 p-0 py-1 text-xs outline-none focus:ring-0 placeholder:text-slate-400" />
        </div>
        {offer.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {offer.map(s => (
              <button key={s} type="button" onClick={() => onChange([...values, s])}
                className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-slate-300 text-slate-500 hover:text-violet-700 hover:border-violet-300 px-2 py-0.5 text-[11px]">
                <Plus className="w-3 h-3" /> {s}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── CC Team drawer (Mail Box internal list) ──────────────────────────────────
interface Recipient { id: string; name: string; email: string; team: string | null; alwaysCc: boolean; isActive: boolean }

export function TeamCcDrawer({ open, onClose, canManage, onChanged }: { open: boolean; onClose: () => void; canManage: boolean; onChanged?: () => void }) {
  const [rows, setRows] = useState<Recipient[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', email: '', team: '' })

  const load = useCallback(async () => {
    const r = await fetch('/api/mailbox/internal').then(x => x.json()).catch(() => null)
    setRows(r?.success ? r.data.recipients : [])
  }, [])
  useEffect(() => { if (open) load() }, [open, load])

  const call = async (key: string, url: string, init: RequestInit) => {
    setBusy(key)
    try {
      const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } }).then(x => x.json())
      if (!r.success) throw new Error(r.error || 'Failed')
      toast.success(r.message || 'Saved')
      await load(); onChanged?.()
      return true
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed')
      return false
    } finally { setBusy(null) }
  }

  if (!open) return null
  const active = (rows ?? []).filter(r => r.isActive)
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="CC Team">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]" onClick={onClose} />
      <aside className="relative w-full max-w-md h-full bg-white shadow-2xl flex flex-col">
        <div className="px-5 py-4 bg-gradient-to-r from-violet-600 via-fuchsia-600 to-indigo-600 text-white" data-theme-keep>
          <div className="flex items-center justify-between">
            <h2 className="font-bold flex items-center gap-2"><Users className="w-5 h-5" /> CC Team</h2>
            <button type="button" onClick={onClose} className="rounded-full p-1 hover:bg-white/20" aria-label="Close"><X className="w-4 h-4" /></button>
          </div>
          <p className="text-xs text-white/80 mt-1">Everyone marked <b>Always CC</b> is copied on every mail sent from AI Mails and Mail Box. The server adds them even if removed in the composer.</p>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {rows === null && <div className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>}
          {rows?.length === 0 && <p className="text-sm text-slate-500">Nobody on the list yet.</p>}
          {(rows ?? []).map(r => (
            <div key={r.id} className={`flex items-center gap-3 rounded-xl border p-3 ${r.isActive ? 'border-slate-200' : 'border-dashed border-slate-200 opacity-60'}`}>
              <Avatar name={r.name} seed={r.email} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-800 truncate">{r.name} {r.team && <span className="text-[10px] font-medium text-slate-400 ml-1">{r.team}</span>}</div>
                <div className="text-xs text-slate-500 truncate">{r.email}</div>
              </div>
              <button type="button" disabled={!canManage || busy === r.id}
                onClick={() => call(r.id, `/api/mailbox/internal/${r.id}`, { method: 'PATCH', body: JSON.stringify({ alwaysCc: !r.alwaysCc }) })}
                title={canManage ? 'Copy this person on every mail' : 'Only Mail Box managers can change this'}
                className={`text-[11px] font-bold rounded-full px-2.5 py-1 border transition ${r.alwaysCc ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-500 border-slate-200'} disabled:cursor-not-allowed`}>
                {busy === r.id ? <Loader2 className="w-3 h-3 animate-spin" /> : r.alwaysCc ? 'Always CC' : 'Suggested'}
              </button>
              {canManage && (
                <button type="button" disabled={busy === r.id} title="Remove from the list"
                  onClick={() => { if (confirm(`Remove ${r.email} from the CC team?`)) call(r.id, `/api/mailbox/internal/${r.id}`, { method: 'DELETE' }) }}
                  className="text-slate-400 hover:text-red-600 p-1"><Trash2 className="w-4 h-4" /></button>
              )}
            </div>
          ))}
        </div>
        {canManage ? (
          <form className="border-t border-slate-200 p-4 space-y-2"
            onSubmit={async e => {
              e.preventDefault()
              if (!form.name.trim() || !isEmail(form.email)) { toast.error('Name and a valid email are needed'); return }
              const ok = await call('new', '/api/mailbox/internal', { method: 'POST', body: JSON.stringify({ ...form, alwaysCc: true }) })
              if (ok) setForm({ name: '', email: '', team: '' })
            }}>
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wide">Add to CC team</div>
            <div className="grid grid-cols-2 gap-2">
              <input className="form-input !py-1.5 text-sm" placeholder="Name" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
              <input className="form-input !py-1.5 text-sm" placeholder="Team (optional)" value={form.team} onChange={e => setForm(f => ({ ...f, team: e.target.value }))} />
            </div>
            <input className="form-input !py-1.5 text-sm" placeholder="email@aahaas.com" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
            <button type="submit" disabled={busy === 'new'} className="btn-primary btn-sm w-full">
              {busy === 'new' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add · Always CC
            </button>
          </form>
        ) : (
          <div className="border-t border-slate-200 p-4 text-xs text-slate-500 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-slate-400" /> {active.filter(r => r.alwaysCc).length} people are copied on every mail. Booking Team, Accounts and admins can change the list.
          </div>
        )}
      </aside>
    </div>
  )
}

export function EmptyState({ icon = <Mail className="w-8 h-8" />, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center p-8">
      <div className="relative mb-4">
        <div className="absolute inset-0 rounded-full bg-gradient-to-br from-violet-400 to-fuchsia-400 blur-xl opacity-30" />
        <div className="relative w-16 h-16 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white grid place-items-center shadow-lg">{icon}</div>
      </div>
      <h3 className="font-bold text-slate-800">{title}</h3>
      {children && <div className="text-sm text-slate-500 mt-1 max-w-sm">{children}</div>}
    </div>
  )
}
