'use client'

/**
 * The gear on the Operations Board. Settings are shared by everyone (one
 * system_settings row), so a change here also changes the Excel export and the
 * daily report. Admins can switch; other roles see the current state.
 */
import { useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import { Hotel, Loader2, Lock, Settings } from 'lucide-react'
import { cn } from '@/lib/utils'
import { OPS_BOARD_SETTINGS_ROLES, type OpsBoardSettings } from '@/lib/reports/ops-board-settings'

export function BoardSettingsButton({ settings, onSaved }: {
  /** The settings the board on screen was counted with; null while loading. */
  settings: OpsBoardSettings | null
  /** Reload the board so every count follows the new setting. */
  onSaved: () => Promise<void>
}) {
  const { data: session } = useSession()
  const canManage = OPS_BOARD_SETTINGS_ROLES.includes((session?.user as { role?: string } | undefined)?.role ?? '')
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const on = settings?.callRequestHotelOnly ?? true

  const toggle = async () => {
    setSaving(true)
    try {
      const res = await fetch('/api/accounts/report/ops/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callRequestHotelOnly: !on }),
      })
      const j = await res.json()
      if (!j.success) { toast.error(j.error ?? 'Could not save the setting'); return }
      await onSaved()
      toast.success(on ? 'Hotel Only bookings left out of Call Request' : 'Hotel Only bookings counted in Call Request')
    } catch {
      toast.error('Could not save the setting')
    } finally { setSaving(false) }
  }

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)} className="btn btn-secondary btn-sm"
        title="Operations Board settings" aria-label="Operations Board settings" aria-expanded={open}>
        <Settings className="w-4 h-4" />
      </button>
      {open && (
        <div role="dialog" aria-label="Operations Board settings"
          className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-xl">
          <p className="text-sm font-bold text-slate-900">Board settings</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Shared by everyone. Also used by the Excel export and the daily report.</p>
          <div className="mt-3 flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <Hotel className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-800">Count Hotel Only bookings in Call Request</p>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                Default: on. Flight bookings are never counted.
              </p>
            </div>
            <button type="button" role="switch" aria-checked={on} aria-label="Count Hotel Only bookings in Call Request"
              disabled={!canManage || saving || !settings} onClick={() => { void toggle() }}
              className={cn('relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                on ? 'bg-emerald-500' : 'bg-slate-300')}>
              <span className={cn('inline-flex h-4 w-4 items-center justify-center rounded-full bg-white shadow-sm transition-transform', on ? 'translate-x-[18px]' : 'translate-x-0.5')}>
                {saving && <Loader2 className="h-3 w-3 animate-spin text-slate-500" />}
              </span>
            </button>
          </div>
          {!canManage && (
            <p className="mt-2 flex items-center gap-1 text-[11px] text-slate-400"><Lock className="h-3 w-3" /> Only admins can change this.</p>
          )}
        </div>
      )}
    </div>
  )
}
