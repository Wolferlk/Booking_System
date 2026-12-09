'use client'

/**
 * CC chips for the agenda "Send via Email" modal. Pre-filled from
 * /api/bookings/[ref]/agenda/email-defaults (Settings → Agenda Email default
 * CCs + the booking's file handler); the desk removes or adds any before sending.
 */
import { useState } from 'react'
import { Loader2, UserCheck, X } from 'lucide-react'

export interface AgendaEmailDefaults {
  to: string | null
  cc: string[]
  fileHandler: { name: string; email: string | null; source: string | null } | null
  ccFileHandler: boolean
}

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/

export default function CcEmailField({ value, onChange, defaults, loading }: {
  value: string[]
  onChange: (next: string[]) => void
  defaults: AgendaEmailDefaults | null
  loading?: boolean
}) {
  const [draft, setDraft] = useState('')
  const [bad, setBad] = useState<string | null>(null)
  const fhEmail = defaults?.fileHandler?.email?.toLowerCase() ?? null

  function add(raw: string) {
    const parts = raw.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)
    if (!parts.length) return
    const invalid = parts.filter(p => !EMAIL_RE.test(p))
    const next = [...value]
    for (const p of parts) {
      if (EMAIL_RE.test(p) && !next.some(e => e.toLowerCase() === p.toLowerCase())) next.push(p)
    }
    onChange(next)
    setBad(invalid.length ? `Not an email: ${invalid.join(', ')}` : null)
    setDraft(invalid.join(' '))
  }

  const fh = defaults?.fileHandler
  const fhMissing = fh && !fh.email
  const fhRemoved = fh?.email && !value.some(e => e.toLowerCase() === fhEmail)

  return (
    <div>
      <label className="form-label text-xs flex items-center gap-1.5">
        CC <span className="font-normal text-slate-400">(optional)</span>
        {loading && <Loader2 className="w-3 h-3 animate-spin text-slate-400" />}
      </label>
      <div className="form-input flex flex-wrap items-center gap-1.5 min-h-[42px] py-1.5">
        {value.map(e => {
          const isFh = e.toLowerCase() === fhEmail
          return (
            <span key={e}
              className={`inline-flex items-center gap-1 rounded-full border pl-2 pr-1 py-0.5 text-[11px] font-medium ${
                isFh ? 'border-violet-200 bg-violet-50 text-violet-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
              {isFh && <UserCheck className="w-3 h-3" />}
              {e}
              {isFh && <span className="text-[9.5px] font-semibold uppercase tracking-wide opacity-70">File handler</span>}
              <button type="button" onClick={() => onChange(value.filter(x => x !== e))}
                className="rounded-full p-0.5 hover:bg-black/5" aria-label={`Remove ${e}`}>
                <X className="w-3 h-3" />
              </button>
            </span>
          )
        })}
        <input
          className="flex-1 min-w-[160px] border-0 bg-transparent p-0 text-sm outline-none focus:ring-0"
          placeholder={value.length ? 'Add another…' : 'name@example.com'}
          value={draft}
          onChange={e => { setDraft(e.target.value); setBad(null) }}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ',' || e.key === ';') { e.preventDefault(); add(draft) }
            if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
          }}
          onBlur={() => add(draft)}
          onPaste={e => {
            const text = e.clipboardData.getData('text')
            if (/[,;\s]/.test(text.trim())) { e.preventDefault(); add(text) }
          }}
        />
      </div>
      {bad && <p className="mt-1 text-[11px] text-red-600">{bad}</p>}
      {fhMissing && (
        <p className="mt-1 text-[11px] text-amber-700">
          File handler <strong>{fh!.name}</strong> has no email yet. Add it in Settings → Agenda Email to CC them automatically.
        </p>
      )}
      {fhRemoved && (
        <button type="button" onClick={() => onChange([...value, fh!.email!])}
          className="mt-1 text-[11px] font-medium text-violet-700 hover:underline">
          + CC file handler {fh!.name} ({fh!.email})
        </button>
      )}
    </div>
  )
}
