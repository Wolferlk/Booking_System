'use client'

/** Email chips: type / paste addresses, Enter or comma to add, × to remove. */
import { useState } from 'react'
import { X } from 'lucide-react'
import { INVISIBLE_RE } from '@/lib/alert-mail/types'

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/

export default function EmailChips({ value, onChange, placeholder, tone = 'slate', max = 30 }: {
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  tone?: 'slate' | 'indigo' | 'violet'
  max?: number
}) {
  const [draft, setDraft] = useState('')
  const [bad, setBad] = useState<string | null>(null)
  const chip = tone === 'indigo'
    ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
    : tone === 'violet' ? 'border-violet-200 bg-violet-50 text-violet-800' : 'border-slate-200 bg-slate-50 text-slate-700'

  function add(raw: string) {
    const parts = raw.replace(INVISIBLE_RE, '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)
    if (!parts.length) return
    const invalid = parts.filter(p => !EMAIL_RE.test(p))
    const next = [...value]
    for (const p of parts) {
      const e = p.toLowerCase()
      if (EMAIL_RE.test(p) && !next.includes(e) && next.length < max) next.push(e)
    }
    onChange(next)
    setBad(invalid.length ? `Not an email: ${invalid.join(', ')}` : null)
    setDraft(invalid.join(' '))
  }

  return (
    <div>
      <div className="form-input flex flex-wrap items-center gap-1.5 min-h-[42px] py-1.5">
        {value.map(e => (
          <span key={e} className={`inline-flex items-center gap-1 rounded-full border pl-2.5 pr-1 py-0.5 text-[11px] font-medium ${chip}`}>
            {e}
            <button type="button" onClick={() => onChange(value.filter(x => x !== e))}
              className="rounded-full p-0.5 hover:bg-black/5" aria-label={`Remove ${e}`}>
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
        <input
          className="flex-1 min-w-[160px] border-0 bg-transparent p-0 text-sm outline-none focus:ring-0"
          placeholder={value.length ? 'Add another…' : (placeholder ?? 'name@aahaas.com')}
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
    </div>
  )
}
