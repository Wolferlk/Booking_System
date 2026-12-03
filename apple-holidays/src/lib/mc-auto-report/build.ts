/**
 * MC Report automations — build one report: rows, keyword buckets, the Excel
 * workbook, the email body and the WhatsApp summary. Read-only against the DB.
 *
 * Rows come from `loadMcRows` (the same loader as the page), then the page's
 * own deep search and advanced filters run over them, so an automation saved
 * from a view sends the movements that view showed.
 */
import { loadMcRows, mcCountryWhere, type McRowsResult } from '@/lib/mc-report-rows'
import { rowMatchesDeep, deepSearchFields, type DeepSearchRow } from '@/lib/mc-report-deep-search'
import {
  applyAdvancedFilters, driverState, movementFlow, tripStages, filtersToParams,
  type McFilterRow, type UnchartedTour,
} from '@/lib/mc-report-filters'
import { isSriLanka, isSgMy, mcCurrencyFor, mealPrefsText, bookingRequestsText } from '@/lib/mc-report-fields'
import { SERVICE_TYPE_SHORT_LABELS, isPrivateTransferType, isSicType } from '@/lib/service-types'
import { buildMcWorkbook, movementCols, pick, type McSheetRow } from '@/lib/mc-report-workbook'
import { Canvas, SheetPlan, newWorkbook, workbookBuffer, P, type Col } from '@/lib/excel-kit'
import { dateInTz, dayOfWeek, formatReportDate, shiftDate } from '@/lib/reports/report-window'
import {
  MC_ACCENTS, WINDOW_MODES, describeSchedule, squash, trackerMatches,
  type McAutoReport, type McTracker, type McWindowMode,
} from './types'

export const APP_URL = (process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? 'https://ops.aahaas.com').replace(/\/$/, '')

// ─── Window ───────────────────────────────────────────────────────────────────

export interface McWindow { from: string; to: string; label: string; modeLabel: string }

export function computeWindow(mode: McWindowMode, today: string): McWindow {
  const dow = dayOfWeek(today)
  const monday = shiftDate(today, dow === 0 ? -6 : 1 - dow)
  const [from, to] = mode === 'tomorrow' ? [shiftDate(today, 1), shiftDate(today, 1)]
    : mode === 'yesterday' ? [shiftDate(today, -1), shiftDate(today, -1)]
      : mode === 'next3' ? [today, shiftDate(today, 2)]
        : mode === 'next7' ? [today, shiftDate(today, 6)]
          : mode === 'thisWeek' ? [monday, shiftDate(monday, 6)]
            : mode === 'nextWeek' ? [shiftDate(monday, 7), shiftDate(monday, 13)]
              : mode === 'last7' ? [shiftDate(today, -6), today]
                : [today, today]
  const label = from === to ? formatReportDate(from, { weekday: true })
    : `${formatReportDate(from, { weekday: true })} → ${formatReportDate(to, { weekday: true })}`
  return { from, to, label, modeLabel: WINDOW_MODES.find(w => w.key === mode)?.label ?? mode }
}

// ─── Rows ─────────────────────────────────────────────────────────────────────

/** The API row, as far as this module reads it. */
type ApiRow = McFilterRow & DeepSearchRow & {
  serviceType: string
  operationCountry: string | null
  mealPlan: string | null
  driverPhone?: string | null
  vehicleType: string | null
  vehiclePlate: string | null
  guideName: string | null
  guidePhone: string | null
  tourVendorPhone: string | null
  leadGuest: string | null
  nights: number | null
  checkOut: string | null
  cancelRequestedAt: string | null
  cancelRequestedBy: string | null
  cancelReason: string | null
  cancelFeeTotal: number | null
  currency: string | null
  ticketsControl?: string | null
  done?: { at: string; by: string | null } | null
  mcDetails?: Record<string, unknown> | null
}

export interface AutoRow extends McSheetRow {
  id: string
  /** Tracker id → the keyword that matched. */
  hits: Record<string, string>
}

const isCancelled = (s: string | null | undefined) => s === 'CANCELLED' || s === 'PENDING_CANCELLATION'

function waitingDays(at: string | null): number | null {
  if (!at) return null
  const t = Date.parse(at)
  return isNaN(t) ? null : Math.max(0, Math.floor((Date.now() - t) / 86_400_000))
}

function mcNum(r: ApiRow, f: string): number | null {
  const v = r.mcDetails?.[f]
  return typeof v === 'number' ? v : null
}

/** Same flattening the page's Excel export does (page.tsx → downloadExcel). */
function toSheetRow(r: ApiRow): McSheetRow {
  const sl = isSriLanka(r.operationCountry), sgmy = isSgMy(r.operationCountry)
  const flow = movementFlow(r)
  const ds = driverState(r)
  const stages = tripStages(r)
  const pending = r.bookingStatus === 'PENDING_CANCELLATION'
  const flight = (dir: 'ARR' | 'DEP') => (r.flights ?? []).filter(f => f.direction === dir)
    .map(f => `${f.flightNo} ${f.date} ${f.fromApt} ${f.depTime} → ${f.toApt} ${f.arrTime}`).join('; ')
  const b = mcNum(r, 'budgetKm'), a = mcNum(r, 'actualKm')
  return {
    date: r.date, ref: r.vnCode, isNumber: r.isNumber ?? '', agentBookingId: r.agentBookingId ?? '',
    country: r.operationCountry?.replace(/_/g, ' ') ?? '',
    location: r.location, adults: r.paxAdults, children: r.paxChildren,
    from: r.fromPoint ?? '', to: r.toPoint ?? '', details: r.details ?? '',
    mealPlan: r.mealPlan ?? '', meetingTime: r.meetingTime ?? '', time: flow.time ?? '',
    service: (SERVICE_TYPE_SHORT_LABELS as Record<string, string>)[r.serviceType] ?? r.serviceType,
    serviceGroup: isPrivateTransferType(r.serviceType as never) ? 'Private' : isSicType(r.serviceType as never) ? 'SIC'
      : r.serviceType === 'OWN_ARRANGEMENT' ? 'Own arrangement' : r.serviceType === 'ACCOMMODATION' ? 'Accommodation' : 'Other',
    leisure: r.isLeisure, hotelOnly: r.isHotelOnly && !r.noDriverNeeded, hotelOnlyBooking: r.isHotelOnlyBooking,
    nights: r.nights, checkOut: r.checkOut ?? '',
    vendor: r.vendor ?? '', driver: r.driverName ?? '',
    vehicle: r.vehicleType ?? r.vehicleTypeHint?.value ?? '', plate: r.vehiclePlate ?? '',
    guide: r.guideName ?? '', guidePhone: r.guidePhone ?? '',
    tourVendor: r.tourVendorName ?? '', tourVendorPhone: r.tourVendorPhone ?? '',
    leadGuest: r.leadGuest ?? '', agent: r.agent ?? '',
    status: r.bookingStatus?.replace(/_/g, ' ') ?? '',
    cancelled: isCancelled(r.bookingStatus), cancelPending: pending,
    cancelRequestedAt: r.cancelRequestedAt, cancelRequestedBy: r.cancelRequestedBy ?? '',
    waitingDays: pending ? waitingDays(r.cancelRequestedAt) : null,
    cancelReason: r.cancelReason ?? '', cancelFee: r.cancelFeeTotal, currency: r.currency ?? '',
    allocation: ds === 'needs' ? 'Needs allocation' : ds === 'assigned' ? 'Allocated' : 'N/A',
    flow: flow.arrival && flow.departure ? 'Arrival + departure' : flow.arrival ? 'Arrival' : flow.departure ? 'Departure' : '',
    airport: flow.airport ?? '', flight: flow.flight?.flightNo ?? '',
    tripStage: stages.map(x => (x === 'first' ? 'First day' : x === 'last' ? 'Last day' : 'Mid-tour')).join(' + '),
    done: !!r.done, doneBy: r.done?.by ?? '', ticketsControl: r.ticketsControl ?? '',
    arrFlights: sl ? flight('ARR') : '', depFlights: sl ? flight('DEP') : '',
    budgetKm: sl ? b : null, actualKm: sl ? a : null,
    kmVariance: sl && a != null && b != null ? Math.round((a - b) * 10) / 10 : null,
    packageCost: sl ? mcNum(r, 'packageCost') : null,
    budgetTransfer: sgmy ? mcNum(r, 'budgetTransfer') : null,
    transferCurrency: sgmy && mcNum(r, 'budgetTransfer') != null ? (String(r.mcDetails?.currency ?? '') || mcCurrencyFor(r.operationCountry, r.vnCode)) : '',
    specialRequest: r.mcDetails?.specialRequest != null ? String(r.mcDetails.specialRequest) : '',
    bookingRequests: bookingRequestsText(r.bookingRequests ?? undefined),
    mealPrefs: mealPrefsText(r.mealPrefs ?? undefined),
  }
}

/** The text a tracker looks in. */
function trackerText(r: ApiRow, scope: McAutoReport['trackerScope']): string {
  if (scope === 'everything') return deepSearchFields(r).filter(Boolean).join('\n')
  return [r.location, r.fromPoint, r.toPoint, r.details, r.ticketsControl,
    r.mcDetails?.specialRequest != null ? String(r.mcDetails.specialRequest) : null].filter(Boolean).join('\n')
}

export function deepTerms(deep: string): string[] {
  return deep.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
}

// ─── Stats ────────────────────────────────────────────────────────────────────

export interface TrackerStat {
  tracker: McTracker | null
  rows: AutoRow[]
  movements: number
  tours: number
  adults: number
  children: number
  guests: number
  needsDriver: number
  firstTime: string | null
  share: number
}

export interface McAutoBuilt {
  window: McWindow
  generatedAt: string
  rows: AutoRow[]
  live: AutoRow[]
  stats: {
    movements: number; tours: number; guests: number; adults: number; children: number
    arrivals: number; departures: number; needsDriver: number; cancelled: number
    noAgendaStarts: number; loaded: number
  }
  trackers: TrackerStat[]
  other: TrackerStat | null
  uncharted: UnchartedTour[]
  timeline: { hour: string; count: number }[]
  locations: { name: string; count: number; guests: number }[]
  filterChips: string[]
  subject: string
  html: string
  whatsapp: string
  excel: { filename: string; buffer: Buffer } | null
}

/** Guests are counted once per tour per day, however many of its rows matched. */
function bucket(tracker: McTracker | null, rows: AutoRow[], total: number): TrackerStat {
  const seen = new Map<string, AutoRow>()
  for (const r of rows) if (!seen.has(`${r.ref}|${r.date}`)) seen.set(`${r.ref}|${r.date}`, r)
  const uniq = Array.from(seen.values())
  const adults = uniq.reduce((s, r) => s + r.adults, 0)
  const children = uniq.reduce((s, r) => s + r.children, 0)
  const times = rows.map(r => r.time).filter(Boolean).sort()
  return {
    tracker, rows,
    movements: rows.length,
    tours: new Set(rows.map(r => r.ref)).size,
    adults, children, guests: adults + children,
    needsDriver: rows.filter(r => r.allocation === 'Needs allocation').length,
    firstTime: times[0] ?? null,
    share: total ? rows.length / total : 0,
  }
}

const SERVICE_LABEL = SERVICE_TYPE_SHORT_LABELS as Record<string, string>

function chipsFor(a: McAutoReport): string[] {
  const f = a.filters
  const out: string[] = []
  for (const t of deepTerms(f.deepSearch)) out.push(`🔎 ${t}`)
  if (f.search) out.push(`# ${f.search}`)
  if (f.adv.flow !== 'all') out.push({ arrivals: '🛬 Arrivals (tour start)', departures: '🛫 Departures (tour end)', airport: '✈️ Any airport', touring: '🚐 In-tour' }[f.adv.flow] ?? f.adv.flow)
  if (f.serviceType) out.push(`🚗 ${SERVICE_LABEL[f.serviceType] ?? f.serviceType}`)
  if (f.country) out.push(`🌏 ${f.country.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase())}`)
  if (f.adv.driver.length) out.push(`👤 ${f.adv.driver.map(d => (d === 'needs' ? 'needs driver' : d === 'assigned' ? 'allocated' : 'no driver needed')).join(' / ')}`)
  if (f.adv.locations.length) out.push(`📍 ${f.adv.locations.slice(0, 3).join(', ')}${f.adv.locations.length > 3 ? '…' : ''}`)
  if (f.adv.agents.length) out.push(`🏢 ${f.adv.agents.length} agent${f.adv.agents.length > 1 ? 's' : ''}`)
  if (f.adv.sources?.length) out.push(f.adv.sources.join(' + ').toUpperCase())
  if (f.adv.cancelled === 'show') out.push('incl. cancelled')
  if (f.adv.cancelled === 'only') out.push('cancelled only')
  return out
}

/** Collect and render everything one send needs. */
export async function buildAutomation(a: McAutoReport, opts: {
  now?: Date; test?: boolean; withExcel?: boolean
  /** Pre-loaded chart rows (dry runs / tests) — skips the DB read. */
  source?: McRowsResult
} = {}): Promise<McAutoBuilt> {
  const now = opts.now ?? new Date()
  const today = dateInTz(now, a.schedule.timezone)
  const window = computeWindow(a.window, today)

  const { data, uncharted } = opts.source ?? await loadMcRows({
    dateFrom: window.from, dateTo: window.to,
    search: a.filters.search || null,
    serviceType: a.filters.serviceType || null,
    countryWhere: a.filters.country ? mcCountryWhere(a.filters.country) : undefined,
    tests: 'exclude',
  })
  const api = data as unknown as ApiRow[]

  const terms = deepTerms(a.filters.deepSearch)
  const pre = terms.length ? api.filter(r => terms.some(t => rowMatchesDeep(r, t))) : api
  const shown = applyAdvancedFilters(pre, a.filters.adv)

  const hitsOf = (r: ApiRow) => {
    const text = trackerText(r, a.trackerScope)
    const hits: Record<string, string> = {}
    for (const t of a.trackers) {
      const k = trackerMatches(text, t)
      if (k) hits[t.id] = k
    }
    return hits
  }
  const rows: AutoRow[] = shown.map(r => ({ ...toSheetRow(r), id: r.id, hits: hitsOf(r) }))
    .sort((x, y) => x.date.localeCompare(y.date) || (x.time || '99').localeCompare(y.time || '99') || x.ref.localeCompare(y.ref))
  const live = rows.filter(r => !r.cancelled)

  const trackers = a.trackers.map(t => bucket(t, live.filter(r => r.hits[t.id]), live.length))
  const other = a.showOther && a.trackers.length ? bucket(null, live.filter(r => !Object.keys(r.hits).length), live.length) : null

  const flowOn = a.filters.adv.flow === 'all' || a.filters.adv.flow === 'arrivals' || a.filters.adv.flow === 'airport'
  const unchartedInView = !flowOn ? [] : uncharted.filter(t => t.starts && !t.testFile && !isCancelled(t.bookingStatus)
    && (!terms.length || terms.some(q => [t.vnCode, t.isNumber, t.leadGuest, t.agent].some(v => (v ?? '').toLowerCase().includes(q)))))

  const all = bucket(null, live, live.length)
  const firstDay = live.filter(r => r.date === window.from)
  const hours = new Map<string, number>()
  for (const r of firstDay) {
    const h = r.time ? `${r.time.slice(0, 2)}:00` : 'No time'
    hours.set(h, (hours.get(h) ?? 0) + 1)
  }
  const timeline = Array.from(hours, ([hour, count]) => ({ hour, count }))
    .sort((x, y) => (x.hour === 'No time' ? 1 : y.hour === 'No time' ? -1 : x.hour.localeCompare(y.hour)))
  const locMap = new Map<string, AutoRow[]>()
  for (const r of live) locMap.set(r.location || '—', [...(locMap.get(r.location || '—') ?? []), r])
  const locations = Array.from(locMap, ([name, rs]) => ({ name, count: rs.length, guests: bucket(null, rs, 0).guests }))
    .sort((x, y) => y.count - x.count).slice(0, 12)

  const stats = {
    movements: live.length, tours: all.tours, guests: all.guests, adults: all.adults, children: all.children,
    arrivals: live.filter(r => r.flow.startsWith('Arrival')).length,
    departures: live.filter(r => r.flow.endsWith('eparture')).length,
    needsDriver: all.needsDriver,
    cancelled: rows.length - live.length,
    noAgendaStarts: unchartedInView.length,
    loaded: api.length,
  }

  const partial = {
    window, generatedAt: now.toISOString(), rows, live, stats, trackers, other,
    uncharted: unchartedInView, timeline, locations, filterChips: chipsFor(a),
  }
  const subject = renderSubject(a, partial, opts.test)
  const html = renderEmail(a, partial, { test: opts.test })
  const whatsapp = renderWhatsApp(a, partial)
  const excel = opts.withExcel === false ? null : await buildExcel(a, partial)
  return { ...partial, subject, html, whatsapp, excel }
}

type Partial_ = Omit<McAutoBuilt, 'subject' | 'html' | 'whatsapp' | 'excel'>

// ─── Subject ──────────────────────────────────────────────────────────────────

function topLine(d: Partial_): string {
  const parts = d.trackers.filter(t => t.movements).map(t => `${t.tracker!.label} ${t.movements}`)
  return parts.length ? parts.join(' · ') : 'no tracked attractions'
}

function renderSubject(a: McAutoReport, d: Partial_, test?: boolean): string {
  const map: Record<string, string> = {
    name: a.name, emoji: a.emoji, date: d.window.label, window: d.window.modeLabel,
    total: String(d.stats.movements), tours: String(d.stats.tours), guests: String(d.stats.guests), top: topLine(d),
  }
  const s = a.email.subject.replace(/\{(\w+)\}/g, (m, k) => map[k] ?? m).replace(/\s+/g, ' ').trim()
  return `${test ? '[TEST] ' : ''}${s}`.slice(0, 250)
}

// ─── Email ────────────────────────────────────────────────────────────────────

const esc = (s: unknown) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Escape, then mark each tracker keyword found in the text. */
function marked(text: string, d: Partial_, row: AutoRow): string {
  let out = esc(text)
  for (const t of d.trackers) {
    const k = row.hits[t.tracker!.id]
    if (!k) continue
    // Same tolerance as the matcher: "VinWonders" also lights up "Vin Wonders".
    const pattern = squash(k).split('').join('[\\s\\-]*')
    if (!pattern) continue
    try {
      out = out.replace(new RegExp(`(${pattern})`, 'gi'),
        `<span style="background:${t.tracker!.color}1f;color:${t.tracker!.color};font-weight:700;border-radius:4px;padding:0 3px">$1</span>`)
    } catch { /* odd keyword — leave the text plain */ }
  }
  return out
}

function snippet(r: AutoRow): string {
  const route = [r.from, r.to].filter(Boolean).join(' → ')
  const s = [route, r.details].filter(Boolean).join(' · ')
  return s.length > 180 ? `${s.slice(0, 177)}…` : s
}

function tile(label: string, value: string | number, color: string, sub: string): string {
  return `<td width="33%" style="padding:5px" valign="top"><div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:14px 12px;text-align:center">
<div style="font-size:28px;font-weight:800;color:${color};line-height:1;letter-spacing:-.02em">${value}</div>
<div style="font-size:10px;color:#64748b;margin-top:7px;text-transform:uppercase;letter-spacing:.09em;font-weight:700">${label}</div>
<div style="font-size:11px;color:#94a3b8;margin-top:3px">${sub}</div></div></td>`
}

function movementTable(rows: AutoRow[], d: Partial_, a: McAutoReport, color: string, multiDay: boolean): string {
  const max = a.content.maxRows
  const head = (t: string, w = '') => `<td style="padding:8px 10px;font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.06em;border-bottom:2px solid ${color}33${w ? `;width:${w}` : ''}">${t}</td>`
  const body = rows.slice(0, max).map((r, i) => {
    const driver = r.allocation === 'Needs allocation'
      ? '<span style="display:inline-block;background:#fee2e2;color:#b91c1c;border-radius:999px;padding:2px 8px;font-size:10px;font-weight:700">NEEDS DRIVER</span>'
      : r.allocation === 'N/A' ? '<span style="color:#94a3b8;font-size:11px">not needed</span>'
        : `<span style="font-size:12px;color:#0f172a">${esc(r.driver || r.vendor || r.tourVendor)}</span>${r.vehicle || r.plate ? `<div style="font-size:10px;color:#94a3b8">${esc([r.vehicle, r.plate].filter(Boolean).join(' · '))}</div>` : ''}`
    return `<tr style="background:${i % 2 ? '#f8fafc' : '#ffffff'}">
<td style="padding:9px 10px;font-size:13px;font-weight:800;color:${color};white-space:nowrap;vertical-align:top">${esc(r.time || '—')}${multiDay ? `<div style="font-size:10px;color:#94a3b8;font-weight:600">${esc(formatReportDate(r.date).slice(0, 6))}</div>` : ''}</td>
<td style="padding:9px 10px;vertical-align:top"><div style="font-size:12px;font-weight:700;color:#0f172a;white-space:nowrap">${esc(r.ref)}</div><div style="font-size:11px;color:#64748b">${esc(r.leadGuest || '—')}</div></td>
<td style="padding:9px 10px;font-size:12px;color:#0f172a;white-space:nowrap;vertical-align:top;text-align:center"><b>${r.adults}</b>A${r.children ? ` · <b>${r.children}</b>C` : ''}</td>
<td style="padding:9px 10px;font-size:12px;color:#334155;vertical-align:top;line-height:1.45">${marked(snippet(r), d, r)}${r.flow ? `<div style="margin-top:3px"><span style="display:inline-block;background:#e0f2fe;color:#0369a1;border-radius:999px;padding:1px 7px;font-size:10px;font-weight:700">${r.flow.startsWith('Arrival') ? '🛬' : '🛫'} ${esc(r.flow)}${r.flight ? ` · ${esc(r.flight)}` : ''}</span></div>` : ''}</td>
<td style="padding:9px 10px;vertical-align:top">${driver}</td></tr>`
  }).join('')
  const more = rows.length > max ? `<tr><td colspan="5" style="padding:10px;font-size:12px;color:#64748b;text-align:center;background:#f8fafc">+ ${rows.length - max} more — every row is in the attached Excel</td></tr>` : ''
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
<tr>${head('Time', '58px')}${head('Tour · guest')}${head('Pax', '64px')}${head('Movement')}${head('Driver', '120px')}</tr>${body}${more}</table>`
}

function card(inner: string, opts: { pad?: string; border?: string; bg?: string } = {}): string {
  return `<tr><td style="padding:8px 5px 0"><div style="background:${opts.bg ?? '#ffffff'};border:1px solid ${opts.border ?? '#e2e8f0'};border-radius:18px;overflow:hidden${opts.pad ? `;padding:${opts.pad}` : ''}">${inner}</div></td></tr>`
}

function sectionTitle(text: string, sub?: string, color = '#0f172a'): string {
  return `<div style="padding:14px 16px 10px"><div style="font-size:13px;font-weight:800;color:${color};letter-spacing:.01em">${text}</div>${sub ? `<div style="font-size:11px;color:#94a3b8;margin-top:2px">${sub}</div>` : ''}</div>`
}

export function renderEmail(a: McAutoReport, d: Partial_, opts: { test?: boolean } = {}): string {
  const ac = MC_ACCENTS[a.content.accent] ?? MC_ACCENTS.ocean
  const s = d.stats
  const sec = a.content.sections
  const multiDay = d.window.from !== d.window.to
  const tracked = d.trackers.filter(t => t.movements)
  const headline = !s.movements
    ? 'No movements match this report in the window. 🌴'
    : `<b>${s.movements}</b> movement${s.movements === 1 ? '' : 's'} across <b>${s.tours}</b> tour${s.tours === 1 ? '' : 's'} · <b>${s.guests}</b> guests${tracked.length ? ` — ${tracked.map(t => `${t.tracker!.emoji} <b>${t.movements}</b> ${esc(t.tracker!.label)}`).join(', ')}` : ''}.`

  const chips = d.filterChips.map(c => `<span style="display:inline-block;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.25);color:#fff;border-radius:999px;padding:4px 10px;font-size:11px;margin:0 4px 4px 0">${esc(c)}</span>`).join('')

  const hero = `<tr><td style="padding:0 5px"><div style="background:${ac.via};background-image:linear-gradient(135deg,${ac.from} 0%,${ac.via} 55%,${ac.to} 100%);border-radius:22px;padding:26px 26px 22px;color:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td valign="top"><div style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;opacity:.8;font-weight:700">MC Report · Automation</div>
<div style="font-size:26px;font-weight:800;margin-top:6px;letter-spacing:-.01em">${esc(a.emoji)} ${esc(a.name)}</div>
<div style="font-size:14px;margin-top:4px;opacity:.92">📅 ${esc(d.window.label)} <span style="opacity:.7">· ${esc(d.window.modeLabel)}</span></div></td>
<td valign="top" align="right" style="white-space:nowrap"><div style="background:rgba(255,255,255,.16);border-radius:16px;padding:10px 14px;text-align:center;display:inline-block">
<div style="font-size:30px;font-weight:800;line-height:1">${s.movements}</div><div style="font-size:10px;letter-spacing:.1em;text-transform:uppercase;opacity:.85;margin-top:4px">movements</div></div></td>
</tr></table>
<div style="font-size:14px;margin-top:14px;line-height:1.5">${headline}</div>
${chips ? `<div style="margin-top:12px">${chips}</div>` : ''}
${a.email.intro ? `<div style="margin-top:12px;background:rgba(255,255,255,.12);border-left:3px solid rgba(255,255,255,.6);border-radius:10px;padding:10px 12px;font-size:13px;line-height:1.5">${esc(a.email.intro).replace(/\n/g, '<br>')}</div>` : ''}
</div></td></tr>`

  const kpis = !sec.kpis ? '' : `<tr><td style="padding:8px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
${tile('Movements', s.movements, ac.ink, `${s.cancelled ? `${s.cancelled} cancelled hidden` : 'live only'}`)}
${tile('Tours', s.tours, '#7c3aed', multiDay ? 'files in the window' : 'files on the day')}
${tile('Guests', s.guests, '#0d9488', `${s.adults} adults · ${s.children} children`)}
</tr><tr>
${tile('Arrivals', s.arrivals, '#16a34a', s.noAgendaStarts ? `+ ${s.noAgendaStarts} with no agenda yet` : 'tour starts')}
${tile('Departures', s.departures, '#2563eb', 'tour ends')}
${tile('Needs driver', s.needsDriver, s.needsDriver ? '#dc2626' : '#16a34a', s.needsDriver ? 'still unallocated' : 'all covered ✓')}
</tr></table></td></tr>`

  // Tracker cards + a single stacked bar of the whole mix.
  const buckets = [...d.trackers, ...(d.other ? [d.other] : [])]
  const trackerCards = !sec.trackers || !d.trackers.length ? '' : (() => {
    const stack = s.movements ? buckets.filter(b => b.movements).map(b => {
      const color = b.tracker?.color ?? '#cbd5e1'
      return `<td style="background:${color};height:12px;width:${Math.max(2, Math.round(b.share * 100))}%"></td>`
    }).join('') : '<td style="background:#e2e8f0;height:12px"></td>'
    const cells = buckets.map(b => {
      const color = b.tracker?.color ?? '#64748b'
      const name = b.tracker ? `${b.tracker.emoji} ${esc(b.tracker.label)}` : '➖ Other movements'
      return `<td width="${Math.floor(100 / Math.min(buckets.length, 2))}%" valign="top" style="padding:5px"><div style="border:1px solid ${color}40;background:${color}0d;border-radius:16px;padding:14px 14px 12px">
<div style="font-size:12px;font-weight:800;color:${color}">${name}</div>
<div style="margin-top:8px"><span style="font-size:34px;font-weight:800;color:#0f172a;line-height:1;letter-spacing:-.02em">${b.movements}</span> <span style="font-size:12px;color:#64748b">movement${b.movements === 1 ? '' : 's'} · ${Math.round(b.share * 100)}%</span></div>
<div style="margin-top:10px;background:#ffffff;border-radius:999px;height:7px"><div style="width:${Math.round(b.share * 100)}%;background:${color};height:7px;border-radius:999px"></div></div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px"><tr>
<td style="font-size:11px;color:#475569"><b style="color:#0f172a;font-size:14px">${b.tours}</b><br>tours</td>
<td style="font-size:11px;color:#475569"><b style="color:#0f172a;font-size:14px">${b.adults}</b><br>adults</td>
<td style="font-size:11px;color:#475569"><b style="color:#0f172a;font-size:14px">${b.children}</b><br>children</td>
<td style="font-size:11px;color:#475569"><b style="color:#0f172a;font-size:14px">${b.guests}</b><br>guests</td></tr></table>
${b.firstTime || b.needsDriver ? `<div style="margin-top:8px;font-size:11px;color:#64748b">${b.firstTime ? `⏰ first at <b>${esc(b.firstTime)}</b>` : ''}${b.firstTime && b.needsDriver ? ' · ' : ''}${b.needsDriver ? `<span style="color:#dc2626;font-weight:700">⚠ ${b.needsDriver} need a driver</span>` : ''}</div>` : ''}
${b.tracker ? `<div style="margin-top:6px;font-size:10px;color:#94a3b8">matches: ${b.tracker.keywords.map(esc).join(' / ')}</div>` : ''}
</div></td>`
    })
    const rowsHtml: string[] = []
    for (let i = 0; i < cells.length; i += 2) rowsHtml.push(`<tr>${cells[i]}${cells[i + 1] ?? '<td></td>'}</tr>`)
    return card(`${sectionTitle('Keyword counts', 'Each movement is checked for the keywords below. A movement can count in more than one; guests are counted once per tour per day.')}
<div style="padding:0 16px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:999px;overflow:hidden"><tr>${stack}</tr></table></div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:4px 10px 10px">${rowsHtml.join('')}</table>`)
  })()

  const trackerTables = !sec.trackerTables ? '' : d.trackers.filter(t => t.movements).map(t => card(
    `<div style="background:${t.tracker!.color};padding:12px 16px;color:#fff"><b style="font-size:14px">${t.tracker!.emoji} ${esc(t.tracker!.label)}</b><span style="float:right;font-size:12px;opacity:.9">${t.movements} movements · ${t.guests} guests (${t.adults}A · ${t.children}C)</span></div>
${movementTable(t.rows, d, a, t.tracker!.color, multiDay)}`)).join('')

  const otherTable = !sec.otherTable || !d.other?.movements ? '' : card(
    `<div style="background:#475569;padding:12px 16px;color:#fff"><b style="font-size:14px">➖ Other movements</b><span style="float:right;font-size:12px;opacity:.9">${d.other.movements} movements · ${d.other.guests} guests</span></div>
${movementTable(d.other.rows, d, a, '#475569', multiDay)}`)

  const allTable = d.trackers.length || !s.movements ? '' : card(`${sectionTitle('All movements')}${movementTable(d.live, d, a, ac.ink, multiDay)}`)

  const needs = d.live.filter(r => r.allocation === 'Needs allocation')
  const needsCard = !sec.needsDriver || !needs.length ? '' : card(
    `${sectionTitle(`⚠️ ${needs.length} movement${needs.length === 1 ? '' : 's'} still need a driver`, 'Earliest first — allocate these before the guests are waiting.', '#b91c1c')}
<div style="padding:0 16px 14px">${needs.slice(0, 25).map(r => `<span style="display:inline-block;background:#fff;border:1px solid #fecaca;color:#991b1b;border-radius:10px;padding:5px 9px;font-size:11px;margin:0 5px 5px 0"><b>${esc(r.time || '—')}</b> ${esc(r.ref)} · ${esc(r.location)}</span>`).join('')}${needs.length > 25 ? `<span style="font-size:11px;color:#991b1b">+${needs.length - 25} more</span>` : ''}</div>`,
    { bg: '#fef2f2', border: '#fecaca' })

  const maxHour = Math.max(1, ...d.timeline.map(t => t.count))
  const timelineCard = !sec.timeline || !d.timeline.length ? '' : card(
    `${sectionTitle(`🕒 Through the day${multiDay ? ` — ${formatReportDate(d.window.from, { weekday: true })}` : ''}`, 'Movements by the hour the driver works to (flight time first, then meeting time).')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:0 16px 14px">${d.timeline.map(t => `<tr>
<td style="font-size:11px;color:#475569;width:62px;padding:3px 0;font-weight:700">${esc(t.hour)}</td>
<td style="padding:3px 8px"><div style="background:#f1f5f9;border-radius:999px;height:12px"><div style="width:${Math.max(4, Math.round((t.count / maxHour) * 100))}%;background:${ac.to};background-image:linear-gradient(90deg,${ac.via},${ac.to});height:12px;border-radius:999px"></div></div></td>
<td style="font-size:12px;font-weight:800;width:28px;text-align:right;color:#0f172a">${t.count}</td></tr>`).join('')}</table>`)

  const locCard = !sec.locations || !d.locations.length ? '' : card(
    `${sectionTitle('📍 Locations')}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:0 16px 14px">${d.locations.map(l => `<tr>
<td style="font-size:12px;color:#0f172a;padding:4px 0">${esc(l.name)}</td><td style="font-size:12px;color:#64748b;text-align:right">${l.count} mov · ${l.guests} guests</td></tr>`).join('')}</table>`)

  const unchartedCard = !d.uncharted.length ? '' : card(
    `${sectionTitle(`🗂️ ${d.uncharted.length} tour${d.uncharted.length === 1 ? '' : 's'} starting with no agenda yet`, 'They are arriving but have nothing on the chart — they are not in the counts above.', '#92400e')}
<div style="padding:0 16px 14px">${d.uncharted.slice(0, 20).map(t => `<span style="display:inline-block;background:#fff;border:1px solid #fde68a;color:#92400e;border-radius:10px;padding:5px 9px;font-size:11px;margin:0 5px 5px 0"><b>${esc(t.vnCode)}</b> ${esc(t.leadGuest ?? '')} · ${t.paxAdults + t.paxChildren} pax</span>`).join('')}</div>`,
    { bg: '#fffbeb', border: '#fde68a' })

  const params = new URLSearchParams()
  filtersToParams(a.filters.adv, params)
  const link = `${APP_URL}/dashboard/mc-report${params.toString() ? `?${params}` : ''}`

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(a.name)}</title></head>
<body style="margin:0;background:#eef2f7;font-family:'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif;color:#0f172a">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(`${s.movements} movements · ${topLine(d)}`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:22px 8px"><tr><td align="center">
<table role="presentation" width="700" cellpadding="0" cellspacing="0" style="max-width:700px;width:100%">
${opts.test ? '<tr><td style="padding:0 5px 10px"><div style="background:#fef9c3;color:#854d0e;font-size:12px;padding:9px 14px;border-radius:12px;border:1px solid #fde68a">🧪 <b>Test send</b> — only you received this. The real report goes to the recipients saved on the automation.</div></td></tr>' : ''}
${hero}${kpis}${trackerCards}${needsCard}${unchartedCard}${trackerTables}${otherTable}${allTable}${timelineCard}${locCard}
<tr><td align="center" style="padding:24px 0 6px">
<a href="${esc(link)}" style="display:inline-block;background:${ac.ink};color:#ffffff;text-decoration:none;padding:13px 26px;border-radius:14px;font-weight:700;font-size:14px">Open the MC Report →</a>
${a.content.attachExcel ? '<div style="font-size:12px;color:#64748b;margin-top:12px">📎 The full Excel — every movement, one tab per keyword — is attached.</div>' : ''}
<div style="font-size:11px;color:#94a3b8;margin-top:10px;line-height:1.6">Sent automatically by OPS · ${esc(describeSchedule(a.schedule))}<br>Change it in MC Report → Automate · ${s.loaded} chart rows read · generated ${esc(new Date(d.generatedAt).toLocaleString('en-GB', { timeZone: a.schedule.timezone, dateStyle: 'medium', timeStyle: 'short' }))}</div>
</td></tr>
</table></td></tr></table></body></html>`
}

// ─── WhatsApp ─────────────────────────────────────────────────────────────────

export function renderWhatsApp(a: McAutoReport, d: Partial_): string {
  const s = d.stats
  const lines = [
    `${a.emoji} *${a.name}*`,
    `📅 ${d.window.label}${d.filterChips.length ? `\n${d.filterChips.join(' · ')}` : ''}`,
    '',
    `🚐 *${s.movements}* movements · *${s.tours}* tours · *${s.guests}* guests`,
    `🛬 ${s.arrivals} arrivals · 🛫 ${s.departures} departures${s.needsDriver ? ` · ⚠️ *${s.needsDriver}* need a driver` : ' · ✅ all allocated'}`,
  ]
  if (d.trackers.length) {
    lines.push('', '*Keyword counts*')
    for (const t of d.trackers) {
      lines.push(`${t.tracker!.emoji} ${t.tracker!.label} — *${t.movements}*${t.movements ? ` (${t.tours} tours · ${t.adults}A ${t.children}C)` : ''}`)
    }
    if (d.other) lines.push(`➖ Other — *${d.other.movements}*`)
  }
  if (d.uncharted.length) lines.push('', `🗂️ ${d.uncharted.length} arriving tour${d.uncharted.length === 1 ? '' : 's'} with no agenda yet`)
  if (a.email.intro) lines.push('', a.email.intro.slice(0, 300))
  lines.push('', a.whatsapp.attachExcel && a.content.attachExcel ? '📎 Excel attached' : `${APP_URL}/dashboard/mc-report`)
  return lines.join('\n')
}

// ─── Excel ────────────────────────────────────────────────────────────────────

function hexArgb(hex: string): string {
  return `FF${hex.replace('#', '').toUpperCase()}`
}

export function excelName(a: McAutoReport, w: McWindow): string {
  const base = a.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 50) || 'mc-report'
  return `${base}_${w.from}${w.to !== w.from ? `_to_${w.to}` : ''}.xlsx`
}

async function buildExcel(a: McAutoReport, d: Partial_): Promise<{ filename: string; buffer: Buffer } | null> {
  if (!a.content.attachExcel) return null
  const hitCols = (): Col<AutoRow>[] => [
    { header: 'Matched keyword', width: 22, value: r => Object.values(r.hits).join(', ') },
  ]
  const trackerCols = (t: McTracker | null): Col<AutoRow>[] => [
    ...(pick(['Date', 'Tour ref', 'Time', 'Service', 'Allocation', 'Flow', 'Lead guest', 'Adults', 'Children', 'Location', 'From', 'To', 'Details', 'Meeting time', 'Driver', 'Vehicle', 'Plate', 'Vendor', 'Guide', 'Tour vendor', 'Agent', 'IS number', 'Tickets control']) as unknown as Col<AutoRow>[]),
    ...(t ? [{ header: 'Matched keyword', width: 22, value: (r: AutoRow) => r.hits[t.id] ?? '' }] : []),
  ]

  const leadTabs = (plan: SheetPlan) => {
    if (d.trackers.length) {
      plan.table<TrackerStat>({
        name: 'Keyword Counts', tab: P.b2c,
        title: `Keyword counts — ${d.window.label}`,
        description: 'Each live movement checked for every keyword. A movement can count in more than one; guests are counted once per tour per day. "Other" is what no keyword caught.',
        what: 'Movements, tours, adults, children and guests per keyword',
        cols: [
          { header: 'Keyword group', width: 30, value: b => (b.tracker ? `${b.tracker.emoji} ${b.tracker.label}` : '➖ Other movements') },
          { header: 'Movements', width: 11, kind: 'int', value: b => b.movements, total: 'sum', bar: P.b2c },
          { header: 'Tours', width: 9, kind: 'int', value: b => b.tours, total: 'sum' },
          { header: 'Adults', width: 9, kind: 'int', value: b => b.adults, total: 'sum' },
          { header: 'Children', width: 9, kind: 'int', value: b => b.children, total: 'sum' },
          { header: 'Guests', width: 9, kind: 'int', value: b => b.guests, total: 'sum', bar: P.brand },
          { header: 'Needs driver', width: 11, kind: 'int', value: b => b.needsDriver, total: 'sum', tone: b => (b.needsDriver ? 'bad' : null) },
          { header: 'First time', width: 10, value: b => b.firstTime ?? '' },
          { header: 'Share', width: 9, kind: 'pct', value: b => b.share },
          { header: 'Keywords', width: 40, wrap: true, value: b => b.tracker?.keywords.join(' / ') ?? 'none of the above' },
        ],
        rows: [...d.trackers, ...(d.other ? [d.other] : [])],
      })
    }
    for (const t of d.trackers) {
      plan.table<AutoRow>({
        name: t.tracker!.label, tab: hexArgb(t.tracker!.color),
        title: `${t.tracker!.emoji} ${t.tracker!.label} — ${d.window.label}`,
        description: `Live movements matching: ${t.tracker!.keywords.join(' / ')}.`,
        totals: `${t.movements} movements · ${t.tours} tours · ${t.adults} adults · ${t.children} children · ${t.guests} guests`,
        what: `Movements matching ${t.tracker!.label}`,
        cols: trackerCols(t.tracker), rows: t.rows, freezeCols: 2,
        rowTint: r => (r.allocation === 'Needs allocation' ? 'FFFFF1F2' : null),
        empty: `Nothing matched ${t.tracker!.label} in this window.`,
      })
    }
    if (d.other) {
      plan.table<AutoRow>({
        name: 'Other Movements', tab: P.muted,
        title: `Other movements — ${d.window.label}`,
        description: 'Live movements no keyword group caught.',
        totals: `${d.other.movements} movements · ${d.other.tours} tours · ${d.other.guests} guests`,
        what: 'Movements that matched no keyword',
        cols: trackerCols(null), rows: d.other.rows, freezeCols: 2,
        empty: 'Every movement matched a keyword.',
      })
    }
  }

  const overviewExtra = (c: Canvas) => {
    if (!d.trackers.length) return
    c.title('Keyword counts', 'Live movements per keyword group — full lists on their own tabs.')
    c.header(['Keyword group', 'Movements', 'Tours', 'Adults', 'Children', 'Guests', 'Needs driver'],
      [undefined, P.b2c, P.indigo, P.brand, P.brand, P.green, P.red])
    const f = c.r
    for (const b of [...d.trackers, ...(d.other ? [d.other] : [])]) {
      c.line([b.tracker ? `${b.tracker.emoji} ${b.tracker.label}` : '➖ Other movements', b.movements, b.tours, b.adults, b.children, b.guests, b.needsDriver],
        { alarmCols: [7], labelColor: b.tracker ? hexArgb(b.tracker.color) : P.muted })
    }
    c.bars(2, f, c.r - 1, P.b2c)
    c.gap()
  }

  const filterLabel = d.filterChips.join(' · ')
  let wb
  if (a.content.fullWorkbook) {
    wb = buildMcWorkbook({
      rows: d.rows, dateFrom: d.window.from, dateTo: d.window.to, filterLabel,
      leadTabs, overviewExtra,
      banner: { kicker: 'AppleHolidays Operations · MC Automation', title: `${a.emoji} ${a.name} — ${d.window.label}` },
    })
  } else {
    wb = newWorkbook(`${a.name} — ${d.window.label}`)
    const plan = new SheetPlan()
    leadTabs(plan)
    plan.table<AutoRow>({
      name: 'All Movements', tab: P.brand,
      title: `Every movement — ${d.window.label}`,
      description: 'Every movement in the report, in date and time order. Cancelled files are kept but struck through.',
      what: 'Every movement with service, allocation and partners',
      cols: [...(movementCols() as unknown as Col<AutoRow>[]), ...hitCols()], rows: d.rows,
      strike: r => r.cancelled && !r.cancelPending, freezeCols: 2,
    })
    const c = new Canvas(wb, 'Overview', { tab: P.deep })
    c.banner('AppleHolidays Operations · MC Automation', `${a.emoji} ${a.name} — ${d.window.label}`,
      `${filterLabel ? `Filters: ${filterLabel}   ·   ` : ''}${d.rows.length} rows`)
    c.tiles([
      { label: 'Movements', value: d.stats.movements, note: `${d.stats.tours} tours`, color: P.brand },
      { label: 'Guests', value: d.stats.guests, note: `${d.stats.adults} adults · ${d.stats.children} children`, color: P.b2c },
      { label: 'Needs driver', value: d.stats.needsDriver, note: 'unallocated', color: P.red },
      { label: 'Arrivals', value: d.stats.arrivals, note: 'tour starts', color: P.green },
      { label: 'Departures', value: d.stats.departures, note: 'tour ends', color: P.blue },
    ])
    overviewExtra(c)
    c.index(plan.index())
    plan.write(wb, `Generated ${new Date(d.generatedAt).toLocaleString('en-GB')}`)
  }
  const buffer = Buffer.from(await workbookBuffer(wb))
  return { filename: excelName(a, d.window), buffer }
}
