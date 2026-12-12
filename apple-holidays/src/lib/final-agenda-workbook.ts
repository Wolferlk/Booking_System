/**
 * Activity Check → Final Agenda → Excel.
 *
 * Built in the browser from the rows on screen (after every filter), on the
 * house excel-kit: an Overview dashboard carrying the notice and KPIs, the full
 * register, the sent / pending populations, one row per WhatsApp receipt, and
 * breakdowns by country, file handler, agent, reason and channel, plus a
 * day-by-day and a country × status heatmap.
 */
import {
  P, SheetPlan, newWorkbook, downloadWorkbook, dateRange, groupBy, pct, shortDay,
  type Col,
} from '@/lib/excel-kit'
import {
  D7_CLASSES, D7_META, DATE_BASIS_META, FA_STATUS_META, FA_STATUSES, FINAL_AGENDA_NOTICE, MARK_META, METHOD_META, REASON_META,
  basisDate, countryLabel, d7ClassOf, isSent,
  type DateBasis, type FaRow, type FaWhatsapp,
} from '@/lib/final-agenda-shared'

export interface FaExportOptions {
  rows: FaRow[]
  basis: DateBasis
  from: string
  to: string
  /** One line describing the filters on screen. */
  filterLabel: string
  by?: string | null
}

const files = (rs: FaRow[]) => new Set(rs.map(r => r.ref)).size
const pax = (rs: FaRow[]) => rs.reduce((s, r) => s + r.totalPax, 0)
const reachedPct = (rs: FaRow[]) => { const s = rs.filter(isSent); return s.length ? s.filter(r => r.status === 'REACHED').length / s.length : null }

const TINT: Partial<Record<FaRow['status'], string>> = {
  REACHED: 'FFECFDF5', NOT_REACHED: 'FFFFF1F2', DUE: 'FFFFFBEB', ATTENTION: 'FFFFF1F2',
}

function registerCols(): Col<FaRow>[] {
  return [
    { header: 'Tour ref', width: 13, value: r => r.ref },
    { header: 'IS / file no.', width: 13, value: r => r.isNumber },
    { header: 'CNTL', width: 11, value: r => r.cntlNumber },
    { header: 'Agent ref', width: 14, value: r => r.agentBookingId },
    { header: 'Lead guest', width: 24, value: r => r.guest },
    { header: 'Pax', width: 9, value: r => r.pax },
    { header: 'Total pax', width: 8, kind: 'int', value: r => r.totalPax, total: 'sum' },
    { header: 'Country', width: 13, value: r => countryLabel(r.country) },
    { header: 'Channel', width: 8, value: r => r.channel },
    { header: 'Agent', width: 26, value: r => r.agent },
    { header: 'File handler', width: 18, value: r => r.fileHandler },
    { header: 'Created', width: 12, kind: 'date', value: r => r.created },
    { header: 'Arrival', width: 12, kind: 'date', value: r => r.arrival },
    { header: 'Departure', width: 12, kind: 'date', value: r => r.departure },
    { header: 'Nights', width: 7, kind: 'int', value: r => r.nights },
    { header: 'Mark', width: 12, value: r => (r.mark ? MARK_META[r.mark].label : '') },
    { header: 'Client confirmed', width: 10, value: r => (waived(r) ? 'N/A' : r.clientConfirmed ? 'Yes' : 'No'), tone: r => (waived(r) ? null : r.clientConfirmed ? 'good' : 'bad') },
    { header: 'Called', width: 9, value: r => (waived(r) ? 'N/A' : r.called ? 'Yes' : 'No'), tone: r => (waived(r) ? null : r.called ? 'good' : 'bad') },
    { header: 'Called via', width: 11, value: r => r.calledVia },
    { header: 'Reconfirmation', width: 26, value: r => D7_META[d7ClassOf(r)].label, tone: r => (d7ClassOf(r) === 'WAITING' ? 'bad' : null) },
    { header: 'Pending reason', width: 26, value: r => r.delay?.label ?? (d7ClassOf(r) === 'WAITING' ? 'No reason recorded' : ''), tone: r => (d7ClassOf(r) === 'WAITING' && !r.delay ? 'bad' : null) },
    { header: 'Reason note', width: 36, wrap: true, value: r => r.delay?.note },
    { header: 'Reason by', width: 16, value: r => r.delay?.recordedBy },
    { header: 'Final agenda status', width: 22, value: r => FA_STATUS_META[r.status].label,
      tone: r => (r.status === 'REACHED' ? 'good' : r.status === 'NOT_REACHED' || r.status === 'ATTENTION' ? 'bad' : r.status === 'DUE' ? 'warn' : null) },
    { header: 'Sent at', width: 16, kind: 'stamp', value: r => r.sentAt },
    { header: 'Sent by', width: 14, value: r => r.sentBy },
    { header: 'Days before arrival', width: 10, kind: 'int', value: r => r.sentLeadDays },
    { header: 'Why it went', width: 34, wrap: true, value: r => (r.reason ? REASON_META[r.reason] : '') },
    { header: 'AI call tries', width: 8, kind: 'int', value: r => r.tries, total: 'sum' },
    { header: 'Delivered by', width: 15, value: r => r.deliveredBy },
    { header: 'Email to', width: 28, value: r => r.emailTo },
    { header: 'Email CC', width: 30, wrap: true, value: r => r.emailCc.join(', ') },
    { header: 'Email', width: 11, value: r => (r.emailOk == null ? '' : r.emailOk ? (r.emailReachedClient ? 'Delivered' : 'Internal only') : 'Failed'),
      tone: r => (r.emailOk == null ? null : r.emailOk && r.emailReachedClient ? 'good' : 'bad') },
    { header: 'WhatsApp sent', width: 9, kind: 'int', value: r => r.waSent, total: 'sum' },
    { header: 'WhatsApp failed', width: 9, kind: 'int', value: r => r.waFailed, total: 'sum', tone: r => (r.waFailed ? 'bad' : null) },
    { header: 'WhatsApp numbers', width: 30, wrap: true, value: r => r.whatsapp.map(w => `${w.who} +${w.phone} ${w.ok ? '✓' : '✗'}`).join(' · ') },
    { header: 'PDF', width: 30, value: r => r.pdfName },
    { header: 'Reconfirmed by', width: 22, value: r => (r.doneMethod ? METHOD_META[r.doneMethod].label : '') },
    { header: 'Attention', width: 34, wrap: true, value: r => r.attention },
    { header: 'Agenda items', width: 8, kind: 'int', value: r => r.agendaItems },
    { header: 'Booking status', width: 14, value: r => r.bookingStatus.replace(/_/g, ' ') },
    { header: 'Test booking', width: 8, kind: 'yes', value: r => r.test },
    { header: 'Last activity', width: 40, wrap: true, value: r => (r.lastEvent ? `${r.lastEvent.text} (${r.lastEvent.by})` : '') },
  ]
}

type WaLine = FaWhatsapp & { r: FaRow }

const waived = (r: FaRow) => r.mark === 'HOTEL_ONLY' || r.mark === 'FLIGHT_ONLY'

/** The workbook itself (no I/O) — `downloadFinalAgendaWorkbook` hands it to the browser. */
export function buildFinalAgendaWorkbook(o: FaExportOptions) {
  const label = `${shortDay(o.from)} → ${shortDay(o.to)}`
  const basisLabel = DATE_BASIS_META[o.basis].label
  const wb = newWorkbook(`Final Agenda register — ${label}`)
  const gen = `Exported ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}${o.by ? ` by ${o.by}` : ''}`
  const plan = new SheetPlan()

  const rows = [...o.rows].sort((a, b) => basisDate(a, o.basis).localeCompare(basisDate(b, o.basis)) || a.ref.localeCompare(b.ref))
  const sent = rows.filter(isSent)
  const reached = rows.filter(r => r.status === 'REACHED')
  const notReached = rows.filter(r => r.status === 'NOT_REACHED')
  const pending = rows.filter(r => r.status === 'DUE' || r.status === 'ATTENTION' || r.status === 'IN_CALLS')
  const callOk = rows.filter(r => r.status === 'CALL_OK' || r.status === 'OTHER_OK')
  const wa: WaLine[] = sent.flatMap(r => r.whatsapp.map(w => ({ ...w, r })))
  const cols = registerCols()
  const pick = (names: string[]) => names.map(n => cols.find(c => c.header === n)!).filter(Boolean)

  // ── Overview ──
  plan.canvas({
    name: 'Overview', tab: P.deep, what: 'Notice, headline numbers and the tab index', width: 9, firstCol: 34,
    draw: c => {
      c.banner('Activity Check · Final Agenda', `Final agenda register — ${label}`, `${basisLabel} basis · ${o.filterLabel} · ${gen}`)
      c.tiles([
        { label: 'Files in view', value: files(rows), note: `${pax(rows)} guests`, color: P.deep },
        { label: 'Final agenda sent', value: sent.length, note: `${reached.length} delivered`, color: P.brand },
        { label: 'Reached nobody', value: notReached.length, note: 'every channel failed', color: P.red },
        { label: 'Pending', value: pending.length, note: 'due / attention / calling', color: P.amber },
        { label: 'Reconfirmed (no FA)', value: callOk.length, note: 'AI call / staff / agent', color: P.blue },
      ])
      c.title('The notice on every final agenda', 'Sent word for word in the email and the WhatsApp message, with the agenda PDF (all details).')
      for (const line of FINAL_AGENDA_NOTICE) c.note(line, P.ink)
      c.gap()
      c.title('Final agenda status', 'Every file in this export, by where its final agenda stands.')
      c.header(['Status', 'Files', 'Guests', 'Share'])
      const start = c.r
      for (const s of FA_STATUSES) {
        const rs = rows.filter(r => r.status === s)
        if (!rs.length) continue
        c.line([FA_STATUS_META[s].label, rs.length, pax(rs), pct(rs.length, rows.length)], { pctCols: [] , kinds: [undefined, 'int', 'int', 'pct'] })
      }
      c.bars(2, start, c.r - 1, P.brand)
      c.gap()
      if (sent.length) {
        const r = reachedPct(rows)
        c.callout(r != null && r >= 0.9 ? 'good' : r != null && r >= 0.6 ? 'warning' : 'critical', 'Delivery rate',
          `${reached.length} of ${sent.length} final agendas reached a guest or agent (${Math.round((r ?? 0) * 100)}%). ${notReached.length ? `${notReached.length} reached nobody — see the "Not Reached" tab.` : 'None failed.'}`)
        c.gap()
      }
      c.index(plan.index().slice(1))
    },
  })

  plan.table({
    name: 'Register', tab: P.brand,
    title: `Final agenda register — ${label} (${basisLabel})`,
    description: 'Every file in the export with where its final agenda stands, when it went, why, and what each channel did. Green = delivered, red = reached nobody / needs attention, amber = due.',
    totals: `${files(rows)} files · ${pax(rows)} guests · ${sent.length} sent · ${reached.length} delivered · ${notReached.length} not reached · ${pending.length} pending`,
    what: 'Every file with status, send time, reason, email / WhatsApp receipts',
    cols, rows, freezeCols: 2, rowTint: r => TINT[r.status] ?? null,
  })
  plan.table({
    name: 'Sent', tab: P.green,
    title: `Final agendas sent — ${label}`,
    description: 'Only the files whose final agenda went out, newest send first.',
    totals: `${sent.length} sent · ${reached.length} delivered · ${notReached.length} reached nobody`,
    what: 'Final agendas that went out, with delivery receipts',
    cols: pick(['Tour ref', 'IS / file no.', 'Lead guest', 'Country', 'Agent', 'File handler', 'Arrival', 'Final agenda status', 'Sent at', 'Sent by', 'Days before arrival', 'Why it went', 'AI call tries', 'Delivered by', 'Email to', 'Email', 'WhatsApp sent', 'WhatsApp failed', 'WhatsApp numbers', 'PDF']),
    rows: [...sent].sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? '')), freezeCols: 2,
    rowTint: r => TINT[r.status] ?? null,
    empty: 'No final agenda went out for these filters.',
  })
  plan.table({
    name: 'Not Reached', tab: P.red,
    title: `Final agenda reached nobody — ${label}`,
    description: 'Sent, but every guest / agent email and WhatsApp failed. Ring the guest or agent and use Mark reconfirmed on the Reconfirmation desk.',
    totals: `${notReached.length} files`,
    what: 'Sends where every channel failed — needs a human',
    cols: pick(['Tour ref', 'Lead guest', 'Country', 'Agent', 'File handler', 'Arrival', 'Sent at', 'Email to', 'Email', 'WhatsApp numbers', 'Attention']),
    rows: notReached, freezeCols: 2,
    empty: 'Every final agenda that went out reached someone.',
  })
  plan.table({
    name: 'Pending', tab: P.amber,
    title: `Final agenda pending — ${label}`,
    description: 'Due (AI calls used up), needs attention (no contact / agenda / TE seal) or still on AI calls. Earliest arrival first.',
    totals: `${pending.filter(r => r.status === 'DUE').length} due · ${pending.filter(r => r.status === 'ATTENTION').length} attention · ${pending.filter(r => r.status === 'IN_CALLS').length} on calls`,
    what: 'Files still waiting on their final agenda',
    cols: pick(['Tour ref', 'Lead guest', 'Country', 'Agent', 'File handler', 'Arrival', 'Final agenda status', 'AI call tries', 'Agenda items', 'Attention', 'Last activity']),
    rows: [...pending].sort((a, b) => a.arrival.localeCompare(b.arrival)), freezeCols: 2,
    rowTint: r => TINT[r.status] ?? null,
    empty: 'Nothing pending for these filters.',
  })
  if (wa.length) {
    plan.table<WaLine>({
      name: 'WhatsApp Receipts', tab: P.b2c,
      title: `WhatsApp receipts — ${label}`,
      description: 'One row per WhatsApp the final agenda went to. "via" is the delivery path: the approved final-agenda template, free text in the 24 h window, or the booking-documents template.',
      totals: `${wa.filter(w => w.ok).length} sent · ${wa.filter(w => !w.ok).length} failed`,
      what: 'Each WhatsApp number, who it belongs to, path and error',
      cols: [
        { header: 'Tour ref', width: 13, value: x => x.r.ref },
        { header: 'Lead guest', width: 24, value: x => x.r.guest },
        { header: 'Sent at', width: 16, kind: 'stamp', value: x => x.r.sentAt },
        { header: 'To', width: 9, value: x => x.who },
        { header: 'Number', width: 16, value: x => `+${x.phone}` },
        { header: 'Result', width: 10, value: x => (x.ok ? 'Sent' : 'Failed'), tone: x => (x.ok ? 'good' : 'bad') },
        { header: 'Via', width: 20, value: x => (x.via ?? '').replace(/_/g, ' ') },
        { header: 'Error', width: 44, wrap: true, value: x => x.error },
        { header: 'Country', width: 13, value: x => countryLabel(x.r.country) },
        { header: 'Agent', width: 26, value: x => x.r.agent },
      ],
      rows: wa, freezeCols: 1,
    })
  }

  // ── Day by day on the chosen basis ──
  const dates = rows.map(r => basisDate(r, o.basis)).sort()
  const span = dates.length ? dateRange(dates[0], dates[dates.length - 1], 400) : []
  if (span.length) {
    const byDay = groupBy(rows, r => basisDate(r, o.basis))
    type Day = { d: string; rs: FaRow[] }
    plan.table<Day>({
      name: 'Day by Day', tab: P.indigo,
      title: `Day by day (${basisLabel}) — ${label}`,
      description: `One row per ${basisLabel.toLowerCase()} date: files, sends and where they stand.`,
      what: `Files, sends, delivered, not reached and pending per ${basisLabel.toLowerCase()} date`,
      cols: [
        { header: 'Date', width: 13, kind: 'date', value: x => x.d },
        { header: 'Day', width: 6, value: x => shortDay(x.d).slice(0, 3) },
        { header: 'Files', width: 9, kind: 'int', value: x => x.rs.length, total: 'sum', bar: P.brand },
        { header: 'Guests', width: 9, kind: 'int', value: x => pax(x.rs), total: 'sum' },
        { header: 'Sent', width: 8, kind: 'int', value: x => x.rs.filter(isSent).length, total: 'sum', bar: P.green },
        { header: 'Delivered', width: 9, kind: 'int', value: x => x.rs.filter(r => r.status === 'REACHED').length, total: 'sum' },
        { header: 'Not reached', width: 9, kind: 'int', value: x => x.rs.filter(r => r.status === 'NOT_REACHED').length, total: 'sum', tone: x => (x.rs.some(r => r.status === 'NOT_REACHED') ? 'bad' : null) },
        { header: 'Pending', width: 9, kind: 'int', value: x => x.rs.filter(r => FA_STATUS_META[r.status].group === 'pending').length, total: 'sum', tone: x => (x.rs.some(r => FA_STATUS_META[r.status].group === 'pending') ? 'warn' : null) },
        { header: 'Reconfirmed by call', width: 10, kind: 'int', value: x => x.rs.filter(r => r.status === 'CALL_OK').length, total: 'sum' },
        { header: 'Not opened', width: 9, kind: 'int', value: x => x.rs.filter(r => r.status === 'NOT_OPENED').length, total: 'sum' },
      ],
      rows: span.map(d => ({ d, rs: byDay.get(d) ?? [] })),
      rowTint: x => (x.rs.length ? null : P.zebra),
    })
  }

  const measures = [
    { header: 'Files', value: (rs: FaRow[]) => rs.length, bar: P.brand },
    { header: 'Guests', value: (rs: FaRow[]) => pax(rs) },
    { header: 'Sent', value: (rs: FaRow[]) => rs.filter(isSent).length, bar: P.green },
    { header: 'Delivered', value: (rs: FaRow[]) => rs.filter(r => r.status === 'REACHED').length },
    { header: 'Not reached', value: (rs: FaRow[]) => rs.filter(r => r.status === 'NOT_REACHED').length, bar: P.red },
    { header: 'Pending', value: (rs: FaRow[]) => rs.filter(r => FA_STATUS_META[r.status].group === 'pending').length, bar: P.amber },
    { header: 'Delivery %', kind: 'pct' as const, total: false, traffic: true, value: reachedPct },
  ]
  plan.breakdown({ name: 'By Country', tab: P.deep, title: `By country — ${label}`, description: 'Files and final agendas per operating country.', what: 'Country totals', rows, keyHeader: 'Country', key: r => countryLabel(r.country), measures })
  plan.breakdown({ name: 'By File Handler', tab: P.blue, title: `By file handler — ${label}`, description: 'Files and final agendas per file handler on the booking.', what: 'File handler totals', rows, keyHeader: 'File handler', keyWidth: 26, key: r => r.fileHandler || 'No file handler', measures })
  plan.breakdown({ name: 'By Agent', tab: P.b2b, title: `By agent — ${label}`, description: 'Files and final agendas per agent on the file.', what: 'Agent totals', rows, keyHeader: 'Agent', keyWidth: 32, key: r => r.agent || 'No agent', measures })
  plan.breakdown({ name: 'By Channel', tab: P.b2c, title: `B2B / B2C — ${label}`, description: 'Files and final agendas per sales channel.', what: 'B2B vs B2C totals', rows, keyHeader: 'Channel', key: r => r.channel, measures })
  if (sent.length) {
    plan.breakdown({
      name: 'By Reason', tab: P.orange, title: `Why the final agenda went — ${label}`,
      description: 'Final agendas sent, grouped by why the AI calls could not reconfirm the tour.',
      what: 'Send reason totals', rows: sent, keyHeader: 'Reason', keyWidth: 44, key: r => (r.reason ? REASON_META[r.reason] : 'Unknown'),
      measures: [measures[0], measures[3], measures[4], measures[6]],
    })
  }
  const countries = Array.from(new Set(rows.map(r => countryLabel(r.country)))).sort()
  const used = FA_STATUSES.filter(s => rows.some(r => r.status === s))
  if (countries.length && used.length > 1) {
    plan.matrix({
      name: 'Country x Status', tab: P.green,
      title: `Country × final agenda status — ${label}`,
      description: 'Each cell is the number of files of that country in that status.',
      what: 'Country × status heatmap',
      rowHeader: 'Country', rows: countries,
      cols: used.map(s => ({ key: s, label: FA_STATUS_META[s].short })),
      value: (cn, s) => rows.filter(r => countryLabel(r.country) === cn && r.status === s).length,
      color: P.brand, colWidth: 12,
    })
  }

  plan.write(wb, gen)
  return wb
}

export async function downloadFinalAgendaWorkbook(o: FaExportOptions): Promise<void> {
  await downloadWorkbook(buildFinalAgendaWorkbook(o), `final-agenda-${o.basis}-${o.from}-to-${o.to}.xlsx`)
}

// ─── D-7 check ───────────────────────────────────────────────────────────────

export interface D7ExportOptions {
  rows: FaRow[]
  date: string
  dMinus: number
  filterLabel: string
}

export function buildD7Workbook(o: D7ExportOptions) {
  const tag = o.dMinus === 0 ? 'Arrivals today' : `D-${o.dMinus}`
  const label = `${tag} · arrivals ${shortDay(o.date)}`
  const wb = newWorkbook(`${tag} check — ${shortDay(o.date)}`)
  const gen = `Exported ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`
  const plan = new SheetPlan()
  const rows = [...o.rows].sort((a, b) => D7_CLASSES.indexOf(d7ClassOf(a)) - D7_CLASSES.indexOf(d7ClassOf(b)) || a.ref.localeCompare(b.ref))
  const count = (k: string) => rows.filter(r => d7ClassOf(r) === k).length
  const tours = rows.filter(r => !waived(r))
  const waiting = rows.filter(r => d7ClassOf(r) === 'WAITING')
  const reconfirmed = tours.length - waiting.length
  const cols = registerCols()
  const pick = (names: string[]) => names.map(n => cols.find(c => c.header === n)!).filter(Boolean)

  plan.canvas({
    name: 'Summary', tab: P.deep, what: 'The D-7 counts and pending reasons', width: 6, firstCol: 40,
    draw: c => {
      c.banner(`${tag} check`, label, `${o.filterLabel} · ${gen}`)
      c.tiles([
        { label: 'Total files', value: rows.length, note: `${rows.reduce((s, r) => s + r.totalPax, 0)} guests`, color: P.deep },
        { label: 'Reconfirmed', value: reconfirmed, note: `of ${tours.length} tours`, color: P.green },
        { label: 'Waiting', value: waiting.length, note: `${waiting.filter(r => !r.delay).length} with no reason`, color: P.red },
      ])
      c.title('The count', 'Every file sits in exactly one row, so the rows add up to the total. Activity Only files are counted inside the reconfirmation rows.')
      c.header(['Bucket', 'Files', 'Share'])
      const first = c.r
      c.line(['Total files', rows.length, 1], { bold: true, kinds: [undefined, 'int', 'pct'] })
      for (const k of D7_CLASSES) c.line([D7_META[k].label, count(k), rows.length ? count(k) / rows.length : 0], { kinds: [undefined, 'int', 'pct'], alarmCols: k === 'WAITING' ? [2] : [] })
      c.bars(2, first + 1, c.r - 1, P.brand)
      c.line(['Activity Only (inside the rows above)', rows.filter(r => r.mark === 'ACTIVITY_ONLY').length, null], { kinds: [undefined, 'int', 'pct'] })
      c.line(['Client confirmed (any, tours)', tours.filter(r => r.clientConfirmed).length, null], { kinds: [undefined, 'int', 'pct'] })
      c.line(['Called (any, tours)', tours.filter(r => r.called).length, null], { kinds: [undefined, 'int', 'pct'] })
      c.gap()
      c.title('Why the pending files are waiting', 'The reason the desk recorded on each file still waiting for client confirmation. "Other" carries the written explanation.')
      if (!waiting.length) c.callout('good', 'Nothing pending', 'Every tour file on this day is client confirmed or called.')
      else {
        c.header(['Reason', 'Files', 'Files / notes'])
        const g = groupBy(waiting, r => r.delay?.label ?? 'No reason recorded')
        for (const [k, rs] of Array.from(g.entries()).sort((a, b) => b[1].length - a[1].length)) {
          c.line([k, rs.length, rs.map(r => `${r.ref}${r.delay?.note ? ` (${r.delay.note})` : ''}`).join(', ')], { alarmCols: k === 'No reason recorded' ? [2] : [], kinds: [undefined, 'int', 'text'] })
        }
      }
      c.gap()
      c.index(plan.index().slice(1))
    },
  })
  plan.table({
    name: 'All Files', tab: P.brand,
    title: `${label} — every file`,
    description: 'Each file with its reconfirmation bucket, client confirmation, call, Only-mark, final agenda status and the recorded pending reason.',
    totals: `${rows.length} files · ${reconfirmed} reconfirmed · ${waiting.length} waiting · ${count('HOTEL_ONLY')} Hotel Only · ${count('FLIGHT_ONLY')} Flight Only · ${rows.filter(r => r.mark === 'ACTIVITY_ONLY').length} Activity Only`,
    what: 'Every file arriving that day',
    cols: pick(['Tour ref', 'IS / file no.', 'Agent ref', 'Lead guest', 'Pax', 'Country', 'Channel', 'Agent', 'File handler', 'Arrival', 'Departure', 'Mark', 'Reconfirmation', 'Client confirmed', 'Called', 'Called via', 'Final agenda status', 'Pending reason', 'Reason note', 'Reason by', 'Booking status']),
    rows, freezeCols: 2,
    rowTint: r => (d7ClassOf(r) === 'WAITING' ? (r.delay ? 'FFFFFBEB' : 'FFFFF1F2') : null),
  })
  plan.table({
    name: 'Pending + Reasons', tab: P.red,
    title: `${label} — waiting for client confirmation`,
    description: 'Not client confirmed and not called. Red = no reason recorded yet; record it on the booking or in Activity Check → Final Agenda → D-7 Check.',
    totals: `${waiting.length} files · ${waiting.filter(r => !r.delay).length} with no reason`,
    what: 'Pending files with their recorded reason',
    cols: pick(['Tour ref', 'Lead guest', 'Country', 'Agent', 'File handler', 'Mark', 'Final agenda status', 'Pending reason', 'Reason note', 'Reason by', 'AI call tries', 'Attention']),
    rows: [...waiting].sort((a, b) => Number(!!a.delay) - Number(!!b.delay) || a.ref.localeCompare(b.ref)), freezeCols: 2,
    rowTint: r => (r.delay ? null : 'FFFFF1F2'),
    empty: 'Nothing pending on this day.',
  })
  plan.breakdown({
    name: 'By Country', tab: P.indigo, title: `${label} — by country`, description: 'The D-7 buckets per operating country.', what: 'Country totals',
    rows, keyHeader: 'Country', key: r => countryLabel(r.country),
    measures: [
      { header: 'Files', value: rs => rs.length, bar: P.brand },
      { header: 'Reconfirmed', value: rs => rs.filter(r => !waived(r) && d7ClassOf(r) !== 'WAITING').length },
      { header: 'Waiting', value: rs => rs.filter(r => d7ClassOf(r) === 'WAITING').length, bar: P.red },
      { header: 'No reason', value: rs => rs.filter(r => d7ClassOf(r) === 'WAITING' && !r.delay).length },
      { header: 'Hotel Only', value: rs => rs.filter(r => r.mark === 'HOTEL_ONLY').length },
      { header: 'Flight Only', value: rs => rs.filter(r => r.mark === 'FLIGHT_ONLY').length },
      { header: 'Activity Only', value: rs => rs.filter(r => r.mark === 'ACTIVITY_ONLY').length },
    ],
  })
  plan.write(wb, gen)
  return wb
}

export async function downloadD7Workbook(o: D7ExportOptions): Promise<void> {
  await downloadWorkbook(buildD7Workbook(o), `d${o.dMinus}-check-${o.date}.xlsx`)
}
