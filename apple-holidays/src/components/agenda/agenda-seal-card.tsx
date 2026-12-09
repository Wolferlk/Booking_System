'use client'

/**
 * Agenda Confirmed seal — the Travel Experience "slide to confirm" card on the
 * Movement Chart. Slide right: the agenda is confirmed and locked against every
 * automation. Slide back: it opens for editing again. See lib/agenda-confirm.ts.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  ChevronRight, ChevronLeft, Lock, LockOpen, ShieldCheck, ShieldAlert, History, ChevronDown, ChevronUp,
} from 'lucide-react'
import type { AgendaSeal } from '@/lib/agenda-confirm'
import AgendaAmendmentAlert from '@/components/agenda/agenda-amendment-alert'

interface SealView { seal: AgendaSeal; canSeal: boolean; drifted: boolean; currentCount: number }

const when = (iso: string | null | undefined) => {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}

// ── The slider ───────────────────────────────────────────────────────────────

function SlideTrack({
  direction, label, busy, disabled, tone, onComplete,
}: {
  direction: 'right' | 'left'
  label: string
  busy: boolean
  disabled?: boolean
  tone: 'confirm' | 'release'
  onComplete: () => void
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [x, setX] = useState(0)            // 0..1 progress towards completion
  const [dragging, setDragging] = useState(false)
  const start = useRef<{ px: number; from: number } | null>(null)
  const THUMB = 48

  const maxTravel = () => Math.max(1, (trackRef.current?.clientWidth ?? 300) - THUMB - 8)

  const finish = useCallback((p: number) => {
    setDragging(false)
    start.current = null
    if (p >= 0.9) { setX(1); onComplete() } else setX(0)
  }, [onComplete])

  useEffect(() => { if (!busy) setX(0) }, [busy])

  const onDown = (e: React.PointerEvent) => {
    if (busy || disabled) return
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
    start.current = { px: e.clientX, from: x }
    setDragging(true)
  }
  const onMove = (e: React.PointerEvent) => {
    if (!start.current) return
    const dx = (e.clientX - start.current.px) * (direction === 'right' ? 1 : -1)
    setX(Math.min(1, Math.max(0, start.current.from + dx / maxTravel())))
  }
  const onUp = () => { if (start.current) finish(x) }
  const onKey = (e: React.KeyboardEvent) => {
    if (busy || disabled) return
    if (e.key === 'Enter' || e.key === ' ' || e.key === (direction === 'right' ? 'ArrowRight' : 'ArrowLeft')) {
      e.preventDefault(); setX(1); onComplete()
    }
  }

  const offset = x * (trackRef.current ? maxTravel() : 0)
  const confirm = tone === 'confirm'
  const Chevron = direction === 'right' ? ChevronRight : ChevronLeft

  return (
    <div
      ref={trackRef}
      className={`seal-track relative h-14 select-none overflow-hidden rounded-full border ${
        confirm ? 'border-emerald-200 bg-gradient-to-r from-emerald-50 via-white to-emerald-50'
                : 'border-amber-200 bg-gradient-to-r from-amber-50 via-white to-amber-50'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      {/* fill that follows the thumb */}
      <div
        className={`absolute inset-y-0 ${direction === 'right' ? 'left-0' : 'right-0'} ${confirm ? 'bg-emerald-400/25' : 'bg-amber-400/25'}`}
        style={{ width: `calc(${THUMB + 8}px + ${offset}px)`, transition: dragging ? 'none' : 'width 300ms cubic-bezier(.2,.9,.3,1.2)' }}
      />
      {/* shimmering hint */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none" style={{ opacity: 1 - x * 1.4 }}>
        <span className={`seal-shimmer text-sm font-semibold tracking-wide ${confirm ? 'text-emerald-800' : 'text-amber-800'} ${direction === 'right' ? 'pl-12' : 'pr-12'}`}>
          {busy ? 'Saving…' : label}
        </span>
      </div>
      {/* thumb */}
      <button
        type="button"
        role="slider"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(x * 100)}
        disabled={busy || disabled}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
        className={`absolute top-1 ${direction === 'right' ? 'left-1' : 'right-1'} flex h-12 w-12 items-center justify-center rounded-full text-white shadow-lg outline-none focus-visible:ring-4 touch-none ${
          confirm ? 'bg-gradient-to-br from-emerald-500 to-teal-600 focus-visible:ring-emerald-200'
                  : 'bg-gradient-to-br from-amber-500 to-orange-600 focus-visible:ring-amber-200'
        } ${busy || disabled ? 'cursor-not-allowed' : dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        style={{
          transform: `translateX(${direction === 'right' ? offset : -offset}px)`,
          transition: dragging ? 'none' : 'transform 300ms cubic-bezier(.2,.9,.3,1.2)',
        }}
      >
        {confirm ? <Chevron className="h-6 w-6 seal-nudge" /> : <LockOpen className="h-5 w-5" />}
      </button>
    </div>
  )
}

// ── The card ─────────────────────────────────────────────────────────────────

export default function AgendaSealCard({
  bookingRef, refreshKey, onChange,
}: {
  bookingRef: string
  /** Changes whenever the page reloads the chart — re-checks for drift. */
  refreshKey?: unknown
  onChange?: (sealed: boolean) => void
}) {
  const [view, setView] = useState<SealView | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [showHeld, setShowHeld] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [justSealed, setJustSealed] = useState(false)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bookings/${bookingRef}/agenda/confirm`, { cache: 'no-store' })
      const json = await res.json()
      if (json.success) {
        setView(json.data)
        onChangeRef.current?.(Boolean(json.data.seal?.sealed))
      }
    } catch { /* the card is optional — the chart works without it */ }
  }, [bookingRef])

  useEffect(() => { void load() }, [load, refreshKey])

  async function act(action: 'confirm' | 'release') {
    setBusy(true)
    try {
      const res = await fetch(`/api/bookings/${bookingRef}/agenda/confirm`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'confirm' ? { action, note } : { action, reason: note }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed')
      setView(json.data)
      setNote('')
      onChangeRef.current?.(Boolean(json.data.seal?.sealed))
      if (action === 'confirm') {
        setJustSealed(true)
        setTimeout(() => setJustSealed(false), 1600)
        toast.success('Agenda confirmed', { description: 'Locked against automations and released to the guest — it goes by email + WhatsApp from D-3 (now, if D-3 has already come).' })
      } else {
        toast.success('Agenda unlocked', { description: 'You can edit now. Slide to confirm again when it is right.' })
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed')
    } finally {
      setBusy(false)
    }
  }

  if (!view) return null
  const { seal, canSeal, drifted, currentCount } = view
  const heldTotal = seal.held.reduce((n, h) => n + h.times, 0)

  // Nothing to confirm yet, and nobody here who could: stay out of the way.
  if (!seal.sealed && currentCount === 0) return null
  if (!seal.sealed && !canSeal && seal.history.length === 0) return null

  return (
    <div className={`relative overflow-hidden rounded-xl border shadow-sm ${
      seal.sealed
        ? 'border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-teal-50'
        : 'border-slate-200 bg-gradient-to-br from-white via-white to-emerald-50/40'
    }`}>
      <style>{`
        @keyframes seal-shine { 0% { background-position: -200% 0 } 100% { background-position: 200% 0 } }
        .seal-shimmer { background: linear-gradient(90deg, currentColor 40%, rgba(255,255,255,.95) 50%, currentColor 60%);
          background-size: 200% 100%; -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
          animation: seal-shine 2.6s linear infinite }
        @keyframes seal-nudge { 0%,100% { transform: translateX(0) } 50% { transform: translateX(3px) } }
        .seal-nudge { animation: seal-nudge 1.2s ease-in-out infinite }
        @keyframes seal-stamp { 0% { transform: scale(2.2) rotate(-25deg); opacity: 0 } 60% { transform: scale(.92) rotate(-8deg); opacity: 1 }
          100% { transform: scale(1) rotate(-10deg); opacity: 1 } }
        .seal-stamp { animation: seal-stamp 650ms cubic-bezier(.2,.9,.3,1.3) both }
        @keyframes seal-spin { to { transform: rotate(360deg) } }
        .seal-ring { animation: seal-spin 18s linear infinite }
        @keyframes seal-burst { 0% { transform: scale(.4); opacity: .7 } 100% { transform: scale(2.4); opacity: 0 } }
        .seal-burst { animation: seal-burst 900ms ease-out both }
        @media (prefers-reduced-motion: reduce) { .seal-shimmer, .seal-nudge, .seal-ring, .seal-stamp, .seal-burst { animation: none } }
      `}</style>

      <div className="flex flex-col gap-4 p-4 md:flex-row md:items-center">
        {/* Seal medallion */}
        <div className="relative mx-auto h-20 w-20 shrink-0 md:mx-0">
          {seal.sealed ? (
            <>
              {justSealed && <span className="seal-burst absolute inset-0 rounded-full bg-emerald-400/40" />}
              <svg viewBox="0 0 80 80" className="seal-ring absolute inset-0 h-full w-full text-emerald-500/60">
                <defs><path id="seal-circle" d="M40,40 m-31,0 a31,31 0 1,1 62,0 a31,31 0 1,1 -62,0" /></defs>
                <text fontSize="7.2" fontWeight="700" letterSpacing="2.2" fill="currentColor">
                  <textPath href="#seal-circle">TE CONFIRMED • AGENDA LOCKED •</textPath>
                </text>
              </svg>
              <div className={`${justSealed ? 'seal-stamp' : ''} absolute inset-[14px] flex items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg ring-4 ring-white`}
                style={justSealed ? undefined : { transform: 'rotate(-10deg)' }}>
                <ShieldCheck className="h-7 w-7" />
              </div>
            </>
          ) : (
            <div className="absolute inset-[10px] flex items-center justify-center rounded-full border-2 border-dashed border-slate-300 bg-white text-slate-400">
              <LockOpen className="h-7 w-7" />
            </div>
          )}
        </div>

        {/* Words */}
        <div className="min-w-0 flex-1">
          {seal.sealed ? (
            <>
              <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-emerald-900">
                <Lock className="h-4 w-4" /> Agenda confirmed &amp; locked
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                  {seal.itemCount} movement{seal.itemCount === 1 ? '' : 's'}
                </span>
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                by <span className="font-semibold text-slate-800">{seal.by?.name ?? 'Travel Experience'}</span> · {when(seal.at)}
                {seal.note && <span className="italic text-slate-500"> — “{seal.note}”</span>}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                No automation changes this chart now: flight times, Excel feeds, meal plans, leisure marks, AI and re-imports all wait.
                Drivers can still be allocated.
              </p>
              {heldTotal > 0 && (
                <button type="button" onClick={() => setShowHeld(v => !v)}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Shield held back {heldTotal} automatic change{heldTotal === 1 ? '' : 's'}
                  {showHeld ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              )}
            </>
          ) : (
            <>
              <p className="text-sm font-bold text-slate-800">Is this agenda correct?</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Slide to confirm it. Once confirmed it is locked, and nothing changes it automatically until someone slides it back open.
              </p>
              <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
                🛡️ Confirming releases it to the guest — D-3 email + WhatsApp and the AI reconfirmation call wait for this.
              </p>
              {seal.history[0]?.action === 'released' && (
                <p className="mt-1 text-[11px] text-amber-700">
                  Unlocked by {seal.history[0].by?.name ?? 'someone'} · {ago(seal.history[0].at)}
                  {seal.history[0].note && <> — “{seal.history[0].note}”</>}
                </p>
              )}
            </>
          )}
        </div>

        {/* Slider */}
        {canSeal ? (
          <div className="w-full md:w-[340px] shrink-0 space-y-2">
            <input
              value={note}
              onChange={e => setNote(e.target.value)}
              maxLength={300}
              placeholder={seal.sealed ? 'What needs to change? (optional)' : 'Note for the team (optional)'}
              className="w-full rounded-lg border border-slate-200 bg-white/80 px-3 py-1.5 text-xs text-slate-700 placeholder:text-slate-400 focus:border-emerald-300 focus:outline-none"
            />
            {seal.sealed ? (
              <SlideTrack direction="left" tone="release" label="Slide back to unlock & edit" busy={busy} onComplete={() => void act('release')} />
            ) : (
              <SlideTrack direction="right" tone="confirm" label="Slide to confirm agenda" busy={busy}
                disabled={currentCount === 0} onComplete={() => void act('confirm')} />
            )}
          </div>
        ) : (
          <p className="text-[11px] text-slate-400 md:w-[260px] md:text-right">
            {seal.sealed ? 'Only Travel Experience can unlock this agenda.' : 'Travel Experience confirms the agenda here.'}
          </p>
        )}
      </div>

      {/* Drift: the chart differs from what was confirmed */}
      {seal.sealed && drifted && (
        <div className="flex flex-wrap items-center gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          <ShieldAlert className="h-4 w-4" />
          The chart is different from the one that was confirmed. Check it, then confirm it again.
          {canSeal && (
            <button type="button" disabled={busy} onClick={() => void act('confirm')}
              className="ml-auto rounded-full bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
              Re-confirm as it is now
            </button>
          )}
        </div>
      )}

      {/* The booking changed after it was confirmed — ask for a review */}
      <AgendaAmendmentAlert bookingRef={bookingRef} view={view} onView={setView} compact />

      {showHeld && seal.sealed && seal.held.length > 0 && (
        <ul className="divide-y divide-emerald-100 border-t border-emerald-100 bg-white/70 text-xs">
          {seal.held.map((h, i) => (
            <li key={i} className="flex items-start gap-3 px-4 py-2">
              <span className="mt-0.5 shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{h.source}</span>
              <span className="min-w-0 flex-1 text-slate-600">{h.summary}</span>
              <span className="shrink-0 text-[10px] text-slate-400">{h.times > 1 ? `${h.times}× · ` : ''}{ago(h.lastAt)}</span>
            </li>
          ))}
          <li className="px-4 py-2 text-[11px] text-slate-400">These were not applied. If you unlock the chart, the automations may apply them on their next run.</li>
        </ul>
      )}

      {seal.history.length > 0 && (
        <div className="border-t border-slate-100 px-4 py-1.5">
          <button type="button" onClick={() => setShowHistory(v => !v)} className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-600">
            <History className="h-3 w-3" /> History ({seal.history.length})
          </button>
          {showHistory && (
            <ul className="mt-1 space-y-0.5 pb-1 text-[11px] text-slate-500">
              {seal.history.map((h, i) => (
                <li key={i}>
                  {h.action === 'confirmed' ? <Lock className="mr-1 inline h-3 w-3 text-emerald-600" /> : <LockOpen className="mr-1 inline h-3 w-3 text-amber-600" />}
                  {h.action === 'confirmed' ? 'Confirmed' : 'Unlocked'} by <span className="font-medium text-slate-700">{h.by?.name ?? '—'}</span> · {when(h.at)}
                  {h.note && <span className="italic"> — “{h.note}”</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
