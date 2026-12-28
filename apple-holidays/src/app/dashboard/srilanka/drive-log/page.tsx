'use client'

/**
 * The Drive Log — Sri Lanka transport settlement.
 *
 * One line per booking answering a single question the accounts desk asks every
 * morning: *for the guests landing in two days, what does the transport cost,
 * who is driving, how much of it has actually left the building, and what is
 * still owed?*
 *
 * ---- Why it looks the way it does ----
 *
 * Nine money columns is more than a table can carry without help, so the screen
 * gives each row one graphic — a three-part settlement bar (advance paid · rest
 * paid · still owed) — and lets the eye find the unfinished rows from twenty
 * feet away instead of reading nine figures per line. The numbers are still
 * there, right-aligned and tabular, for when the reading actually happens.
 *
 * Two views over the same rows, because the desk works in two modes:
 *
 *   By day     the operational read. What lands on the 22nd, and is it settled?
 *   By driver  the payment read. One transfer settles every file a driver is
 *              carrying, so the subtotal under his name is the figure that goes
 *              on the slip — and the panel behind his name carries the bank
 *              details it is paid into.
 *
 * ---- What it does not do ----
 *
 * It never writes. Every rupee on this page was derived by the Apple Accounts
 * system and is displayed verbatim, down to the timestamp saying how old it is;
 * money is released on Payable 1.0, and this screen is the statement, not the
 * cheque book. See `src/lib/sl-drive-log.ts` for the arithmetic and
 * `accounts-driver-advance-db.ts` for why the boundary sits there.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  AlertTriangle, ArrowDown, ArrowUp, BadgeCheck, Banknote, CalendarDays, Car, Check, CheckCheck,
  ChevronDown, ChevronRight, Clock, Copy, ExternalLink, FileDown, FileSpreadsheet, FileText, Filter,
  Gauge, Layers, Loader2, MessageCircle, MessagesSquare, Pencil, Phone, RefreshCw, Search, Send,
  Sparkles, TrendingDown, TrendingUp, Undo2, User2, Users, Wallet, X, XCircle,
} from 'lucide-react'
import { CountryFlag } from '@/components/ui/country-flag'
import { SettlementDocsDialog } from './SettlementDocsDialog'
import { SendDocsWhatsAppDialog } from './SendDocsWhatsAppDialog'
import { DriverChatDock, type DriverChatTarget } from './DriverChatDock'
import { cn } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { isB2cBooking } from '@/lib/booking-source'
import { freshness, CATEGORY_TONE } from '@/lib/driver-advance'
import type { UserRole } from '@prisma/client'
import {
  ACTUALS_LABEL, ACTUALS_TONE, DEFAULT_ARRIVAL_OFFSET_DAYS, SETTLEMENT_LABEL, SETTLEMENT_TONE,
  STAGE_LABEL,
  amount, arrivalLabel, dayKey, daysBetween, driveLogSearchParams, driveLogTotals, formatDay,
  deriveEffective, groupDriveLogRows, shiftDay, windowLabel,
  type DriveLogActuals, type DriveLogApproval, type DriveLogDriver, type DriveLogQuery,
  type DriveLogRow, type DriveLogSortField, type DriveLogSource, type DriveLogStage, type DriveLogTotals,
  type DriveLogView,
} from '@/lib/sl-drive-log'
import type { TransportActuals } from '@/lib/sl-transport-actuals'

// ── Types ─────────────────────────────────────────────────────────────────────

interface DriveLogResponse {
  rows: DriveLogRow[]
  advancesAvailable: boolean
  invoicesAvailable: boolean
  actualsAvailable: boolean
  truncated: boolean
  matched: number
  today: string
  /** The dates the rows really cover — wider than asked when a search left the window. */
  window: { from: string; to: string }
  outsideWindow: boolean
  query: DriveLogQuery
  totals: DriveLogTotals
}

interface DriverProfile {
  driver: {
    id: string; name: string; phone: string; email: string | null; licenseNo: string | null
    isActive: boolean; photoUrl: string | null; country: string | null
    advanceBalance: number; createdAt: string
    bankName: string | null; bankBranch: string | null; bankCode: string | null
    bankHolder: string | null; bankAccountNo: string | null
    vehicle: {
      id: string; type: string; plateNo: string; brand: string | null; model: string | null
      capacity: number | null; description: string | null; isActive: boolean
      photoInside: string | null; photoOutside: string | null
    } | null
    vendorOwner: { id: string; name: string; phone: string | null; email: string | null } | null
  }
  bookings: {
    id: string; bookingRef: string; isNumber: string | null; cntlNumber: string | null
    arrivalDate: string; departureDate: string | null; status: string
    pax: number; clientName: string | null
  }[]
  window: { from: string; to: string }
}

// ── Small pieces ──────────────────────────────────────────────────────────────

/** A figure, right-aligned and tabular so columns line up down the page. */
function Num({
  value, tone = 'default', hint, bold,
}: {
  value: number | null | undefined
  tone?: 'default' | 'muted' | 'due' | 'over' | 'good'
  hint?: string
  bold?: boolean
}) {
  const text = value === null || value === undefined ? '—' : amount(value)
  return (
    <span
      title={hint}
      className={cn(
        'tabular-nums whitespace-nowrap',
        bold ? 'font-bold' : 'font-semibold',
        tone === 'muted' && 'text-slate-500',
        tone === 'due'   && 'text-amber-300',
        tone === 'over'  && 'text-rose-300',
        tone === 'good'  && 'text-emerald-300',
        tone === 'default' && 'text-slate-200',
        (value === null || value === undefined) && 'text-slate-600 font-normal',
      )}
    >
      {text}
    </span>
  )
}

/**
 * The settlement bar — advance paid, rest paid, still owed, in one 3-part rule.
 *
 * The single graphic that makes a row readable without reading it: a full green
 * bar is a finished booking, an empty one is a driver who has been handed
 * nothing yet, and the amber tail is the money the desk still has to move.
 */
function SettlementBar({ row }: { row: DriveLogRow }) {
  const s = row.settlement
  const total = s.totalCost ?? 0

  if (s.state !== 'ok' || total <= 0) {
    return <div className="h-1.5 rounded-full bg-slate-800/80" />
  }

  const pct = (v: number | null) => Math.max(0, Math.min(100, ((v ?? 0) / total) * 100))
  const adv  = pct(s.advancePaid)
  const rest = pct(s.restPaid)
  const owed = Math.max(0, 100 - adv - rest)

  return (
    <div
      className="h-1.5 rounded-full bg-slate-800/80 overflow-hidden flex"
      title={`Advance paid ${amount(s.advancePaid)} · balance paid ${amount(s.restPaid)} · still owed ${amount(s.profitLoss)}`}
    >
      <div style={{ width: `${adv}%` }}  className="bg-emerald-500/80" />
      <div style={{ width: `${rest}%` }} className="bg-teal-400/80" />
      <div style={{ width: `${owed}%` }} className="bg-amber-500/40" />
    </div>
  )
}

/** A KPI tile. `sub` is the caveat — how many rows the figure could not include. */
function Kpi({
  label, value, sub, icon: Icon, tone,
}: {
  label: string
  value: string
  sub?: string | null
  icon: typeof Wallet
  tone: string
}) {
  return (
    <div className="flex-1 min-w-[150px] rounded-2xl border border-slate-800/80 bg-slate-900/40 px-4 py-3">
      <div className="flex items-center gap-2">
        <span className={cn('w-6 h-6 rounded-lg flex items-center justify-center border', tone)}>
          <Icon className="w-3.5 h-3.5" />
        </span>
        <span className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">{label}</span>
      </div>
      <p className="mt-1.5 text-lg font-black text-white tabular-nums">{value}</p>
      {sub ? <p className="text-[10px] text-slate-500 mt-0.5">{sub}</p> : null}
    </div>
  )
}

/** A filter chip. */
function Chip({
  active, onClick, children, tone,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
  tone?: string
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors',
        active
          ? tone ?? 'bg-yellow-500/15 border-yellow-500/40 text-yellow-300'
          : 'bg-slate-900/50 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700',
      )}
    >
      {children}
    </button>
  )
}

/** A value the user will paste into a bank form — so it can be copied. */
function CopyField({ label, value }: { label: string; value: string | null }) {
  if (!value) return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-slate-600 font-bold">{label}</p>
      <p className="text-sm text-slate-600">not recorded</p>
    </div>
  )
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">{label}</p>
      <button
        onClick={() => {
          navigator.clipboard.writeText(value).then(
            () => toast.success(`${label} copied`),
            () => toast.error('Could not copy'),
          )
        }}
        className="group flex items-center gap-1.5 text-sm text-slate-100 font-semibold hover:text-yellow-300 transition-colors text-left"
      >
        <span className="break-all">{value}</span>
        <Copy className="w-3 h-3 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" />
      </button>
    </div>
  )
}

// ── Driver panel ──────────────────────────────────────────────────────────────

/**
 * Everything about one driver, and everything he is carrying.
 *
 * The rows already in hand supply the money side — the same figures the table
 * is showing, so the panel can never disagree with the line the user clicked.
 * The profile and the wider schedule are fetched, because they are not worth
 * carrying on four hundred rows.
 */
function DriverPanel({
  driverId, fallback, rows, onClose,
}: {
  driverId: string | null
  fallback: DriveLogRow['driver']
  rows: DriveLogRow[]
  onClose: () => void
}) {
  const [profile, setProfile] = useState<DriverProfile | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState<string | null>(null)

  useEffect(() => {
    if (!driverId) { setProfile(null); return }
    let cancelled = false
    setLoading(true); setError(null)

    fetch(`/api/srilanka/drive-log/driver?driverId=${encodeURIComponent(driverId)}`)
      .then(async res => {
        const json = await res.json().catch(() => null)
        if (!res.ok) throw new Error(json?.error ?? 'Could not load this driver')
        return json.data as DriverProfile
      })
      .then(data => { if (!cancelled) setProfile(data) })
      .catch(err => { if (!cancelled) setError((err as Error).message) })
      .finally(() => { if (!cancelled) setLoading(false) })

    return () => { cancelled = true }
  }, [driverId])

  // The files this driver holds inside the window currently on screen.
  const mine = useMemo(
    () => rows.filter(r => r.driver && (driverId ? r.driver.id === driverId : r.driver.name === fallback?.name)),
    [rows, driverId, fallback?.name],
  )
  const totals = useMemo(() => driveLogTotals(mine), [mine])

  const d = profile?.driver
  const bank = d
    ? { name: d.bankName, branch: d.bankBranch, code: d.bankCode, holder: d.bankHolder, accountNo: d.bankAccountNo }
    : fallback?.bank ?? null
  const vehicle = d?.vehicle ?? null

  return (
    <>
      <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40" onClick={onClose} />
      <div className="fixed right-0 top-0 h-full w-full max-w-xl z-50 flex flex-col bg-[#0c1225] border-l border-slate-800 shadow-2xl shadow-black/50">

        <div className="flex items-center gap-3 px-6 py-5 border-b border-slate-800 flex-shrink-0">
          {fallback?.photoUrl || d?.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={(d?.photoUrl ?? fallback?.photoUrl) as string}
              alt=""
              className="w-11 h-11 rounded-xl object-cover border border-slate-700"
            />
          ) : (
            <div className="w-11 h-11 rounded-xl bg-teal-500/10 border border-teal-500/25 flex items-center justify-center">
              <User2 className="w-5 h-5 text-teal-400" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <p className="text-white font-black text-base truncate">{d?.name ?? fallback?.name ?? 'Driver'}</p>
            <p className="text-slate-400 text-xs mt-0.5 truncate">
              {[d?.phone ?? fallback?.phone, fallback?.vendorName].filter(Boolean).join(' · ') || 'No contact recorded'}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">

          {/* What this driver is owed across the rows on screen. */}
          <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4">
            <div className="flex items-center gap-2 mb-3">
              <Wallet className="w-4 h-4 text-emerald-400" />
              <p className="text-xs font-black text-emerald-300 uppercase tracking-wider">
                In this window · {mine.length} file{mine.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div><p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">Total transport cost</p><p className="font-bold text-white tabular-nums">LKR {amount(totals.totalCost)}</p></div>
              <div><p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">Advance</p><p className="font-bold text-white tabular-nums">LKR {amount(totals.advance)}</p></div>
              <div><p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">Actually paid</p><p className="font-bold text-emerald-300 tabular-nums">LKR {amount(totals.paid)}</p></div>
              <div><p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">Transport P/L</p><p className={cn('font-bold tabular-nums', totals.profitLoss > 0.01 ? 'text-amber-300' : 'text-emerald-300')}>LKR {amount(totals.profitLoss)}</p></div>
            </div>
            {d ? (
              <p className="mt-3 pt-3 border-t border-emerald-500/15 text-[11px] text-slate-400">
                Running advance balance held against this driver by Ground:{' '}
                <span className="font-bold text-slate-200 tabular-nums">LKR {amount(d.advanceBalance)}</span>
              </p>
            ) : null}
          </div>

          {/* Bank — the reason the panel exists at payment time. */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="flex items-center gap-2 mb-3">
              <Banknote className="w-4 h-4 text-yellow-400" />
              <p className="text-xs font-black text-slate-300 uppercase tracking-wider">Account details</p>
            </div>
            {bank && (bank.accountNo || bank.name) ? (
              <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                <CopyField label="Account number" value={bank.accountNo} />
                <CopyField label="Account holder" value={bank.holder} />
                <CopyField label="Bank" value={bank.name} />
                <CopyField label="Branch" value={bank.branch} />
                <CopyField label="Bank code" value={bank.code} />
              </div>
            ) : (
              <p className="text-sm text-amber-300/80 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                No bank details on file — this driver cannot be paid by transfer until Ground records them.
              </p>
            )}
          </div>

          {/* Vehicle */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="flex items-center gap-2 mb-3">
              <Car className="w-4 h-4 text-violet-400" />
              <p className="text-xs font-black text-slate-300 uppercase tracking-wider">Vehicle</p>
            </div>
            {vehicle || fallback?.vehicle ? (
              <>
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                  <div><p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">Plate</p><p className="font-bold text-white font-mono">{vehicle?.plateNo ?? fallback?.vehicle?.plateNo ?? '—'}</p></div>
                  <div><p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">Type</p><p className="font-semibold text-slate-200">{vehicle?.type ?? fallback?.vehicle?.type ?? '—'}</p></div>
                  <div><p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">Make / model</p><p className="font-semibold text-slate-200">{[vehicle?.brand ?? fallback?.vehicle?.brand, vehicle?.model ?? fallback?.vehicle?.model].filter(Boolean).join(' ') || '—'}</p></div>
                  <div><p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">Seats</p><p className="font-semibold text-slate-200">{vehicle?.capacity ?? fallback?.vehicle?.capacity ?? '—'}</p></div>
                </div>
                {vehicle?.photoOutside || vehicle?.photoInside ? (
                  <div className="grid grid-cols-2 gap-2 mt-3">
                    {[vehicle.photoOutside, vehicle.photoInside].filter(Boolean).map((src, i) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={i} src={src as string} alt="" className="w-full h-24 object-cover rounded-lg border border-slate-800" />
                    ))}
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-sm text-slate-500">No vehicle linked to this driver.</p>
            )}
          </div>

          {/* Licence, vendor, contact */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4 grid grid-cols-2 gap-x-4 gap-y-3">
            <CopyField label="Phone" value={d?.phone ?? fallback?.phone ?? null} />
            <CopyField label="Email" value={d?.email ?? null} />
            <CopyField label="Licence no" value={d?.licenseNo ?? fallback?.licenseNo ?? null} />
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">Vendor</p>
              <p className="text-sm text-slate-200 font-semibold">{d?.vendorOwner?.name ?? fallback?.vendorName ?? '—'}</p>
            </div>
          </div>

          {/* The wider schedule — is one transfer going to settle more than this window? */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="flex items-center gap-2 mb-3">
              <CalendarDays className="w-4 h-4 text-sky-400" />
              <p className="text-xs font-black text-slate-300 uppercase tracking-wider">Other files</p>
              {loading ? <Loader2 className="w-3.5 h-3.5 text-slate-500 animate-spin" /> : null}
            </div>

            {error ? (
              <p className="text-sm text-rose-300">{error}</p>
            ) : !driverId ? (
              <p className="text-sm text-slate-500">
                This name was typed onto a movement rather than allocated from the driver list, so there is no
                driver record to read a schedule from.
              </p>
            ) : profile ? (
              profile.bookings.length ? (
                <div className="space-y-1.5">
                  {profile.bookings.map(b => (
                    <Link
                      key={b.id}
                      href={`/dashboard/bookings/${b.bookingRef}`}
                      className="flex items-center gap-3 px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-800/60 hover:border-slate-700 transition-colors"
                    >
                      <span className="font-mono text-xs font-bold text-yellow-400 w-20 flex-shrink-0">
                        {b.isNumber ?? b.bookingRef}
                      </span>
                      <span className="text-xs text-slate-300 flex-1 truncate">{b.clientName ?? '—'}</span>
                      <span className="text-[11px] text-slate-500 whitespace-nowrap">{formatDay(b.arrivalDate)}</span>
                    </Link>
                  ))}
                  <p className="text-[10px] text-slate-600 pt-1">
                    {formatDay(profile.window.from)} → {formatDay(profile.window.to)}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-slate-500">No other Sri Lankan files in the last month or the next two.</p>
              )
            ) : null}
          </div>
        </div>
      </div>
    </>
  )
}

// ── The two editable cells ────────────────────────────────────────────────────

/**
 * One actual figure, in the table.
 *
 * A cell rather than a read-only number, because the whole point is that the
 * desk can put a figure in it — but it opens the dialog rather than editing in
 * place: the two figures are entered together, against the derived ones, with a
 * reason, and splitting them across two lonely inputs would produce half-stated
 * corrections nobody can act on.
 *
 * Empty is the normal state, and it is drawn as an invitation rather than a
 * dash: most bookings never need correcting, and the ones that do are typed in
 * by someone who is looking for exactly this cell.
 */
function ActualCell({
  row, field, value, variance, canEdit, onEdit,
}: {
  row: DriveLogRow
  field: 'cost' | 'balance'
  value: number | null
  variance: number | null
  canEdit: boolean
  onEdit: (row: DriveLogRow) => void
}) {
  const a = row.actuals
  const status = a?.status ?? null

  if (value === null) {
    if (!canEdit) return <span className="text-slate-700">—</span>
    return (
      <button
        onClick={() => onEdit(row)}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-slate-700 text-[10px] font-bold text-slate-600 hover:text-violet-300 hover:border-violet-500/50 transition-colors"
      >
        <Pencil className="w-2.5 h-2.5" /> add
      </button>
    )
  }

  return (
    <button
      onClick={() => canEdit && onEdit(row)}
      disabled={!canEdit}
      className="text-right group disabled:cursor-default"
      title={status ? ACTUALS_LABEL[status] : undefined}
    >
      <span className={cn(
        'block tabular-nums font-bold whitespace-nowrap',
        status === 'recorded' ? 'text-emerald-300'
          : status === 'pending' ? 'text-sky-300'
          : status === 'rejected' ? 'text-rose-300'
          : 'text-violet-200',
        canEdit && 'group-hover:underline decoration-dotted underline-offset-2',
      )}>
        {amount(value)}
      </span>
      {variance !== null && Math.abs(variance) >= 0.01 ? (
        <span className={cn('block text-[9px] font-bold', variance > 0 ? 'text-rose-300/80' : 'text-emerald-300/80')}>
          {variance > 0 ? '+' : '−'}{amount(Math.abs(variance))}
        </span>
      ) : null}
      {/* The submission state belongs on the balance cell only — it is that
          figure the accounts team acts on, and repeating the badge on both
          would imply two separate requests. */}
      {field === 'balance' && status && status !== 'draft' ? (
        <span className={cn('mt-0.5 inline-block px-1.5 py-0.5 rounded border text-[8px] font-black uppercase tracking-wide', ACTUALS_TONE[status])}>
          {ACTUALS_LABEL[status]}
        </span>
      ) : null}
    </button>
  )
}

// ── The actuals editor ────────────────────────────────────────────────────────

/** "+4,000.00 over costed" / "1,200.00 under costed" — a variance, in words. */
function VarianceNote({ actual, computed }: { actual: number | null; computed: number | null }) {
  if (actual === null || computed === null) return null
  const d = actual - computed
  if (Math.abs(d) < 0.01) {
    return <span className="text-[10px] text-slate-500">matches the accounts figure</span>
  }
  return (
    <span className={cn('text-[10px] font-bold', d > 0 ? 'text-rose-300' : 'text-emerald-300')}>
      {d > 0 ? '+' : '−'}{amount(Math.abs(d))} {d > 0 ? 'over' : 'under'} costed
    </span>
  )
}

/**
 * Where the desk states what a booking's transport actually cost, and actually
 * owes the driver — and sends the second figure to the accounts team.
 *
 * Built as a dialog rather than an inline cell on purpose. Two figures, a
 * reason, a live comparison against what the accounts system derived and a
 * button that asks another department for money is not something to put behind
 * a cell that can be tabbed into by accident.
 *
 * The comparison is the whole point of the layout: every box sits directly
 * under the derived figure it is correcting, and the P/L at the foot recomputes
 * as you type, so the consequence of the correction is visible before it is
 * saved rather than discovered on the next refresh.
 */
function ActualsDialog({
  row, onClose, onSaved,
}: {
  row: DriveLogRow
  onClose: () => void
  onSaved: (bookingId: string, actuals: TransportActuals) => void
}) {
  const s = row.settlement
  const a = row.actuals

  const [cost, setCost]       = useState(a?.actualPackageCost != null ? String(a.actualPackageCost) : '')
  const [balance, setBalance] = useState(a?.actualBalancePayable != null ? String(a.actualBalancePayable) : '')
  const [note, setNote]       = useState(a?.note ?? '')
  const [busy, setBusy]       = useState<'save' | 'submit' | 'withdraw' | null>(null)
  const [error, setError]     = useState<string | null>(null)

  // With accounts, or already settled from — the figures are no longer the
  // desk's to change until they come back.
  const locked = a?.status === 'pending' || a?.status === 'recorded'

  const parse = (v: string): number | null => {
    const t = v.trim()
    if (!t) return null
    const n = Number(t.replace(/,/g, ''))
    return Number.isFinite(n) && n >= 0 ? n : null
  }

  const costValue    = parse(cost)
  const balanceValue = parse(balance)
  const costInvalid    = cost.trim() !== '' && costValue === null
  const balanceInvalid = balance.trim() !== '' && balanceValue === null

  // The consequence of what is currently typed, computed the same way the
  // server and the table will compute it once it is saved.
  const effTotal = costValue ?? s.totalCost
  const previewPl = balanceValue !== null && effTotal !== null && s.advancePaid !== null
    ? effTotal - (s.advancePaid + balanceValue)
    : costValue !== null && effTotal !== null && s.paid !== null
      ? effTotal - s.paid
      : s.profitLoss

  const call = async (action: 'save' | 'submit' | 'withdraw') => {
    setBusy(action); setError(null)
    try {
      const res = await fetch('/api/srilanka/drive-log/actuals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          bookingId: row.bookingId,
          actualPackageCost: cost.trim() === '' ? null : costValue,
          actualBalancePayable: balance.trim() === '' ? null : balanceValue,
          note: note.trim() || null,
          computed: {
            totalCost: s.totalCost,
            advance: s.advance,
            balancePayable: s.balancePayable,
            advancePaid: s.advancePaid,
            rate: s.rate,
          },
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error ?? 'That change could not be saved.')
      }
      onSaved(row.bookingId, json.data.actuals as TransportActuals)
      toast.success(json.data.message ?? 'Saved.')
      if (action !== 'save') onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  /**
   * Save, then submit, in one press.
   *
   * The desk types a figure and means to send it; making them press Save first
   * and then Submit only creates a state where a figure is on screen but not on
   * the row anyone else can see.
   */
  const saveAndSubmit = async () => {
    if (balanceValue === null) {
      setError('Enter the actual balance payable — that is the figure the accounts team acts on.')
      return
    }
    setBusy('submit'); setError(null)
    try {
      const save = await fetch('/api/srilanka/drive-log/actuals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          bookingId: row.bookingId,
          actualPackageCost: cost.trim() === '' ? null : costValue,
          actualBalancePayable: balanceValue,
          note: note.trim() || null,
          computed: {
            totalCost: s.totalCost, advance: s.advance, balancePayable: s.balancePayable,
            advancePaid: s.advancePaid, rate: s.rate,
          },
        }),
      })
      const saveJson = await save.json().catch(() => null)
      if (!save.ok || saveJson?.success === false) {
        throw new Error(saveJson?.error ?? 'The figures could not be saved.')
      }
      setBusy(null)
      await call('submit')
    } catch (err) {
      setError((err as Error).message)
      setBusy(null)
    }
  }

  const Figure = ({ label, value }: { label: string; value: number | null }) => (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">{label}</p>
      <p className="text-sm font-bold text-slate-200 tabular-nums">{amount(value)}</p>
    </div>
  )

  return (
    <>
      <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div className="pointer-events-auto w-full max-w-2xl max-h-[92vh] flex flex-col bg-[#0c1225] border border-slate-800 rounded-2xl shadow-2xl shadow-black/60 overflow-hidden">

          <div className="flex items-center gap-3 px-6 py-4 border-b border-slate-800 flex-shrink-0">
            <div className="w-10 h-10 rounded-xl bg-violet-500/10 border border-violet-500/25 flex items-center justify-center">
              <Pencil className="w-5 h-5 text-violet-400" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-white font-black text-base">Actual transport figures</p>
              <p className="text-slate-400 text-xs mt-0.5 truncate">
                {row.isNumber ?? row.bookingRef} · {row.clientName ?? 'Unknown guest'}
                {row.driver ? ` · ${row.driver.name}` : ''}
              </p>
            </div>
            {a ? (
              <span className={cn('px-2 py-1 rounded-lg border text-[10px] font-black uppercase tracking-wide', ACTUALS_TONE[a.status])}>
                {ACTUALS_LABEL[a.status]}
              </span>
            ) : null}
            <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">

            {/* What the accounts system derived — what these boxes are correcting. */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold mb-3">
                What the accounts system says · LKR
              </p>
              <div className="grid grid-cols-4 gap-3">
                <Figure label="Total cost" value={s.totalCost} />
                <Figure label="Advance" value={s.advance} />
                <Figure label="Balance payable" value={s.balancePayable} />
                <Figure label="Advance paid" value={s.advancePaid} />
              </div>
              {s.computedAt ? (
                <p className="text-[10px] text-slate-600 mt-3 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> computed {freshness(s.computedAt)}
                </p>
              ) : null}
            </div>

            {locked ? (
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>
                  {a?.status === 'pending'
                    ? `Submitted by ${a.submittedBy ?? 'someone'} and waiting on the accounts team. Withdraw it to change the figures.`
                    : `The accounts team settled ${a?.recordedAmountLkr !== null && a?.recordedAmountLkr !== undefined ? `LKR ${amount(a.recordedAmountLkr)}` : 'this booking'} from these figures${a?.recordedBatchRef ? ` (${a.recordedBatchRef})` : ''}. They are closed.`}
                </span>
              </div>
            ) : null}

            {a?.status === 'rejected' && a.decisionNote ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                <span className="font-bold">Sent back by {a.decidedBy ?? 'accounts'}:</span> {a.decisionNote}
              </div>
            ) : null}

            {/* The two figures, each under the one it corrects. */}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="text-xs font-bold text-slate-300">Actual transport package cost</span>
                <span className="block text-[10px] text-slate-500 mb-1.5">
                  What the whole package really came to. Leave blank to keep {amount(s.totalCost)}.
                </span>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-500">LKR</span>
                  <input
                    value={cost} onChange={e => setCost(e.target.value)} disabled={locked}
                    inputMode="decimal" placeholder={s.totalCost !== null ? amount(s.totalCost) : '0.00'}
                    className={cn(
                      'w-full pl-11 pr-3 py-2 rounded-xl bg-slate-950/60 border text-sm text-white tabular-nums',
                      'placeholder:text-slate-700 focus:outline-none disabled:opacity-50',
                      costInvalid ? 'border-rose-500/60' : 'border-slate-800 focus:border-violet-500/60',
                    )}
                  />
                </div>
                <span className="block mt-1"><VarianceNote actual={costValue} computed={s.totalCost} /></span>
              </label>

              <label className="block">
                <span className="text-xs font-bold text-slate-300">Actual balance payable</span>
                <span className="block text-[10px] text-slate-500 mb-1.5">
                  What the driver is really owed after the advance. This is the figure accounts settles.
                </span>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-500">LKR</span>
                  <input
                    value={balance} onChange={e => setBalance(e.target.value)} disabled={locked}
                    inputMode="decimal" placeholder={s.balancePayable !== null ? amount(s.balancePayable) : '0.00'}
                    className={cn(
                      'w-full pl-11 pr-3 py-2 rounded-xl bg-slate-950/60 border text-sm text-white tabular-nums',
                      'placeholder:text-slate-700 focus:outline-none disabled:opacity-50',
                      balanceInvalid ? 'border-rose-500/60' : 'border-slate-800 focus:border-violet-500/60',
                    )}
                  />
                </div>
                <span className="block mt-1"><VarianceNote actual={balanceValue} computed={s.balancePayable} /></span>
              </label>
            </div>

            <label className="block">
              <span className="text-xs font-bold text-slate-300">Why these differ</span>
              <span className="block text-[10px] text-slate-500 mb-1.5">
                The accounts clerk reads this beside the figure before releasing the money.
              </span>
              <textarea
                value={note} onChange={e => setNote(e.target.value)} disabled={locked} rows={2}
                placeholder="Extra airport transfer on day 4, agreed with the operator at LKR 6,000."
                className="w-full px-3 py-2 rounded-xl bg-slate-950/60 border border-slate-800 text-sm text-white placeholder:text-slate-700 focus:outline-none focus:border-violet-500/60 disabled:opacity-50"
              />
            </label>

            {/* The consequence, live. */}
            <div className="rounded-2xl border border-slate-800 bg-slate-950/50 p-4">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold mb-3">
                Transport P/L if this is recorded
              </p>
              <div className="flex flex-wrap items-end gap-6">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-600 font-bold">As costed</p>
                  <p className="text-base font-bold text-slate-400 tabular-nums">{amount(s.profitLoss)}</p>
                </div>
                <div className="text-slate-700">→</div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">With your figures</p>
                  <p className={cn(
                    'text-xl font-black tabular-nums',
                    previewPl === null ? 'text-slate-600'
                      : previewPl < -0.01 ? 'text-rose-300'
                      : previewPl < 0.01 ? 'text-emerald-300' : 'text-amber-300',
                  )}>
                    {amount(previewPl)}
                  </p>
                </div>
                {previewPl !== null && s.profitLoss !== null && Math.abs(previewPl - s.profitLoss) >= 0.01 ? (
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-600 font-bold">Difference</p>
                    <p className={cn(
                      'text-base font-bold tabular-nums',
                      previewPl - s.profitLoss > 0 ? 'text-amber-300' : 'text-emerald-300',
                    )}>
                      {previewPl - s.profitLoss > 0 ? '+' : '−'}{amount(Math.abs(previewPl - s.profitLoss))}
                    </p>
                  </div>
                ) : null}
              </div>
              <p className="text-[10px] text-slate-600 mt-3">
                Total cost − (advance paid + actual balance payable). Positive means money still to leave the
                building; negative means the driver would be paid more than the booking cost.
              </p>
            </div>

            {error ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                {error}
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2 px-6 py-4 border-t border-slate-800 flex-shrink-0">
            <p className="flex-1 text-[10px] text-slate-600 leading-snug">
              Submitting does not pay anyone. It puts your figure in front of the accounts team, who release the
              money on Payable 1.0 as they do today.
            </p>

            {a?.status === 'pending' ? (
              <button
                onClick={() => call('withdraw')} disabled={!!busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700 text-xs font-bold text-slate-200 hover:border-slate-600 transition-colors disabled:opacity-50"
              >
                {busy === 'withdraw' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
                Withdraw
              </button>
            ) : (
              <>
                <button
                  onClick={() => call('save')} disabled={!!busy || locked || costInvalid || balanceInvalid}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700 text-xs font-bold text-slate-200 hover:border-slate-600 transition-colors disabled:opacity-50"
                >
                  {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Save
                </button>
                <button
                  onClick={saveAndSubmit}
                  disabled={!!busy || locked || costInvalid || balanceInvalid || balanceValue === null}
                  title={balanceValue === null ? 'Enter the actual balance payable first' : undefined}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-500/20 border border-violet-500/40 text-xs font-bold text-violet-200 hover:bg-violet-500/30 transition-colors disabled:opacity-50"
                >
                  {busy === 'submit' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Submit to Accounts
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  )
}

// ── Row ───────────────────────────────────────────────────────────────────────

/**
 * What WhatsApp last said about one booking's driver documents.
 *
 * Only the driver-facing send decides the row's state — a copy that failed is
 * a filing problem, not a driver standing at the airport without a name board —
 * but the copy count travels with it so the desk can see one went at all.
 */
interface DeliverySummary {
  status: string
  at: string
  kind: string
  phone: string
  driverName: string | null
  failureReason: string | null
  total: number
  copies: number
  failed: number
}

const DELIVERY_TONE: Record<string, string> = {
  pending:   'text-amber-400',
  accepted:  'text-amber-400',
  held:      'text-amber-400',
  sent:      'text-slate-400',
  delivered: 'text-emerald-400',
  read:      'text-sky-400',
  failed:    'text-rose-400',
}

const DELIVERY_WORD: Record<string, string> = {
  pending:   'handed to WhatsApp, nothing reported back yet',
  accepted:  'were handed to WhatsApp — no delivery has been confirmed',
  held:      'are being held by WhatsApp for review and have not been sent',
  sent:      'sent — WhatsApp has not confirmed it reached the phone',
  delivered: 'delivered to the driver’s phone',
  read:      'opened by the driver',
  failed:    'never arrived',
}

/** Statuses this system wrote itself — nothing has confirmed a delivery. */
const UNCONFIRMED = new Set(['pending', 'accepted', 'held'])

/**
 * The row's one-glance answer to "has he got his paperwork".
 *
 * Nothing at all when no documents were ever sent: an empty badge column would
 * read as a failure, and most rows on most days have simply not reached the
 * point of sending yet.
 */
function DeliveryBadge({ delivery }: { delivery: DeliverySummary | null }) {
  if (!delivery || !delivery.total) return null

  const when = new Date(delivery.at)
  const stamp = Number.isNaN(when.getTime())
    ? ''
    : when.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

  const title = [
    `Documents ${DELIVERY_WORD[delivery.status] ?? delivery.status}`,
    stamp ? `Sent ${stamp}` : '',
    delivery.copies ? `${delivery.copies} copy sent to the standing number` : 'No copy was kept',
    delivery.failureReason ?? '',
  ].filter(Boolean).join('\n')

  return (
    <span
      title={title}
      className={cn('flex items-center gap-0.5 flex-shrink-0', DELIVERY_TONE[delivery.status] ?? 'text-slate-500')}
    >
      {delivery.status === 'failed' || delivery.status === 'held'
        ? <AlertTriangle className="w-3 h-3" />
        : UNCONFIRMED.has(delivery.status)
          // A clock, not a tick: until a receipt arrives nobody knows whether
          // the driver has his paperwork, and a tick said he did.
          ? <Clock className="w-3 h-3" />
          : delivery.status === 'sent'
            ? <Check className="w-3 h-3" />
            : <CheckCheck className="w-3 h-3" />}
      {delivery.copies ? <Copy className="w-2.5 h-2.5 opacity-60" /> : null}
    </span>
  )
}

function Row({
  row, onDriver, onEdit, onDocs, onSendDocs, onChat, delivery, canEdit,
}: {
  row: DriveLogRow
  onDriver: (row: DriveLogRow) => void
  onEdit: (row: DriveLogRow) => void
  onDocs: (row: DriveLogRow) => void
  onSendDocs: (row: DriveLogRow) => void
  onChat: (row: DriveLogRow) => void
  /** What WhatsApp last said about this booking's documents, if anything. */
  delivery: DeliverySummary | null
  canEdit: boolean
}) {
  const [open, setOpen] = useState(false)
  const s = row.settlement
  const e = row.effective
  const inv = row.invoice

  const plTone = e.profitLoss === null ? 'muted'
    : e.profitLoss < -0.01 ? 'over'
    : e.profitLoss < 0.01 ? 'good'
    : 'due'

  return (
    <>
      <tr className={cn(
        'border-b border-slate-800/50 hover:bg-slate-900/40 transition-colors',
        s.state === 'cancelled' && 'opacity-60',
      )}>
        {/* IS / CNTL */}
        <td className="px-3 py-2.5 align-top">
          <button
            onClick={() => setOpen(o => !o)}
            className="flex items-start gap-1.5 text-left group"
          >
            <ChevronRight className={cn(
              'w-3.5 h-3.5 mt-0.5 text-slate-600 group-hover:text-slate-400 transition-transform flex-shrink-0',
              open && 'rotate-90',
            )} />
            <span>
              <span className="block font-mono text-xs font-black text-yellow-400">
                {row.isNumber ?? row.bookingRef}
              </span>
              {isB2cBooking(row.agent) ? (
                <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded border border-sky-500/30 bg-sky-500/10 text-sky-300 text-[9px] font-black" title="Aahaas B2C store order">
                  B2C
                </span>
              ) : (
                <span className="block font-mono text-[10px] text-slate-500">{row.cntlNumber ?? '—'}</span>
              )}
            </span>
          </button>
        </td>

        {/* Arrival */}
        <td className="px-3 py-2.5 align-top whitespace-nowrap">
          <span className="block text-xs font-bold text-slate-200">{formatDay(row.arrivalDate)}</span>
          <span className={cn(
            'block text-[10px]',
            row.daysToArrival < 0 ? 'text-slate-500'
              : row.daysToArrival <= 2 ? 'text-amber-300 font-bold' : 'text-slate-500',
          )}>
            {arrivalLabel(row.daysToArrival)}
          </span>
        </td>

        {/* Client / driver */}
        <td className="px-3 py-2.5 align-top max-w-[220px]">
          <span className="block text-xs text-slate-300 truncate">{row.clientName ?? '—'}</span>
          {row.driver ? (
            <button
              onClick={() => onDriver(row)}
              className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] font-bold text-teal-300 hover:text-teal-200 transition-colors max-w-full"
            >
              <User2 className="w-3 h-3 flex-shrink-0" />
              <span className="truncate">{row.driver.name}</span>
              {row.driver.vehicle?.plateNo ? (
                <span className="font-mono text-[10px] text-slate-500 flex-shrink-0">{row.driver.vehicle.plateNo}</span>
              ) : null}
            </button>
          ) : (
            <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold text-rose-300/80">
              <AlertTriangle className="w-3 h-3" /> no driver
            </span>
          )}
        </td>

        {/* Invoice */}
        <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
          {inv?.amount != null ? (
            <>
              <span className="block text-xs font-bold text-slate-200 tabular-nums">
                {inv.currency} {amount(inv.amount)}
              </span>
              <span className={cn(
                'block text-[10px] font-bold',
                inv.state === 'paid' ? 'text-emerald-400'
                  : inv.state === 'partial' ? 'text-sky-400' : 'text-slate-500',
              )}>
                {inv.state === 'paid' ? 'paid'
                  : inv.state === 'partial' ? `${inv.paidPercent ?? 0}% paid`
                  : inv.state}
              </span>
            </>
          ) : (
            <span className="text-[11px] text-slate-600">{inv?.state === 'unknown' ? 'unreadable' : 'no invoice'}</span>
          )}
        </td>

        {/* The five settlement columns */}
        {s.state === 'ok' ? (
          <>
            <td className="px-3 py-2.5 align-top text-right">
              <Num value={e.totalCost} bold />
              {/* A corrected figure says so, and says what it replaced — a
                  number that silently differs from the accounts system is
                  exactly what this feature exists to stop. */}
              {e.costOverridden ? (
                <span className="block text-[9px] text-violet-300 font-bold" title={`Accounts costed ${amount(s.totalCost)}`}>
                  actual
                </span>
              ) : null}
            </td>
            <td className="px-3 py-2.5 align-top text-right">
              <Num value={s.advance} />
              {s.edited ? <span className="block text-[9px] text-violet-300 font-bold">edited</span> : null}
            </td>
            <td className="px-3 py-2.5 align-top text-right"><Num value={s.balancePayable} /></td>
            <td className="px-3 py-2.5 align-top text-right"><Num value={s.advancePaid} tone={(s.advancePaid ?? 0) > 0 ? 'good' : 'muted'} /></td>
            <td className="px-3 py-2.5 align-top text-right"><Num value={s.restPaid} tone={(s.restPaid ?? 0) > 0 ? 'good' : 'muted'} /></td>

            {/* ── The desk's own two columns ── */}
            <td className="px-3 py-2.5 align-top text-right">
              <ActualCell
                row={row} field="cost" canEdit={canEdit} onEdit={onEdit}
                value={row.actuals?.actualPackageCost ?? null}
                variance={e.costVariance}
              />
            </td>
            <td className="px-3 py-2.5 align-top text-right">
              <ActualCell
                row={row} field="balance" canEdit={canEdit} onEdit={onEdit}
                value={row.actuals?.actualBalancePayable ?? null}
                variance={e.balanceVariance}
              />
            </td>

            <td className="px-3 py-2.5 align-top text-right">
              <Num value={e.profitLoss} tone={plTone} bold />
              {e.overridden && e.profitLossVariance !== null && Math.abs(e.profitLossVariance) >= 0.01 ? (
                <span
                  className={cn('block text-[9px] font-bold', e.profitLossVariance > 0 ? 'text-amber-300' : 'text-emerald-300')}
                  title={`As costed this read ${amount(e.derivedProfitLoss)}`}
                >
                  {e.profitLossVariance > 0 ? '+' : '−'}{amount(Math.abs(e.profitLossVariance))} vs costed
                </span>
              ) : null}
            </td>
          </>
        ) : (
          <td colSpan={8} className="px-3 py-2.5 align-top">
            <span className={cn(
              'inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-bold',
              SETTLEMENT_TONE[s.state],
            )}>
              {s.state === 'cancelled' ? <XCircle className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
              {SETTLEMENT_LABEL[s.state]}
            </span>
            <span className="ml-2 text-[11px] text-slate-500">{s.message}</span>
          </td>
        )}

        {/* The bar */}
        <td className="px-3 py-2.5 align-middle w-[110px]">
          <SettlementBar row={row} />
          <div className="flex items-center gap-1 mt-1">
            {s.stage ? (
              <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">
                {STAGE_LABEL[s.stage]}
              </span>
            ) : null}
            {s.state === 'ok' && s.approval !== 'approved' ? (
              <span className="text-[9px] font-bold uppercase tracking-wide text-amber-400" title="Payable 1.0 will not release money until the P&L is approved">
                · P&amp;L {s.approval}
              </span>
            ) : null}
            {/* The paperwork that travels with this file — name board and the
                three settlement forms, prefilled from the row and printable. */}
            <button
              onClick={() => onDocs(row)}
              title="Settlement documents — name board, transport, local visit, tour"
              className="ml-auto p-1 rounded-md text-slate-500 hover:text-yellow-300 hover:bg-yellow-500/10 transition-colors"
            >
              <FileDown className="w-3.5 h-3.5" />
            </button>
            {/* Whether the last send actually reached the driver's phone. */}
            <DeliveryBadge delivery={delivery} />
            {/* The same paperwork, to the driver's phone instead of the printer. */}
            <button
              onClick={() => onSendDocs(row)}
              title={row.driver?.phone
                ? `Send the documents to ${row.driver.name} on WhatsApp (${row.driver.phone})`
                : 'Send the documents to a driver on WhatsApp'}
              className="p-1 rounded-md text-slate-500 hover:text-emerald-300 hover:bg-emerald-500/10 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
            {/* And the conversation, on the company's number rather than someone's own. */}
            <button
              onClick={() => onChat(row)}
              title={row.driver?.name
                ? `Chat with ${row.driver.name} on WhatsApp`
                : 'No driver is allocated to this file yet'}
              className="p-1 rounded-md text-slate-500 hover:text-teal-300 hover:bg-teal-500/10 transition-colors"
            >
              <MessagesSquare className="w-3.5 h-3.5" />
            </button>
          </div>
        </td>
      </tr>

      {open ? (
        <tr className="border-b border-slate-800/50 bg-slate-950/60">
          <td colSpan={13} className="px-6 py-4">
            <div className="grid gap-5 lg:grid-cols-3">

              <div>
                <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold mb-2">Booking</p>
                <dl className="space-y-1 text-xs">
                  <div className="flex gap-2"><dt className="text-slate-500 w-24">Reference</dt><dd className="text-slate-200 font-mono">{row.bookingRef}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500 w-24">Agent</dt><dd className="text-slate-200">{row.agent ?? '—'}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500 w-24">File handler</dt><dd className="text-slate-200">{row.fileHandler ?? '—'}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500 w-24">Tour</dt><dd className="text-slate-200">{formatDay(row.arrivalDate)} → {formatDay(row.departureDate)}{row.nights !== null ? ` · ${row.nights}n` : ''}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500 w-24">Pax</dt><dd className="text-slate-200">{row.pax}</dd></div>
                </dl>
                <div className="flex gap-2 mt-3">
                  <Link
                    href={`/dashboard/bookings/${row.bookingRef}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800/70 border border-slate-700 text-[11px] font-bold text-slate-200 hover:border-slate-600 transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" /> Open booking
                  </Link>
                  {/* Straight to this file on the board, not to the board's
                      own default week — the two screens are worked by the same
                      person, minutes apart, about the same booking. */}
                  <Link
                    href={`/dashboard/srilanka/driver-allocation?ref=${encodeURIComponent(row.bookingRef)}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800/70 border border-slate-700 text-[11px] font-bold text-slate-200 hover:border-slate-600 transition-colors"
                  >
                    <Car className="w-3 h-3" /> Allocation board
                  </Link>
                  <button
                    onClick={() => onDocs(row)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-yellow-500/10 border border-yellow-500/30 text-[11px] font-bold text-yellow-300 hover:bg-yellow-500/20 transition-colors"
                  >
                    <FileDown className="w-3 h-3" /> Documents
                  </button>
                  <button
                    onClick={() => onSendDocs(row)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/20 transition-colors"
                  >
                    <MessageCircle className="w-3 h-3" /> Send documents to driver
                  </button>
                  <button
                    onClick={() => onChat(row)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-500/10 border border-teal-500/30 text-[11px] font-bold text-teal-300 hover:bg-teal-500/20 transition-colors"
                  >
                    <MessagesSquare className="w-3 h-3" /> Chat with driver
                  </button>
                </div>
              </div>

              <div>
                <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold mb-2">
                  What the envelope is made of
                </p>
                {s.sections.length ? (
                  <div className="space-y-1.5">
                    {s.sections.map(sec => (
                      <div key={sec.code} className="flex items-center gap-2">
                        <span className={cn('px-1.5 py-0.5 rounded border text-[9px] font-black uppercase', CATEGORY_TONE[sec.code])}>
                          {sec.label}
                        </span>
                        <span className="flex-1 border-b border-dashed border-slate-800" />
                        <span className="text-xs tabular-nums font-semibold text-slate-200">{amount(sec.amount)}</span>
                      </div>
                    ))}
                    {s.transportCost !== null ? (
                      <p className="text-[10px] text-slate-500 pt-1">
                        Transport lines alone: <span className="tabular-nums font-semibold text-slate-400">{amount(s.transportCost)}</span>
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">{s.message ?? 'No costed sections on this booking.'}</p>
                )}
              </div>

              <div>
                <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold mb-2">Settlement</p>
                <dl className="space-y-1 text-xs">
                  <div className="flex gap-2"><dt className="text-slate-500 w-32">Currency</dt><dd className="text-slate-200">{s.currency}{s.lkrAvailable ? '' : ' (no LKR rate)'}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500 w-32">Rate used</dt><dd className="text-slate-200 tabular-nums">{s.rate ? `USD 1 = ${s.rate}` : '—'}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500 w-32">Computed advance</dt><dd className="text-slate-200 tabular-nums">{amount(s.computedAdvance)}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500 w-32">Releases recorded</dt><dd className="text-slate-200">{s.paymentCount}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500 w-32">Costed lines</dt><dd className="text-slate-200">{s.lineCount}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500 w-32">P&amp;L approval</dt><dd className={cn('font-bold', s.approval === 'approved' ? 'text-emerald-300' : 'text-amber-300')}>{s.approval}</dd></div>
                </dl>
                {s.computedAt ? (
                  <p className="text-[10px] text-slate-600 mt-2 flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Accounts figures computed {freshness(s.computedAt)}
                  </p>
                ) : null}
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

const SORT_LABELS: { value: DriveLogSortField; label: string }[] = [
  { value: 'arrival',  label: 'Arrival' },
  { value: 'isNumber', label: 'IS number' },
  { value: 'driver',   label: 'Driver' },
  { value: 'invoice',  label: 'Invoice' },
  { value: 'cost',     label: 'Total cost' },
  { value: 'advance',  label: 'Advance' },
  { value: 'balance',  label: 'Balance payable' },
  { value: 'profit',   label: 'Transport P/L' },
  { value: 'variance', label: 'P/L vs costed' },
]

const STAGE_CHIPS: { value: DriveLogStage; label: string }[] = [
  { value: 'all',         label: 'All' },
  { value: 'advance_due', label: 'Advance due' },
  { value: 'rest_due',    label: 'Rest due' },
  { value: 'settled',     label: 'Settled' },
  { value: 'uncosted',    label: 'Not costed' },
]

export default function DriveLogPage() {
  const { data: session } = useSession()
  const today = useMemo(() => dayKey(), [])
  const defaultDay = useMemo(() => shiftDay(today, DEFAULT_ARRIVAL_OFFSET_DAYS), [today])

  const [query, setQuery] = useState<DriveLogQuery>({
    dateField: 'arrivalDate',
    from: defaultDay,
    to: defaultDay,
    search: '',
    stage: 'all',
    approval: 'all',
    driver: 'all',
    actuals: 'all',
    openOnly: false,
    includeHotelOnly: false,
    source: 'all',
    sortBy: 'arrival',
    sortDir: 'asc',
  })

  const [searchDraft, setSearchDraft] = useState('')

  /**
   * Arriving from the allocation board on one booking.
   *
   * `?ref=IS48634` widens the date window to the whole month around today and
   * searches for that file, because the board is worked weeks ahead of the
   * Drive Log's two-day default and a link that lands on an empty table is a
   * link nobody clicks twice.
   *
   * Read off `window.location` rather than `useSearchParams` so this page needs
   * no Suspense boundary for one optional query parameter.
   */
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref')?.trim()
    if (!ref) return
    setSearchDraft(ref)
    setQuery(q => ({
      ...q,
      search: ref,
      from: shiftDay(dayKey(), -30),
      to:   shiftDay(dayKey(), 60),
    }))
  }, [])
  const [data, setData]       = useState<DriveLogResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)
  const [view, setView]       = useState<DriveLogView>('day')
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null)
  const [panelRow, setPanelRow]   = useState<DriveLogRow | null>(null)
  const [editRow, setEditRow]     = useState<DriveLogRow | null>(null)
  /** The booking whose settlement paperwork is open, if any. */
  const [docsRow, setDocsRow]     = useState<DriveLogRow | null>(null)
  /** The booking whose paperwork is being sent to a driver on WhatsApp. */
  const [sendRow, setSendRow]     = useState<DriveLogRow | null>(null)
  /** The driver the chat dock is open on, if any. */
  const [chatTarget, setChatTarget] = useState<DriverChatTarget | null>(null)
  /**
   * What WhatsApp last said about each booking's documents.
   *
   * Kept beside the rows rather than inside them: the Drive Log's rows are the
   * accounts system's answer and are replaced wholesale on every reload, while
   * a delivery receipt arrives minutes later on its own clock.
   */
  const [deliveries, setDeliveries] = useState<Record<string, DeliverySummary>>({})

  /**
   * Who may state that the accounts system's figure is wrong.
   *
   * Deliberately narrower than who may read this page: the whole log runs on
   * `pnl:read`, but entering an actual and asking for money to be released
   * against it is `pnl:view_profit` — the Accounts and admin roles. The API
   * enforces the same rule; this only decides whether the cells offer to be
   * typed in, so a Ground user is not shown a control that will refuse them.
   */
  const role = session?.user?.role as UserRole | undefined
  const canEditActuals = !!role && hasPermission(role, 'pnl:view_profit')

  // The search box types faster than the accounts database answers.
  useEffect(() => {
    const t = setTimeout(() => setQuery(q => (q.search === searchDraft ? q : { ...q, search: searchDraft })), 400)
    return () => clearTimeout(t)
  }, [searchDraft])

  const reqId = useRef(0)

  const load = useCallback(async (q: DriveLogQuery) => {
    const id = ++reqId.current
    setLoading(true); setError(null)
    try {
      const res = await fetch(`/api/srilanka/drive-log?${driveLogSearchParams(q)}`)
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error ?? 'Failed to load the drive log')
      // A slow request must never overwrite a newer one's answer.
      if (id === reqId.current) setData(json.data as DriveLogResponse)
    } catch (err) {
      if (id === reqId.current) { setError((err as Error).message); setData(null) }
    } finally {
      if (id === reqId.current) setLoading(false)
    }
  }, [])

  useEffect(() => { load(query) }, [query, load])

  // Memoised because two useMemos below depend on it: `data?.rows ?? []`
  // yields a fresh array on every render, which would recompute the groups and
  // the freshness stamp on every keystroke.
  const rows   = useMemo(() => data?.rows ?? [], [data])
  // Recomputed here rather than read off the response: a figure saved a moment
  // ago is already folded into `rows`, and a footer still showing the totals
  // the server sent would contradict the line above it.
  const totals = useMemo(() => driveLogTotals(rows), [rows])
  const groups = useMemo(() => groupDriveLogRows(rows, view), [rows, view])

  /**
   * Ask what became of the documents for the rows currently on screen.
   *
   * One request for the whole table rather than one per row, and re-run when
   * the rows change rather than on a timer: a receipt that lands while nobody
   * is looking will be there on the next load, and the send dialog does the
   * live watching for the send that is actually being watched.
   */
  const refs = useMemo(() => rows.map(r => r.bookingRef).filter(Boolean), [rows])

  const loadDeliveries = useCallback(async (list: string[]) => {
    if (!list.length) { setDeliveries({}); return }
    try {
      const res  = await fetch(`/api/srilanka/drive-log/documents/deliveries?refs=${encodeURIComponent(list.join(','))}`)
      const json = await res.json().catch(() => null)
      if (!res.ok) return
      setDeliveries((json.data?.summary ?? {}) as Record<string, DeliverySummary>)
    } catch {
      /* A missing receipt is not a missing row — the table stands without it. */
    }
  }, [])

  useEffect(() => { void loadDeliveries(refs) }, [refs, loadDeliveries])

  const openChat = useCallback((row: DriveLogRow) => {
    setChatTarget({
      bookingRef:  row.bookingRef,
      title:       row.isNumber ?? row.bookingRef,
      driverName:  row.driver?.name ?? null,
      driverPhone: row.driver?.phone ?? null,
      vehicle:     [row.driver?.vehicle?.type, row.driver?.vehicle?.plateNo].filter(Boolean).join(' · ') || null,
    })
  }, [])

  const set = (patch: Partial<DriveLogQuery>) => setQuery(q => ({ ...q, ...patch }))

  /**
   * Fold a saved figure back into the rows on screen.
   *
   * Patched in place rather than refetched: re-reading the whole window means
   * three database round trips and a visible flicker, to learn one thing this
   * request already returned. The effective figures are recomputed with the
   * same function the server uses, so the row, its group subtotal and the
   * footer all move together and none of them can drift from the API's answer.
   */
  const applyActuals = useCallback((bookingId: string, actuals: TransportActuals) => {
    setData(prev => {
      if (!prev) return prev
      return {
        ...prev,
        rows: prev.rows.map(r => r.bookingId === bookingId
          ? { ...r, actuals, effective: deriveEffective(r.settlement, actuals) }
          : r),
      }
    })
    setEditRow(prev => (prev && prev.bookingId === bookingId
      ? { ...prev, actuals, effective: deriveEffective(prev.settlement, actuals) }
      : prev))
  }, [])

  const setDay = (day: string) => set({ from: day, to: day })
  const setSpan = (fromDay: string, days: number) => set({ from: fromDay, to: shiftDay(fromDay, days) })

  const download = async (kind: 'pdf' | 'xlsx') => {
    setExporting(kind)
    try {
      const path = kind === 'pdf' ? 'export-pdf' : 'export'
      const res = await fetch(`/api/srilanka/drive-log/${path}?${driveLogSearchParams(query)}`)
      if (!res.ok) {
        const json = await res.json().catch(() => null)
        throw new Error(json?.error ?? 'The download could not be generated')
      }
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href = url
      a.download = `drive-log-${query.from}${query.from === query.to ? '' : `_${query.to}`}.${kind}`
      document.body.appendChild(a); a.click(); a.remove()
      URL.revokeObjectURL(url)
      toast.success(kind === 'pdf' ? 'PDF downloaded' : 'Spreadsheet downloaded')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setExporting(null)
    }
  }

  // The oldest snapshot on screen — the honest age of everything shown.
  const oldest = useMemo(() => {
    const stamps = rows.map(r => r.settlement.computedAt).filter((v): v is string => !!v).sort()
    return stamps[0] ?? null
  }, [rows])

  const spanDays = daysBetween(query.from, query.to)

  return (
    <div className="min-h-screen bg-[#060a14] text-white">
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div className="absolute top-0 right-0 w-[600px] h-[400px] bg-emerald-700/5 rounded-full blur-[120px]" />
        <div className="absolute bottom-0 left-0 w-[500px] h-[400px] bg-yellow-700/5 rounded-full blur-[100px]" />
      </div>

      <div className="relative z-10 max-w-[1700px] mx-auto px-6 py-8 space-y-5">

        {/* ── Header ── */}
        <div className="flex flex-wrap items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-yellow-500/10 border border-yellow-500/25 flex items-center justify-center flex-shrink-0">
            <CountryFlag country="SRILANKA" className="w-7 h-5" />
          </div>
          <div className="flex-1 min-w-[280px]">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-black tracking-tight">Drive Log</h1>
              <span className="px-2 py-0.5 rounded-md bg-yellow-500/15 border border-yellow-500/30 text-yellow-300 text-[10px] font-black uppercase tracking-wider">
                Sri Lanka
              </span>
            </div>
            <p className="text-sm text-slate-400 mt-0.5">
              {windowLabel(data?.outsideWindow ? { ...query, ...data.window } : query)} · {rows.length} of {data?.matched ?? 0} booking{(data?.matched ?? 0) === 1 ? '' : 's'}
              {oldest ? <span className="text-slate-600"> · accounts figures {freshness(oldest)}</span> : null}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => load(query)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900/60 border border-slate-800 text-xs font-bold text-slate-300 hover:text-white hover:border-slate-700 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} /> Refresh
            </button>
            <button
              onClick={() => download('xlsx')}
              disabled={!!exporting || loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20 transition-colors disabled:opacity-50"
            >
              {exporting === 'xlsx' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
              Excel
            </button>
            <button
              onClick={() => download('pdf')}
              disabled={!!exporting || loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-yellow-500/10 border border-yellow-500/30 text-xs font-bold text-yellow-300 hover:bg-yellow-500/20 transition-colors disabled:opacity-50"
            >
              {exporting === 'pdf' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
              PDF
            </button>
          </div>
        </div>

        {/* ── Degradation notices ── */}
        {data && !data.advancesAvailable ? (
          <div className="rounded-xl border border-orange-500/30 bg-orange-500/10 px-4 py-2.5 text-xs text-orange-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            The accounts database could not be read, so no settlement figures are shown. The booking and driver
            columns are still live.
          </div>
        ) : null}
        {data && data.advancesAvailable && !data.invoicesAvailable ? (
          <div className="rounded-xl border border-orange-500/30 bg-orange-500/10 px-4 py-2.5 text-xs text-orange-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            The invoice ledger could not be read — the Invoice column is blank, every other figure is current.
          </div>
        ) : null}
        {data && data.advancesAvailable && !data.actualsAvailable ? (
          <div className="rounded-xl border border-orange-500/30 bg-orange-500/10 px-4 py-2.5 text-xs text-orange-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            The desk&rsquo;s saved actual figures could not be read, so every row is showing the costed figures
            alone. Do not enter new ones until this clears — a save would not be able to see what is already there.
          </div>
        ) : null}
        {data?.outsideWindow ? (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-200 flex items-center gap-2">
            <CalendarDays className="w-4 h-4 flex-shrink-0" />
            Nothing matches &ldquo;{data.query.search}&rdquo; in {windowLabel(data.query).toLowerCase()}, so matches
            from all dates are shown.
          </div>
        ) : null}
        {data?.truncated ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            This window holds {data.matched} bookings; only the first {rows.length} are shown. Narrow the dates
            to see the rest — every total on this page counts only what is displayed.
          </div>
        ) : null}

        {/* ── KPIs ── */}
        <div className="flex flex-wrap gap-3">
          <Kpi
            label="Total transport cost" value={`LKR ${amount(totals.effectiveTotalCost)}`}
            sub={`${totals.costedRows} costed file${totals.costedRows === 1 ? '' : 's'}`}
            icon={Layers} tone="bg-slate-500/10 border-slate-500/30 text-slate-300"
          />
          <Kpi
            label="Driver advance" value={`LKR ${amount(totals.advance)}`}
            sub={`released LKR ${amount(totals.advancePaid)}`}
            icon={Wallet} tone="bg-violet-500/10 border-violet-500/30 text-violet-300"
          />
          <Kpi
            label="Balance payable" value={`LKR ${amount(totals.balancePayable)}`}
            sub={`paid LKR ${amount(totals.restPaid)}`}
            icon={Banknote} tone="bg-sky-500/10 border-sky-500/30 text-sky-300"
          />
          <Kpi
            label="Actually paid" value={`LKR ${amount(totals.paid)}`}
            sub={`${totals.settled} settled · ${totals.advanceDue + totals.restDue} open`}
            icon={BadgeCheck} tone="bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
          />
          <Kpi
            label="Transport P/L" value={`LKR ${amount(totals.effectiveProfitLoss)}`}
            sub={Math.abs(totals.profitLossVariance) >= 0.01
              ? `${totals.profitLossVariance > 0 ? '+' : '−'}${amount(Math.abs(totals.profitLossVariance))} vs costed`
              : totals.overpaid ? `${totals.overpaid} overpaid file${totals.overpaid === 1 ? '' : 's'}` : 'still owed · cost less what was released'}
            icon={totals.effectiveProfitLoss > 0.01 ? TrendingUp : TrendingDown}
            tone={totals.effectiveProfitLoss > 0.01
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'}
          />
          <Kpi
            label="Actuals" value={`${totals.costCorrected + totals.balanceCorrected} corrected`}
            sub={totals.awaitingAccounts
              ? `${totals.awaitingAccounts} with accounts${totals.sentBack ? ` · ${totals.sentBack} sent back` : ''}`
              : totals.settledFromActuals ? `${totals.settledFromActuals} settled from them` : 'nothing submitted'}
            icon={Send} tone="bg-violet-500/10 border-violet-500/30 text-violet-300"
          />
          <Kpi
            label="Client invoiced" value={`USD ${amount(totals.invoiceUsd)}`}
            sub={totals.invoiceOtherCcy ? `${totals.invoiceOtherCcy} in another currency excluded` : 'across this window'}
            icon={Gauge} tone="bg-yellow-500/10 border-yellow-500/30 text-yellow-300"
          />
        </div>

        {(totals.uncostedRows || totals.noRateRows) ? (
          <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Sparkles className="w-3 h-3" />
            {totals.uncostedRows ? `${totals.uncostedRows} booking(s) not costed yet` : ''}
            {totals.uncostedRows && totals.noRateRows ? ' · ' : ''}
            {totals.noRateRows ? `${totals.noRateRows} carry no LKR rate` : ''}
            {' '}— excluded from every total above.
          </p>
        ) : null}

        {/* ── Filters ── */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/30 p-4 space-y-3">

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
              <input
                value={searchDraft}
                onChange={e => setSearchDraft(e.target.value)}
                placeholder="Search IS#, B2C order, CNTL, client, agent, file handler, driver…"
                className="w-full pl-9 pr-9 py-2 rounded-xl bg-slate-950/60 border border-slate-800 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-slate-600"
              />
              {searchDraft ? (
                <button onClick={() => setSearchDraft('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-1.5">
              <select
                value={query.dateField}
                onChange={e => set({ dateField: e.target.value as DriveLogQuery['dateField'] })}
                className="px-2.5 py-2 rounded-xl bg-slate-950/60 border border-slate-800 text-xs font-bold text-slate-300 focus:outline-none focus:border-slate-600"
              >
                <option value="arrivalDate">Arrival date</option>
                <option value="departureDate">Departure date</option>
              </select>
              <input
                type="date" value={query.from}
                onChange={e => set({ from: e.target.value || defaultDay })}
                className="px-2.5 py-2 rounded-xl bg-slate-950/60 border border-slate-800 text-xs font-mono text-slate-300 focus:outline-none focus:border-slate-600"
              />
              <span className="text-slate-600">→</span>
              <input
                type="date" value={query.to}
                onChange={e => set({ to: e.target.value || query.from })}
                className="px-2.5 py-2 rounded-xl bg-slate-950/60 border border-slate-800 text-xs font-mono text-slate-300 focus:outline-none focus:border-slate-600"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <Chip active={query.from === defaultDay && query.to === defaultDay} onClick={() => setDay(defaultDay)}>
                D+2 · default
              </Chip>
              <Chip active={query.from === today && query.to === today} onClick={() => setDay(today)}>Today</Chip>
              <Chip active={query.from === shiftDay(today, 1) && query.to === shiftDay(today, 1)} onClick={() => setDay(shiftDay(today, 1))}>Tomorrow</Chip>
              <Chip active={query.from === today && spanDays === 6} onClick={() => setSpan(today, 6)}>Next 7d</Chip>
              <Chip active={query.from === shiftDay(today, -7) && query.to === shiftDay(today, -1)} onClick={() => set({ from: shiftDay(today, -7), to: shiftDay(today, -1) })}>Last 7d</Chip>
              <Chip active={query.from === today && spanDays === 29} onClick={() => setSpan(today, 29)}>Next 30d</Chip>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-800/60">
            <div className="flex items-center gap-1.5 pt-2">
              <Filter className="w-3.5 h-3.5 text-slate-600" />
              {STAGE_CHIPS.map(c => (
                <Chip key={c.value} active={query.stage === c.value} onClick={() => set({ stage: c.value })}>
                  {c.label}
                </Chip>
              ))}
            </div>

            <div className="flex items-center gap-1.5 pt-2">
              {(['all', 'B2B', 'B2C'] as DriveLogSource[]).map(v => (
                <Chip
                  key={v} active={(query.source ?? 'all') === v} onClick={() => set({ source: v })}
                  tone={v === 'B2C' ? 'bg-sky-500/15 border-sky-500/40 text-sky-300' : undefined}
                >
                  {v === 'all' ? 'B2B + B2C' : v}
                </Chip>
              ))}
            </div>

            <div className="flex items-center gap-1.5 pt-2">
              {(['all', 'approved', 'pending'] as DriveLogApproval[]).map(v => (
                <Chip
                  key={v} active={query.approval === v} onClick={() => set({ approval: v })}
                  tone={v === 'pending' ? 'bg-amber-500/15 border-amber-500/40 text-amber-300' : undefined}
                >
                  {v === 'all' ? 'Any P&L' : v === 'approved' ? 'P&L approved' : 'P&L pending'}
                </Chip>
              ))}
            </div>

            <div className="flex items-center gap-1.5 pt-2">
              {(['all', 'assigned', 'unassigned'] as DriveLogDriver[]).map(v => (
                <Chip
                  key={v} active={query.driver === v} onClick={() => set({ driver: v })}
                  tone={v === 'unassigned' ? 'bg-rose-500/15 border-rose-500/40 text-rose-300' : undefined}
                >
                  {v === 'all' ? 'Any driver' : v === 'assigned' ? 'Allocated' : 'No driver'}
                </Chip>
              ))}
            </div>

            <div className="flex items-center gap-1.5 pt-2">
              {([
                ['all', 'Any figures'],
                ['corrected', 'Corrected'],
                ['pending', 'With accounts'],
                ['sent_back', 'Sent back'],
                ['untouched', 'Untouched'],
              ] as [DriveLogActuals, string][]).map(([v, label]) => (
                <Chip
                  key={v} active={query.actuals === v} onClick={() => set({ actuals: v })}
                  tone={v === 'sent_back'
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                    : v === 'pending' ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    : 'bg-violet-500/15 border-violet-500/40 text-violet-300'}
                >
                  {label}
                </Chip>
              ))}
            </div>

            <div className="flex items-center gap-1.5 pt-2">
              <Chip
                active={query.openOnly} onClick={() => set({ openOnly: !query.openOnly })}
                tone="bg-amber-500/15 border-amber-500/40 text-amber-300"
              >
                Open items only
              </Chip>
              <Chip active={query.includeHotelOnly} onClick={() => set({ includeHotelOnly: !query.includeHotelOnly })}>
                🏨 Include hotel-only
              </Chip>
            </div>

            <div className="flex items-center gap-1.5 pt-2 ml-auto">
              <span className="text-[10px] uppercase tracking-wider text-slate-600 font-bold">View</span>
              <Chip active={view === 'day'} onClick={() => setView('day')}>By day</Chip>
              <Chip active={view === 'driver'} onClick={() => setView('driver')}>By driver</Chip>

              <span className="w-px h-4 bg-slate-800 mx-1" />

              <select
                value={query.sortBy}
                onChange={e => set({ sortBy: e.target.value as DriveLogSortField })}
                className="px-2 py-1 rounded-lg bg-slate-950/60 border border-slate-800 text-[11px] font-bold text-slate-300 focus:outline-none focus:border-slate-600"
              >
                {SORT_LABELS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
              <button
                onClick={() => set({ sortDir: query.sortDir === 'asc' ? 'desc' : 'asc' })}
                className="p-1.5 rounded-lg bg-slate-950/60 border border-slate-800 text-slate-400 hover:text-white transition-colors"
                title={query.sortDir === 'asc' ? 'Ascending' : 'Descending'}
              >
                {query.sortDir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* ── Table ── */}
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/20 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1280px]">
              <thead>
                <tr className="bg-slate-950/70 border-b border-slate-800">
                  <th className="px-3 py-2.5 text-left text-[10px] uppercase tracking-wider text-slate-500 font-black">IS # / CNTL</th>
                  <th className="px-3 py-2.5 text-left text-[10px] uppercase tracking-wider text-slate-500 font-black">Arrival</th>
                  <th className="px-3 py-2.5 text-left text-[10px] uppercase tracking-wider text-slate-500 font-black">Client / Driver</th>
                  <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider text-slate-500 font-black">Invoice</th>
                  <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider text-slate-500 font-black" title="Balance payable + driver advance">Total cost</th>
                  <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider text-slate-500 font-black" title="The envelope handed to the driver at the start of the tour">Advance</th>
                  <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider text-slate-500 font-black" title="The rest payment: total cost less the advance">Balance payable</th>
                  <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider text-slate-500 font-black" title="Of the envelope, what has actually been handed over">Advance paid</th>
                  <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider text-slate-500 font-black" title="Of the rest payment, what the accounts team has released">Paid balance</th>
                  <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider text-violet-400/70 font-black" title="What the desk says the whole transport package really cost. Overrides Total cost in the P/L when set.">Actual pkg cost</th>
                  <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider text-violet-400/70 font-black" title="What the desk says the driver is really owed after the advance. This is the figure submitted to the accounts team.">Actual balance</th>
                  <th className="px-3 py-2.5 text-right text-[10px] uppercase tracking-wider text-slate-500 font-black" title="Transport P/L — total cost less (advance paid + the balance that will actually be paid). Actuals win over the costed figures. Positive: still owed to the driver. Negative: the driver would be paid more than the booking cost.">Transport P/L</th>
                  <th className="px-3 py-2.5 text-left text-[10px] uppercase tracking-wider text-slate-500 font-black">Settlement</th>
                </tr>
              </thead>

              <tbody>
                {loading && rows.length === 0 ? (
                  <tr><td colSpan={13} className="px-6 py-16 text-center">
                    <Loader2 className="w-6 h-6 text-slate-600 animate-spin mx-auto" />
                    <p className="text-sm text-slate-500 mt-3">Reading bookings, driver advances and invoices…</p>
                  </td></tr>
                ) : error ? (
                  <tr><td colSpan={13} className="px-6 py-16 text-center">
                    <AlertTriangle className="w-6 h-6 text-rose-400 mx-auto" />
                    <p className="text-sm text-rose-300 mt-3">{error}</p>
                    <button onClick={() => load(query)} className="mt-3 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200">
                      Try again
                    </button>
                  </td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={13} className="px-6 py-16 text-center">
                    <CalendarDays className="w-6 h-6 text-slate-700 mx-auto" />
                    <p className="text-sm text-slate-500 mt-3">
                      No Sri Lankan bookings match these filters in {windowLabel(query).toLowerCase()}.
                    </p>
                  </td></tr>
                ) : (
                  groups.map(g => (
                    <GroupBlock
                      key={g.key} group={g} view={view}
                      onDriver={setPanelRow} onEdit={setEditRow} onDocs={setDocsRow} onSendDocs={setSendRow}
                      onChat={openChat} deliveries={deliveries}
                      canEdit={canEditActuals}
                    />
                  ))
                )}
              </tbody>

              {rows.length > 0 ? (
                <tfoot>
                  <tr className="bg-slate-950/80 border-t-2 border-slate-800">
                    <td colSpan={4} className="px-3 py-3 text-xs font-black text-slate-300 uppercase tracking-wider">
                      Total · {totals.costedRows} costed
                    </td>
                    <td className="px-3 py-3 text-right"><Num value={totals.effectiveTotalCost} bold /></td>
                    <td className="px-3 py-3 text-right"><Num value={totals.advance} bold /></td>
                    <td className="px-3 py-3 text-right"><Num value={totals.balancePayable} bold /></td>
                    <td className="px-3 py-3 text-right"><Num value={totals.advancePaid} tone="good" bold /></td>
                    <td className="px-3 py-3 text-right"><Num value={totals.restPaid} tone="good" bold /></td>
                    <td className="px-3 py-3 text-right">
                      <span className="block text-[9px] uppercase tracking-wide text-violet-400/70 font-black">
                        {totals.costCorrected} corrected
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <span className="block text-[9px] uppercase tracking-wide text-violet-400/70 font-black">
                        {totals.balanceCorrected} corrected
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <Num value={totals.effectiveProfitLoss} tone={totals.effectiveProfitLoss > 0.01 ? 'due' : 'good'} bold />
                      {Math.abs(totals.profitLossVariance) >= 0.01 ? (
                        <span
                          className={cn('block text-[9px] font-bold', totals.profitLossVariance > 0 ? 'text-amber-300' : 'text-emerald-300')}
                          title={`As costed the total P/L reads ${amount(totals.profitLoss)}`}
                        >
                          {totals.profitLossVariance > 0 ? '+' : '−'}{amount(Math.abs(totals.profitLossVariance))} vs costed
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-3 text-[10px] text-slate-600">LKR</td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </div>

        <p className="text-[11px] text-slate-600 leading-relaxed max-w-3xl">
          Every figure in the settlement columns was derived by the Apple Accounts system and is shown here
          unchanged — this screen never computes, moves or approves money. Advances are released on Payable 1.0,
          and a booking whose P&amp;L is not approved will show a full envelope with nothing paid against it.
        </p>
      </div>

      {editRow ? (
        <ActualsDialog
          row={editRow}
          onClose={() => setEditRow(null)}
          onSaved={applyActuals}
        />
      ) : null}

      {sendRow ? (
        <SendDocsWhatsAppDialog
          bookingRef={sendRow.bookingRef}
          title={sendRow.isNumber ?? sendRow.bookingRef}
          driverId={sendRow.driver?.id ?? null}
          onClose={() => { setSendRow(null); void loadDeliveries(refs) }}
          onOpenChat={() => openChat(sendRow)}
        />
      ) : null}

      {/* Docked rather than modal: a conversation with a driver runs alongside
          the work, and closing the table to have it would be the wrong trade. */}
      {chatTarget ? (
        <DriverChatDock
          target={chatTarget}
          onClose={() => setChatTarget(null)}
          onOpenDocs={() => {
            const row = rows.find(r => r.bookingRef === chatTarget.bookingRef)
            if (row) setSendRow(row)
          }}
        />
      ) : null}

      {docsRow ? (
        <SettlementDocsDialog
          bookingRef={docsRow.bookingRef}
          title={docsRow.isNumber ?? docsRow.bookingRef}
          onClose={() => setDocsRow(null)}
        />
      ) : null}

      {panelRow ? (
        <DriverPanel
          driverId={panelRow.driver?.id ?? null}
          fallback={panelRow.driver}
          rows={rows}
          onClose={() => setPanelRow(null)}
        />
      ) : null}
    </div>
  )
}

/** One heading and its rows, with the subtotal that makes the group self-checking. */
function GroupBlock({
  group, view, onDriver, onEdit, onDocs, onSendDocs, onChat, deliveries, canEdit,
}: {
  group: ReturnType<typeof groupDriveLogRows>[number]
  view: DriveLogView
  onDriver: (row: DriveLogRow) => void
  onEdit: (row: DriveLogRow) => void
  onDocs: (row: DriveLogRow) => void
  onSendDocs: (row: DriveLogRow) => void
  onChat: (row: DriveLogRow) => void
  deliveries: Record<string, DeliverySummary>
  canEdit: boolean
}) {
  const [open, setOpen] = useState(true)
  const t = group.totals

  return (
    <>
      <tr className="bg-slate-950/50 border-y border-slate-800">
        <td colSpan={4} className="px-3 py-2">
          <button onClick={() => setOpen(o => !o)} className="flex items-center gap-2 text-left group">
            <ChevronDown className={cn('w-3.5 h-3.5 text-slate-600 transition-transform', !open && '-rotate-90')} />
            {view === 'driver' ? <User2 className="w-3.5 h-3.5 text-teal-400" /> : <CalendarDays className="w-3.5 h-3.5 text-sky-400" />}
            <span className="text-xs font-black text-white">{group.label}</span>
            {group.sublabel ? <span className="text-[11px] text-slate-500">{group.sublabel}</span> : null}
            {t.unassigned && view === 'day' ? (
              <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[9px] font-black uppercase">
                {t.unassigned} unallocated
              </span>
            ) : null}
            {t.unapproved ? (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[9px] font-black uppercase">
                {t.unapproved} P&amp;L pending
              </span>
            ) : null}
            {t.awaitingAccounts ? (
              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[9px] font-black uppercase">
                {t.awaitingAccounts} with accounts
              </span>
            ) : null}
            {t.sentBack ? (
              <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[9px] font-black uppercase">
                {t.sentBack} sent back
              </span>
            ) : null}
          </button>
        </td>
        <td className="px-3 py-2 text-right"><Num value={t.effectiveTotalCost} tone="muted" /></td>
        <td className="px-3 py-2 text-right"><Num value={t.advance} tone="muted" /></td>
        <td className="px-3 py-2 text-right"><Num value={t.balancePayable} tone="muted" /></td>
        <td className="px-3 py-2 text-right"><Num value={t.advancePaid} tone="muted" /></td>
        <td className="px-3 py-2 text-right"><Num value={t.restPaid} tone="muted" /></td>
        <td className="px-3 py-2 text-right">
          {t.costCorrected ? (
            <span className="text-[9px] uppercase tracking-wide text-violet-400/70 font-black">{t.costCorrected} actual</span>
          ) : null}
        </td>
        <td className="px-3 py-2 text-right">
          {t.balanceCorrected ? (
            <span className="text-[9px] uppercase tracking-wide text-violet-400/70 font-black">{t.balanceCorrected} actual</span>
          ) : null}
        </td>
        <td className="px-3 py-2 text-right"><Num value={t.effectiveProfitLoss} tone={t.effectiveProfitLoss > 0.01 ? 'due' : 'good'} /></td>
        <td className="px-3 py-2">
          <div className="flex items-center gap-1 text-[10px] text-slate-600">
            <Users className="w-3 h-3" /> {group.rows.length}
            {view === 'driver' && group.rows[0].driver?.phone ? (
              <>
                <Phone className="w-3 h-3 ml-1" />
                <span className="truncate">{group.rows[0].driver.phone}</span>
              </>
            ) : null}
          </div>
        </td>
      </tr>

      {open ? group.rows.map(r => (
        <Row
          key={r.bookingId} row={r}
          onDriver={onDriver} onEdit={onEdit} onDocs={onDocs} onSendDocs={onSendDocs} onChat={onChat}
          delivery={deliveries[r.bookingRef] ?? null}
          canEdit={canEdit}
        />
      )) : null}
    </>
  )
}
