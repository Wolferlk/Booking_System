/**
 * AI messages · AI calls · AI mails — the daily Operations report's "what the
 * system said to people yesterday" section.
 *
 * Each channel is read from the model its own page already uses, so the mail
 * quotes the figures the desk sees on that page for the same day:
 *
 *   • WhatsApp — `buildMessagesBoard()`, the AI Messages page (sent → delivered
 *     → seen → replied, failures and their reasons, by category).
 *   • AI calls — `collectCallReport()`, the AI Call Report page (assigned /
 *     answered / missed by phase, good / warning / bad, issues raised).
 *   • Mails    — the Mail Box thread store behind the AI Mails page (threads
 *     with activity, mails out, replies in, still waiting on us).
 *
 * Read-only: SELECTs only, nothing is sent or written. Every channel degrades
 * on its own — one that cannot be read is marked unavailable and the other two
 * still print. Never throws.
 */
import { prisma } from '@/lib/prisma'
import { buildMessagesBoard } from '@/lib/ai-messages/server'
import { CATEGORY_META, CATEGORY_ORDER, type CategoryKey, type MsgStatus } from '@/lib/ai-messages/shared'
import { collectCallReport, PHASE_LABEL, CALL_PHASES, type CallIssue, type CallPhase } from '@/lib/te/call-report-data'
import { classifySource, deriveState, SOURCE_META, SOURCE_ORDER, type MailSource } from '@/lib/ai-mails/shared'
import { detectCountryFromRef } from '@/lib/country-detection'
import { inSelectedCountries, resolveCountry } from './booking-lines'
import type { ReportWindow } from './report-window'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AiMessagesBlock {
  available: boolean
  error: string | null
  total: number
  /** total − scheduled − held: the messages WhatsApp was actually asked to deliver. */
  attempted: number
  /** Reached the phone, seen included. */
  delivered: number
  seen: number
  sent: number
  scheduled: number
  failed: number
  retried: number
  replied: number
  deliveryRate: number
  seenRate: number
  replyRate: number
  chats: number
  bookings: number
  automatic: number
  desk: number
  tests: number
  truncated: boolean
  byCategory: { key: CategoryKey; label: string; emoji: string; total: number; delivered: number; failed: number; deliveryRate: number }[]
  failReasons: { code: number | null; reason: string; count: number }[]
}

export interface AiCallsBlock {
  available: boolean
  error: string | null
  source: 'database' | 'api' | null
  warnings: string[]
  bookings: number
  assigned: number
  done: number
  pending: number
  missed: number
  skipped: number
  completionRate: number
  verdicts: { good: number; warning: number; bad: number }
  openAlerts: number
  byPhase: { phase: CallPhase; label: string; assigned: number; done: number; missed: number; pending: number }[]
  /** Calls that went badly or raised an alert, worst first. */
  issues: CallIssue[]
}

export interface AiMailsBlock {
  available: boolean
  error: string | null
  /** Threads with any mail in the window. */
  conversations: number
  newThreads: number
  sentOut: number
  repliesIn: number
  failed: number
  /** Of the threads active in the window: they wrote last and nobody answered. */
  needsReply: number
  unread: number
  truncated: boolean
  bySource: { key: MailSource; label: string; threads: number; sentOut: number; repliesIn: number; needsReply: number }[]
}

export interface AiCommsSection {
  messages: AiMessagesBlock
  calls: AiCallsBlock
  mails: AiMailsBlock
}

const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0)
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Country a booking ref belongs to, for a country-scoped report. */
const refCountry = (ref: string | null | undefined) => (ref ? detectCountryFromRef(ref) ?? 'UNASSIGNED' : 'UNASSIGNED')

// ─── WhatsApp (AI Messages) ──────────────────────────────────────────────────

const NO_MESSAGES: AiMessagesBlock = {
  available: false, error: null, total: 0, attempted: 0, delivered: 0, seen: 0, sent: 0, scheduled: 0,
  failed: 0, retried: 0, replied: 0, deliveryRate: 0, seenRate: 0, replyRate: 0, chats: 0, bookings: 0,
  automatic: 0, desk: 0, tests: 0, truncated: false, byCategory: [], failReasons: [],
}

async function collectMessages(w: ReportWindow, countries: string[]): Promise<AiMessagesBlock> {
  try {
    // An all-countries role: the report applies its own country selection below.
    const board = await buildMessagesBoard({ from: w.fromDate, to: w.toDate, tz: w.timezone, role: 'ULTRA_SUPER_ADMIN' })
    if ('error' in board) return { ...NO_MESSAGES, error: board.error }

    const msgs = countries.length
      ? board.messages.filter(m => inSelectedCountries(resolveCountry(m.country, m.bookingRef, null), countries))
      : board.messages

    const status = (s: MsgStatus) => msgs.filter(m => m.status === s).length
    const seen = status('read')
    const delivered = seen + status('delivered')
    const scheduled = status('scheduled')
    const attempted = msgs.length - scheduled - status('held')
    const replied = msgs.filter(m => m.repliedAt).length
    const automatic = msgs.filter(m => CATEGORY_META[m.category].auto).length

    const byCategory = CATEGORY_ORDER
      .map(key => {
        const rows = msgs.filter(m => m.category === key)
        const ok = rows.filter(m => m.status === 'read' || m.status === 'delivered').length
        const tried = rows.filter(m => m.status !== 'scheduled' && m.status !== 'held').length
        return {
          key,
          label: CATEGORY_META[key].label,
          emoji: CATEGORY_META[key].emoji,
          total: rows.length,
          delivered: ok,
          failed: rows.filter(m => m.status === 'failed').length,
          deliveryRate: pct(ok, tried),
        }
      })
      .filter(c => c.total > 0)
      .sort((a, b) => b.total - a.total)

    const reasons = new Map<string, { code: number | null; reason: string; count: number }>()
    for (const m of msgs) {
      if (m.status !== 'failed' || !m.failure) continue
      const key = `${m.failure.code ?? ''}|${m.failure.reason}`
      const r = reasons.get(key) ?? { code: m.failure.code, reason: m.failure.reason, count: 0 }
      r.count++
      reasons.set(key, r)
    }

    return {
      available: true,
      error: null,
      total: msgs.length,
      attempted,
      delivered,
      seen,
      sent: status('sent'),
      scheduled,
      failed: status('failed'),
      retried: status('retried'),
      replied,
      deliveryRate: pct(delivered, attempted),
      seenRate: pct(seen, delivered),
      replyRate: pct(replied, attempted),
      chats: new Set(msgs.map(m => m.phone)).size,
      bookings: new Set(msgs.map(m => m.bookingRef).filter(Boolean)).size,
      automatic,
      desk: msgs.length - automatic,
      tests: msgs.filter(m => m.isTest).length,
      truncated: board.truncated,
      byCategory,
      failReasons: Array.from(reasons.values()).sort((a, b) => b.count - a.count),
    }
  } catch (err) {
    console.warn('[Reports] AI messages unavailable:', errText(err))
    return { ...NO_MESSAGES, error: 'WhatsApp messages could not be read.' }
  }
}

// ─── AI calls (AI Call Report) ───────────────────────────────────────────────

const NO_CALLS: AiCallsBlock = {
  available: false, error: null, source: null, warnings: [], bookings: 0, assigned: 0, done: 0, pending: 0,
  missed: 0, skipped: 0, completionRate: 0, verdicts: { good: 0, warning: 0, bad: 0 }, openAlerts: 0,
  byPhase: [], issues: [],
}

async function collectCalls(w: ReportWindow, countries: string[]): Promise<AiCallsBlock> {
  try {
    const r = await collectCallReport({ scope: 'range', from: w.fromDate, to: w.toDate, timezone: w.timezone })
    const inScope = (ref: string) => !countries.length || inSelectedCountries(refCountry(ref), countries)
    const rows = r.rows.filter(x => inScope(x.bookingRef))

    const sum = (pick: (c: (typeof rows)[number]['counts']) => number, phase?: CallPhase) =>
      rows.reduce((n, x) => n + pick(phase ? x.byPhase[phase] : x.counts), 0)

    const assigned = sum(c => c.assigned)
    const done = sum(c => c.done)
    const level = { bad: 0, warning: 1 }

    return {
      available: true,
      error: null,
      source: r.source,
      warnings: r.warnings,
      bookings: rows.filter(x => x.counts.assigned > 0 || x.counts.done > 0).length,
      assigned,
      done,
      pending: sum(c => c.pending),
      missed: sum(c => c.missed),
      skipped: sum(c => c.skipped),
      completionRate: pct(done, assigned),
      verdicts: {
        good: rows.reduce((n, x) => n + x.feedback.good, 0),
        warning: rows.reduce((n, x) => n + x.feedback.warning, 0),
        bad: rows.reduce((n, x) => n + x.feedback.bad, 0),
      },
      openAlerts: rows.reduce((n, x) => n + x.urgent.open, 0),
      byPhase: CALL_PHASES.map(phase => ({
        phase,
        label: PHASE_LABEL[phase],
        assigned: sum(c => c.assigned, phase),
        done: sum(c => c.done, phase),
        missed: sum(c => c.missed, phase),
        pending: sum(c => c.pending, phase),
      })),
      issues: r.insights.issues
        .filter(i => inScope(i.bookingRef))
        .sort((a, b) => level[a.level] - level[b.level] || (b.at ?? '').localeCompare(a.at ?? '')),
    }
  } catch (err) {
    console.warn('[Reports] AI calls unavailable:', errText(err))
    return { ...NO_CALLS, error: 'The AI call service could not be read.' }
  }
}

// ─── Mails (AI Mails / Mail Box threads) ─────────────────────────────────────

const MAIL_THREAD_CAP = 3000

const NO_MAILS: AiMailsBlock = {
  available: false, error: null, conversations: 0, newThreads: 0, sentOut: 0, repliesIn: 0, failed: 0,
  needsReply: 0, unread: 0, truncated: false, bySource: [],
}

async function collectMails(w: ReportWindow, countries: string[]): Promise<AiMailsBlock> {
  try {
    const raw = await prisma.mailThread.findMany({
      // Same "activity in the window" rule as the AI Mails page.
      where: { lastMessageAt: { gte: w.start }, createdAt: { lt: w.end } },
      orderBy: { lastMessageAt: 'desc' },
      take: MAIL_THREAD_CAP + 1,
      select: {
        id: true, bookingRef: true, subject: true, status: true, replyCount: true, unreadReplies: true,
        createdAt: true, sentByName: true, sentByEmail: true, operationCountry: true, templateId: true, agentId: true,
      },
    })
    const truncated = raw.length > MAIL_THREAD_CAP
    const threads = raw.slice(0, MAIL_THREAD_CAP).filter(t =>
      !countries.length || inSelectedCountries(resolveCountry(t.operationCountry, t.bookingRef, null), countries))

    // Light per-message metadata (no bodies), read by thread id — the indexed path.
    const ids = threads.map(t => t.id)
    const metas: { threadId: string; direction: string; sentAt: Date }[] = []
    for (let i = 0; i < ids.length; i += 1000) {
      metas.push(...await prisma.mailThreadMessage.findMany({
        where: { threadId: { in: ids.slice(i, i + 1000) } },
        select: { threadId: true, direction: true, sentAt: true },
      }))
    }

    const out = new Map<string, number>()
    const inn = new Map<string, number>()
    const lastDir = new Map<string, { at: number; dir: 'IN' | 'OUT' }>()
    for (const m of metas) {
      const dir = m.direction === 'IN' ? 'IN' : 'OUT'
      const t = m.sentAt.getTime()
      const cur = lastDir.get(m.threadId)
      if (!cur || t > cur.at) lastDir.set(m.threadId, { at: t, dir })
      if (m.sentAt < w.start || m.sentAt >= w.end) continue
      const bucket = dir === 'IN' ? inn : out
      bucket.set(m.threadId, (bucket.get(m.threadId) ?? 0) + 1)
    }

    // A thread counts toward the window only when one of its mails falls inside it.
    const active = threads.filter(t => out.has(t.id) || inn.has(t.id) || (t.createdAt >= w.start && t.createdAt < w.end))
    const rows = active.map(t => ({
      t,
      source: classifySource(t),
      state: deriveState(t, lastDir.get(t.id)?.dir ?? null),
      out: out.get(t.id) ?? 0,
      in: inn.get(t.id) ?? 0,
    }))

    return {
      available: true,
      error: null,
      conversations: rows.length,
      newThreads: rows.filter(r => r.t.createdAt >= w.start && r.t.createdAt < w.end).length,
      sentOut: rows.reduce((n, r) => n + r.out, 0),
      repliesIn: rows.reduce((n, r) => n + r.in, 0),
      failed: rows.filter(r => r.state === 'failed').length,
      needsReply: rows.filter(r => r.state === 'awaiting').length,
      unread: rows.filter(r => r.state === 'unread').length,
      truncated,
      bySource: SOURCE_ORDER
        .map(key => {
          const list = rows.filter(r => r.source === key)
          return {
            key,
            label: SOURCE_META[key].label,
            threads: list.length,
            sentOut: list.reduce((n, r) => n + r.out, 0),
            repliesIn: list.reduce((n, r) => n + r.in, 0),
            needsReply: list.filter(r => r.state === 'awaiting' || r.state === 'unread').length,
          }
        })
        .filter(s => s.threads > 0),
    }
  } catch (err) {
    console.warn('[Reports] AI mails unavailable:', errText(err))
    return { ...NO_MAILS, error: 'The mail thread store could not be read.' }
  }
}

// ─── Entry point ─────────────────────────────────────────────────────────────

export async function collectAiComms(w: ReportWindow, countries: string[]): Promise<AiCommsSection> {
  const [messages, calls, mails] = await Promise.all([
    collectMessages(w, countries),
    collectCalls(w, countries),
    collectMails(w, countries),
  ])
  return { messages, calls, mails }
}
