'use client'

/**
 * All Bookings — what the filters matched.
 *
 * The one number the page had ("43 matches") said how many, but not out of
 * what, by which filters, or what kind. This bar answers all three: the
 * filtered count against the user's whole visible book, every active filter as
 * a removable pill, and the matches split by status, country and channel.
 */
import { Filter, X, Loader2, FlaskConical, Hotel, Plane, FerrisWheel, Ban, Layers } from 'lucide-react'
import { CountryFlag } from '@/components/ui/country-flag'
import { STATUS_LABELS } from '@/lib/state-machine'
import type { BookingStatus } from '@prisma/client'

export interface FilterBreakdown {
  scopeTotal: number
  byStatus: { key: string; count: number }[]
  byCountry: { key: string; count: number }[]
  b2b: number
  /** Customer store orders — the figure the B2C reports count from. */
  b2c: number
  /** Flights agents bought on the store's flight portal. Older API responses omit it. */
  b2cPortal?: number
  hotelOnly: number
  /** Older API responses omit it. */
  flightOnly?: number
  activityOnly?: number
}

export interface ActiveFilter {
  key: string
  label: string
  /** Absent for filters set elsewhere (the sidebar country) — shown, not removable here. */
  onClear?: () => void
}

const COUNTRY_LABEL: Record<string, string> = {
  VIETNAM: 'Vietnam', SRILANKA: 'Sri Lanka', SINGAPORE: 'Singapore', MALAYSIA: 'Malaysia',
  SINGAPORE_MALAYSIA: 'SG / MY', UNASSIGNED: 'No country',
}

/** Where a status sits in the journey, for its dot colour. */
function statusTone(s: string): string {
  if (s === 'CANCELLED') return 'bg-slate-400'
  if (s === 'PENDING_CANCELLATION') return 'bg-orange-500'
  if (s === 'DRAFT') return 'bg-slate-300'
  if (s === 'COMPLETED') return 'bg-emerald-600'
  if (['IN_PROGRESS', 'CLIENT_LIVE', 'MSG_SENT_CUSTOMER'].includes(s)) return 'bg-sky-500'
  if (['QC1_PASS', 'QC2_PASS', 'TE_REVIEWED', 'OPERATIONS_READY'].includes(s)) return 'bg-violet-500'
  return 'bg-amber-500'
}

function Stat({ dot, icon, label, count, title }: {
  dot?: string; icon?: React.ReactNode; label: React.ReactNode; count: number; title?: string
}) {
  return (
    <span title={title} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600">
      {dot && <span className={`h-2 w-2 rounded-full ${dot}`} />}
      {icon}
      {label}
      <span className="font-bold tabular-nums text-slate-900">{count.toLocaleString()}</span>
    </span>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{title}</span>
      {children}
    </div>
  )
}

export default function FilterResultBar({
  total, loading, breakdown, filters, onClearAll, pageFrom, pageTo, testHidden, testsOnly, portalHidden = 0, scopeLabel,
}: {
  total: number
  loading: boolean
  /** undefined = not asked for yet; null = could not be counted in time. */
  breakdown: FilterBreakdown | null | undefined
  filters: ActiveFilter[]
  onClearAll: () => void
  pageFrom: number
  pageTo: number
  testHidden: number
  testsOnly: boolean
  /** Flight-portal orders these filters would also match, hidden by default. */
  portalHidden?: number
  /** "Vietnam", "all countries" — what the "out of" figure covers. */
  scopeLabel: string
}) {
  const scope = breakdown?.scopeTotal ?? null
  const share = scope ? Math.min(100, (total / scope) * 100) : null
  const filtered = filters.length > 0
  const cancelled = breakdown?.byStatus.find(s => s.key === 'CANCELLED')?.count ?? 0
  const pendingCancel = breakdown?.byStatus.find(s => s.key === 'PENDING_CANCELLATION')?.count ?? 0
  const deadCount = cancelled + pendingCancel
  const statuses = (breakdown?.byStatus ?? []).filter(s => s.count > 0).sort((a, b) => b.count - a.count)
  const countries = (breakdown?.byCountry ?? []).filter(c => c.count > 0).sort((a, b) => b.count - a.count)

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-gradient-to-r from-white via-white to-brand-50/40 shadow-sm">
      <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center">
        {/* The answer */}
        <div className="flex items-center gap-4 lg:w-[340px] lg:flex-shrink-0">
          <div className="flex h-14 min-w-[3.5rem] items-center justify-center rounded-xl bg-slate-900 px-3 text-2xl font-extrabold tabular-nums text-white shadow-md">
            {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : total.toLocaleString()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-slate-800">
              booking{total === 1 ? '' : 's'} {filtered ? 'match your filters' : 'in the list'}
            </div>
            <div className="text-[11px] text-slate-500">
              {scope != null
                ? <>out of <strong className="text-slate-700">{scope.toLocaleString()}</strong> in {scopeLabel}
                    {share != null && filtered && <> · <strong className="text-brand-700">{share < 1 && total > 0 ? '<1' : Math.round(share)}%</strong></>}</>
                : breakdown === null ? 'Breakdown unavailable just now' : 'Counting…'}
            </div>
            {/* The Ops Board and MC Report count live files only — say how this
                number splits, so "33 here, 31 there" is never a mystery. */}
            {!loading && deadCount > 0 && deadCount < total && (
              <div className="text-[11px] text-slate-500"
                title="Ops Board arrivals and MC Report tours count active files only (cancelled and pending-cancellation left out)">
                <strong className="text-emerald-700">{(total - deadCount).toLocaleString()} active</strong>
                {' · '}{deadCount.toLocaleString()} cancelled{pendingCancel > 0 ? ` / pending cancellation` : ''}
              </div>
            )}
            {share != null && (
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-brand-600 transition-all duration-500"
                  style={{ width: `${Math.max(share, total > 0 ? 1.5 : 0)}%` }} />
              </div>
            )}
            {total > 0 && (
              <div className="mt-1 text-[10px] text-slate-400">
                Rows {pageFrom.toLocaleString()}–{pageTo.toLocaleString()} on this page
              </div>
            )}
          </div>
        </div>

        {/* The filters behind it */}
        <div className="min-w-0 flex-1 border-slate-100 lg:border-l lg:pl-4">
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            <Filter className="h-3 w-3" /> {filtered ? `${filters.length} filter${filters.length === 1 ? '' : 's'} applied` : 'No filters'}
            {filters.some(f => f.onClear) && (
              <button type="button" onClick={onClearAll}
                className="ml-1 normal-case tracking-normal text-[11px] font-semibold text-brand-600 hover:text-brand-800 hover:underline">
                Clear all
              </button>
            )}
          </div>
          {filtered ? (
            <div className="flex flex-wrap gap-1.5">
              {filters.map(f => (
                <span key={f.key}
                  className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-brand-50 py-0.5 pl-2.5 pr-1 text-[11px] font-semibold text-brand-800">
                  {f.label}
                  {f.onClear ? (
                    <button type="button" onClick={f.onClear} aria-label={`Remove ${f.label}`}
                      className="rounded-full p-0.5 hover:bg-brand-100">
                      <X className="h-3 w-3" />
                    </button>
                  ) : <span className="pr-1.5 text-[9px] font-normal text-brand-500" title="Set from the sidebar">sidebar</span>}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-400">Showing the whole book{testHidden || portalHidden ? ` (${[testHidden ? 'test files' : '', portalHidden ? 'B2B Agent Portal' : ''].filter(Boolean).join(' and ')} hidden)` : ''}.</p>
          )}
        </div>
      </div>

      {/* What kind of bookings they are */}
      {breakdown && total > 0 && !loading && (
        <div className="space-y-2 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5">
          <Group title="Status">
            {statuses.map(s => (
              <Stat key={s.key} dot={statusTone(s.key)} count={s.count}
                label={STATUS_LABELS[s.key as BookingStatus] ?? s.key.replace(/_/g, ' ')} />
            ))}
          </Group>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Group title="Country">
              {countries.map(c => (
                <Stat key={c.key} count={c.count}
                  icon={c.key !== 'UNASSIGNED' && c.key !== 'SINGAPORE_MALAYSIA' ? <CountryFlag country={c.key} className="h-2.5 w-3.5" /> : undefined}
                  label={COUNTRY_LABEL[c.key] ?? c.key} />
              ))}
            </Group>
            <Group title="Channel">
              <Stat dot="bg-sky-500" label="B2B" count={breakdown.b2b} title="Agent bookings — email, OneDrive, AppleSystem" />
              <Stat dot="bg-emerald-500" label="B2C" count={breakdown.b2c} title="Aahaas storefront orders placed by customers" />
              <Stat icon={<Plane className="h-3 w-3 text-indigo-500" />} label={portalHidden > 0 ? 'B2C Flight Portal (hidden)' : 'B2C Flight Portal'} count={portalHidden > 0 ? portalHidden : breakdown.b2cPortal ?? 0}
                title="Flights agents bought on the Aahaas flight portal — not counted in the B2C reports" />
            </Group>
            <Group title="Also">
              <Stat icon={<Layers className="h-3 w-3 text-slate-400" />} label="Active" count={total - deadCount} title="Matches that are not cancelled or pending cancellation — same rule as the Ops Board and daily report" />
              {cancelled > 0 && <Stat icon={<Ban className="h-3 w-3 text-rose-400" />} label="Cancelled" count={cancelled} />}
              {breakdown.hotelOnly > 0 && <Stat icon={<Hotel className="h-3 w-3 text-amber-500" />} label="Hotel only" count={breakdown.hotelOnly} />}
              {(breakdown.flightOnly ?? 0) > 0 && <Stat icon={<Plane className="h-3 w-3 text-sky-500" />} label="Flight only" count={breakdown.flightOnly ?? 0} />}
              {(breakdown.activityOnly ?? 0) > 0 && <Stat icon={<FerrisWheel className="h-3 w-3 text-violet-500" />} label="Activity only" count={breakdown.activityOnly ?? 0} />}
              {!testsOnly && testHidden > 0 && (
                <Stat icon={<FlaskConical className="h-3 w-3 text-indigo-400" />} label="Test files hidden" count={testHidden}
                  title="Test bookings these filters would also match — kept out of the list and the count" />
              )}
            </Group>
          </div>
        </div>
      )}
    </div>
  )
}
