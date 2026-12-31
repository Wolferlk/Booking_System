'use client'

import { AlertTriangle, Check, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { retryLoad, retrySave, type SaveState } from '@/lib/ui-prefs-client'

export function Toggle({ on, onChange, label, disabled }: {
  on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean
}) {
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        'relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2',
        on ? 'bg-emerald-600' : 'bg-slate-300', disabled && 'cursor-not-allowed opacity-40',
      )}
    >
      <span className={cn('h-5 w-5 rounded-full bg-white shadow transition-transform', on ? 'translate-x-[22px]' : 'translate-x-0.5')} />
    </button>
  )
}

/** "Saved" / "Not saved" — changes save by themselves, so this is the only proof. */
export function SaveNote({ save }: { save: SaveState }) {
  return (
    <span aria-live="polite" className="text-xs font-semibold">
      {save === 'saving' && <span className="inline-flex items-center gap-1 text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…</span>}
      {save === 'saved' && <span className="inline-flex items-center gap-1 text-emerald-700"><Check className="h-3.5 w-3.5" /> Saved</span>}
      {save === 'error' && (
        <span className="inline-flex items-center gap-1.5 text-rose-700">
          <AlertTriangle className="h-3.5 w-3.5" /> Not saved
          <button type="button" onClick={retrySave} className="underline">Try again</button>
        </span>
      )}
    </span>
  )
}

export function LoadProblem() {
  return (
    <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
      Your saved choices could not be loaded, so nothing can be changed yet.{' '}
      <button type="button" onClick={retryLoad} className="font-semibold underline">Try again</button>
    </div>
  )
}
