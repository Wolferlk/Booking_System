/**
 * Team Performance — the Excel file (download + email attachment).
 *
 * Tabs: Leaderboard · Day by day (person × day) · Actions matrix (person ×
 * metric heatmap) · Hours heatmap (person × hour) · How it is scored.
 */
import { addMatrix, addTable, newWorkbook, P, workbookBuffer } from '@/lib/excel-kit'
import { METRIC, METRICS, STAR_WORD, type MetricKey } from './metrics'
import type { DayStat, PersonRow, TeamReport } from './compute'
import { getSettings, pointsFor } from './settings'
import { clock } from './window'

const hm = (min: number) => Math.round((min / 60) * 100) / 100

export async function buildWorkbook(rep: TeamReport): Promise<{ buffer: ArrayBuffer; filename: string }> {
  const s = await getSettings()
  const wb = newWorkbook(`Team performance — ${rep.window.label}`)
  const generated = `Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · times in ${rep.timezone}`
  const people = rep.people

  addTable<PersonRow>(wb, {
    name: 'Leaderboard',
    title: `Team performance — ${rep.window.label}`,
    description: 'One row per person, ranked by score. Hours: first/last recorded action or online ping; active = 5-minute blocks with work.',
    tab: P.indigo,
    totals: `${rep.team.people} people · ${rep.team.actions} actions · ${rep.team.points} points · median ${rep.team.medianPoints}`,
    freezeCols: 2,
    rows: people,
    cols: [
      { header: 'Rank', width: 7, kind: 'int', value: r => r.rank },
      { header: 'Person', width: 24, value: r => r.name },
      { header: 'Role', width: 16, value: r => r.role?.replace(/_/g, ' ') ?? 'no OPS account' },
      { header: 'Score', width: 9, kind: 'num', value: r => r.points, total: 'sum', bar: P.indigo },
      { header: 'Stars', width: 7, kind: 'int', value: r => r.stars },
      { header: 'Rating', width: 16, value: r => STAR_WORD[r.stars] },
      { header: 'Prev score', width: 10, kind: 'num', value: r => r.prevPoints, total: 'sum' },
      { header: 'Change %', width: 9, kind: 'int', value: r => r.deltaPct, tone: r => (r.deltaPct === null ? null : r.deltaPct >= 0 ? 'good' : 'bad') },
      ...METRICS.map(m => ({ header: m.short, width: 9, kind: 'int' as const, value: (r: PersonRow) => r.counts[m.key] || null, total: 'sum' as const, heat: P.indigo })),
      { header: 'Actions', width: 9, kind: 'int', value: r => r.actions, total: 'sum' },
      { header: 'Bookings', width: 9, kind: 'int', value: r => r.bookings },
      { header: 'Active days', width: 9, kind: 'int', value: r => r.activeDays },
      { header: rep.window.days === 1 ? 'First' : 'Avg first', width: 9, value: r => (r.first === null ? '' : clock(r.first)) },
      { header: rep.window.days === 1 ? 'Last' : 'Avg last', width: 9, value: r => (r.last === null ? '' : clock(r.last)) },
      { header: 'Active h', width: 9, kind: 'num', value: r => hm(r.activeMinutes), total: 'sum' },
      { header: 'Online h', width: 9, kind: 'num', value: r => hm(r.onlineMinutes), total: 'sum' },
      { header: 'Span h', width: 9, kind: 'num', value: r => hm(r.spanMinutes), total: 'sum' },
      { header: 'Highlights', width: 48, wrap: true, value: r => r.highlights.join(' · ') },
    ],
  }, generated)

  type DayRow = DayStat & { name: string }
  const days: DayRow[] = people.flatMap(p => p.byDay.map(d => ({ ...d, name: p.name })))
  addTable<DayRow>(wb, {
    name: 'Day by day',
    title: 'Every person, every day',
    description: 'Points, actions and working time per person per day.',
    tab: P.brand,
    rows: days,
    cols: [
      { header: 'Date', width: 12, kind: 'date', value: r => r.date },
      { header: 'Person', width: 24, value: r => r.name },
      { header: 'Points', width: 9, kind: 'num', value: r => r.points, total: 'sum', bar: P.brand },
      { header: 'Actions', width: 9, kind: 'int', value: r => r.actions, total: 'sum' },
      { header: 'First', width: 8, value: r => (r.first === null ? '' : clock(r.first)) },
      { header: 'Last', width: 8, value: r => (r.last === null ? '' : clock(r.last)) },
      { header: 'Active h', width: 9, kind: 'num', value: r => hm(r.activeMinutes), total: 'sum' },
      { header: 'Online h', width: 9, kind: 'num', value: r => hm(r.onlineMinutes), total: 'sum' },
    ],
  }, generated)

  const used = METRICS.filter(m => rep.team.counts[m.key] > 0)
  if (people.length && used.length) {
    addMatrix(wb, {
      name: 'Actions matrix',
      title: 'What each person did',
      description: 'Raw counts per metric (before the per-booking cap used for points).',
      tab: P.blue,
      rowHeader: 'Person',
      rows: people.map(p => p.name),
      cols: used.map(m => ({ key: m.key, label: m.short })),
      value: (row, col) => people.find(p => p.name === row)?.counts[col as MetricKey] ?? 0,
    }, generated)
    addMatrix(wb, {
      name: 'Hours heatmap',
      title: 'When each person worked',
      description: `Recorded actions per hour of the day (${rep.timezone}).`,
      tab: P.amber,
      rowHeader: 'Person',
      rows: people.map(p => p.name),
      cols: Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: String(h).padStart(2, '0') })),
      value: (row, col) => people.find(p => p.name === row)?.byHour[Number(col)] ?? 0,
      colWidth: 5,
    }, generated)
  }

  addTable(wb, {
    name: 'How it is scored',
    title: 'Points per action',
    description: 'Score = points × actions, with repeats on one booking in one day capped (see Cap). Stars compare a score with the team median: ≥160% ★★★★★, ≥115% ★★★★, ≥75% ★★★, ≥40% ★★, else ★.',
    tab: P.muted,
    rows: METRICS,
    cols: [
      { header: 'Metric', width: 30, value: m => m.label },
      { header: 'Group', width: 18, value: m => m.group },
      { header: 'Points', width: 8, kind: 'num', value: m => pointsFor(s, m.key) },
      { header: 'Cap / booking / day', width: 12, value: m => (m.capPerBooking ? m.capPerBooking : 'none') },
      { header: 'Where it comes from', width: 70, wrap: true, value: m => METRIC[m.key].source },
    ],
  }, generated)

  const buffer = await workbookBuffer(wb)
  const filename = `team-performance-${rep.window.fromDate}${rep.window.days > 1 ? `_to_${rep.window.toDate}` : ''}.xlsx`
  return { buffer, filename }
}
