/**
 * Staff Notes — server side. Sticky notes one staff member leaves for one or
 * more others (or for themselves), with an expiry ("fades in", default 2 days)
 * and optional reminders per recipient.
 *
 * Raw SQL on purpose: the tables are created by
 * prisma/sql/2026-12-03-staff-notes.sql and this must keep working (and the
 * header must keep loading) on a server whose Prisma client was generated
 * before the tables existed, or before the SQL was applied. Every caller
 * checks `isMissingNotesTable()` and degrades to "not set up yet".
 *
 * Every write here touches only staff_notes / staff_note_recipients, always by
 * primary key or (noteId, userId). Deletes are soft (deletedAt / hiddenAt).
 */
import { Prisma } from '@prisma/client'
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'
import {
  NOTE_BODY_MAX, NOTE_COLORS, NOTE_MAX_RECIPIENTS, NOTE_PRIORITIES, NOTE_REACTIONS, NOTE_TITLE_MAX,
  type NoteBox, type NoteColor, type NotePerson, type NotePriority, type NoteRecipientView,
  type NotesSummary, type NoteView,
} from './note-types'

export const NOTES_NOT_INSTALLED =
  'Notes are not set up on this database yet — run prisma/sql/apply-staff-notes.sh.'

export class NoteError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

export function isMissingNotesTable(err: unknown): boolean {
  const e = err as { code?: string; message?: string; meta?: { code?: string } }
  return e?.code === 'P2021' || e?.meta?.code === '1146'
    || /staff_note(s|_recipients).*(doesn'?t exist|does not exist)|1146/i.test(e?.message ?? '')
}

export interface Viewer { id: string; name: string }

// ── Row shapes ───────────────────────────────────────────────────────────────
interface NoteRow {
  id: string
  authorId: string
  authorName: string
  title: string | null
  body: string
  color: string
  priority: string
  bookingRef: string | null
  expiresAt: Date | null
  deletedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

interface RecipientRow {
  noteId: string
  userId: string
  userName: string
  readAt: Date | null
  doneAt: Date | null
  pinnedAt: Date | null
  hiddenAt: Date | null
  reaction: string | null
  remindAt: Date | null
  reminderFiredAt: Date | null
  reminderSetByName: string | null
}

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null)
const YEAR_MS = 366 * 24 * 60 * 60 * 1000

function toRecipient(r: RecipientRow): NoteRecipientView {
  return {
    userId: r.userId,
    userName: r.userName,
    readAt: iso(r.readAt),
    doneAt: iso(r.doneAt),
    reaction: r.reaction,
    remindAt: iso(r.remindAt),
    reminderFiredAt: iso(r.reminderFiredAt),
    reminderSetByName: r.reminderSetByName,
  }
}

function toView(n: NoteRow, recipients: RecipientRow[], viewer: Viewer, now: Date): NoteView {
  const mine = recipients.find(r => r.userId === viewer.id) ?? null
  return {
    id: n.id,
    title: n.title,
    body: n.body,
    color: (NOTE_COLORS as string[]).includes(n.color) ? (n.color as NoteColor) : 'amber',
    priority: (NOTE_PRIORITIES as string[]).includes(n.priority) ? (n.priority as NotePriority) : 'NORMAL',
    bookingRef: n.bookingRef,
    authorId: n.authorId,
    authorName: n.authorName,
    createdAt: iso(n.createdAt)!,
    updatedAt: iso(n.updatedAt)!,
    expiresAt: iso(n.expiresAt),
    expired: !!n.expiresAt && new Date(n.expiresAt).getTime() <= now.getTime(),
    isAuthor: n.authorId === viewer.id,
    me: mine ? { ...toRecipient(mine), pinnedAt: iso(mine.pinnedAt) } : null,
    // The author sees everyone; a recipient sees the list too (who else has it),
    // which is what makes "seen by" / "done by" useful on a shared note.
    recipients: recipients.map(toRecipient),
  }
}

async function loadNotesByIds(ids: string[]): Promise<NoteRow[]> {
  if (!ids.length) return []
  return prisma.$queryRaw<NoteRow[]>`
    SELECT id, authorId, authorName, title, body, color, priority, bookingRef,
           expiresAt, deletedAt, createdAt, updatedAt
      FROM staff_notes
     WHERE id IN (${Prisma.join(ids)})`
}

async function loadRecipients(noteIds: string[]): Promise<Map<string, RecipientRow[]>> {
  const map = new Map<string, RecipientRow[]>()
  if (!noteIds.length) return map
  const rows = await prisma.$queryRaw<RecipientRow[]>`
    SELECT noteId, userId, userName, readAt, doneAt, pinnedAt, hiddenAt, reaction,
           remindAt, reminderFiredAt, reminderSetByName
      FROM staff_note_recipients
     WHERE noteId IN (${Prisma.join(noteIds)})
     ORDER BY userName`
  for (const r of rows) {
    const list = map.get(r.noteId) ?? []
    list.push(r)
    map.set(r.noteId, list)
  }
  return map
}

async function buildViews(ids: string[], viewer: Viewer): Promise<NoteView[]> {
  const now = new Date()
  const [notes, recips] = await Promise.all([loadNotesByIds(ids), loadRecipients(ids)])
  const byId = new Map(notes.map(n => [n.id, n]))
  // keep the caller's order
  return ids.flatMap(id => {
    const n = byId.get(id)
    return n ? [toView(n, recips.get(id) ?? [], viewer, now)] : []
  })
}

// ── Reads ────────────────────────────────────────────────────────────────────

export async function listNotes(viewer: Viewer, box: NoteBox): Promise<NoteView[]> {
  const now = new Date()
  if (box === 'sent') {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM staff_notes
       WHERE authorId = ${viewer.id} AND deletedAt IS NULL
       ORDER BY createdAt DESC
       LIMIT 200`
    return buildViews(rows.map(r => r.id), viewer)
  }

  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT n.id
      FROM staff_note_recipients r
      JOIN staff_notes n ON n.id = r.noteId
     WHERE r.userId = ${viewer.id}
       AND r.hiddenAt IS NULL
       AND n.deletedAt IS NULL
       AND (n.expiresAt IS NULL OR n.expiresAt > ${now})
     ORDER BY n.createdAt DESC
     LIMIT 200`
  const views = await buildViews(rows.map(r => r.id), viewer)
  // pinned → still to do → newest
  const rank = (v: NoteView) => (v.me?.pinnedAt ? 0 : 2) + (v.me?.doneAt ? 1 : 0)
  return views.sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt))
}

export async function notesSummary(viewer: Viewer): Promise<NotesSummary> {
  const now = new Date()
  const [unreadRows, dueRows, latestRows] = await Promise.all([
    prisma.$queryRaw<{ c: bigint | number }[]>`
      SELECT COUNT(*) AS c
        FROM staff_note_recipients r
        JOIN staff_notes n ON n.id = r.noteId
       WHERE r.userId = ${viewer.id} AND r.readAt IS NULL AND r.hiddenAt IS NULL
         AND n.deletedAt IS NULL
         AND (n.expiresAt IS NULL OR n.expiresAt > ${now})`,
    // A reminder is an explicit ask, so it still fires on a note that has
    // faded in the meantime — only a hidden or deleted note silences it.
    prisma.$queryRaw<{ id: string }[]>`
      SELECT n.id
        FROM staff_note_recipients r
        JOIN staff_notes n ON n.id = r.noteId
       WHERE r.userId = ${viewer.id}
         AND r.remindAt IS NOT NULL AND r.remindAt <= ${now}
         AND r.reminderFiredAt IS NULL AND r.hiddenAt IS NULL
         AND n.deletedAt IS NULL
       ORDER BY r.remindAt ASC
       LIMIT 10`,
    prisma.$queryRaw<{ id: string }[]>`
      SELECT n.id
        FROM staff_note_recipients r
        JOIN staff_notes n ON n.id = r.noteId
       WHERE r.userId = ${viewer.id} AND r.readAt IS NULL AND r.hiddenAt IS NULL
         AND n.deletedAt IS NULL
         AND (n.expiresAt IS NULL OR n.expiresAt > ${now})
       ORDER BY n.createdAt DESC
       LIMIT 5`,
  ])
  const ids = Array.from(new Set([...dueRows, ...latestRows].map(r => r.id)))
  const views = new Map((await buildViews(ids, viewer)).map(v => [v.id, v]))
  return {
    ready: true,
    unread: Number(unreadRows[0]?.c ?? 0),
    dueReminders: dueRows.flatMap(r => views.get(r.id) ?? []),
    latestUnread: latestRows.flatMap(r => views.get(r.id) ?? []),
  }
}

export async function listNotePeople(): Promise<NotePerson[]> {
  const users = await prisma.user.findMany({
    where: { isActive: true, role: { not: 'CLIENT' } },
    select: { id: true, name: true, role: true, country: true },
    orderBy: { name: 'asc' },
  })
  return users.map(u => ({ id: u.id, name: u.name, role: u.role, country: u.country }))
}

// ── Validation helpers ───────────────────────────────────────────────────────

function cleanText(v: unknown, max: number, field: string, required: boolean): string | null {
  const s = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : ''
  if (!s) {
    if (required) throw new NoteError(`${field} is required`)
    return null
  }
  if (s.length > max) throw new NoteError(`${field} is too long (max ${max} characters)`)
  return s
}

function parseColor(v: unknown): NoteColor {
  return (NOTE_COLORS as string[]).includes(String(v)) ? (v as NoteColor) : 'amber'
}

function parsePriority(v: unknown): NotePriority {
  return (NOTE_PRIORITIES as string[]).includes(String(v)) ? (v as NotePriority) : 'NORMAL'
}

function parseBookingRef(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : ''
  if (!s) return null
  if (!/^[A-Z0-9][A-Z0-9_\-/]{1,63}$/.test(s)) throw new NoteError('Booking reference looks wrong')
  return s
}

/** null/undefined/'' → null; otherwise a future date within a year. */
function parseFutureDate(v: unknown, field: string, now: Date, graceMs = 60_000): Date | null {
  if (v == null || v === '') return null
  const d = new Date(String(v))
  if (Number.isNaN(d.getTime())) throw new NoteError(`${field} is not a valid date`)
  if (d.getTime() < now.getTime() - graceMs) throw new NoteError(`${field} must be in the future`)
  if (d.getTime() > now.getTime() + YEAR_MS) throw new NoteError(`${field} is more than a year away`)
  return d
}

function uniqIds(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return Array.from(new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 191)))
}

async function resolvePeople(ids: string[]): Promise<{ id: string; name: string }[]> {
  if (!ids.length) return []
  const users = await prisma.user.findMany({
    where: { id: { in: ids }, isActive: true, role: { not: 'CLIENT' } },
    select: { id: true, name: true },
  })
  if (users.length !== ids.length) throw new NoteError('Some of the people picked could not be found (inactive or removed)')
  return users
}

// ── Writes ───────────────────────────────────────────────────────────────────

export interface CreateNoteInput {
  title?: unknown
  body?: unknown
  color?: unknown
  priority?: unknown
  bookingRef?: unknown
  recipientIds?: unknown
  /** ISO string, or null for "never fades". Omitted → default 2 days is applied by the client. */
  expiresAt?: unknown
  reminder?: { at?: unknown; userIds?: unknown } | null
}

export async function createNote(author: Viewer, input: CreateNoteInput): Promise<NoteView> {
  const now = new Date()
  const body = cleanText(input.body, NOTE_BODY_MAX, 'Note', true)!
  const title = cleanText(input.title, NOTE_TITLE_MAX, 'Title', false)
  const color = parseColor(input.color)
  const priority = parsePriority(input.priority)
  const bookingRef = parseBookingRef(input.bookingRef)
  const expiresAt = parseFutureDate(input.expiresAt, 'Fade time', now)

  const recipientIds = uniqIds(input.recipientIds)
  if (!recipientIds.length) throw new NoteError('Pick at least one person (you can pick yourself)')
  if (recipientIds.length > NOTE_MAX_RECIPIENTS) throw new NoteError(`A note can go to at most ${NOTE_MAX_RECIPIENTS} people`)
  const people = await resolvePeople(recipientIds)

  let remindAt: Date | null = null
  let remindIds = new Set<string>()
  if (input.reminder) {
    remindAt = parseFutureDate(input.reminder.at, 'Reminder time', now)
    if (remindAt) {
      const picked = uniqIds(input.reminder.userIds).filter(id => recipientIds.includes(id))
      remindIds = new Set(picked.length ? picked : recipientIds)
    }
  }

  const id = randomUUID()
  const rows = people.map(p => Prisma.sql`(
    ${randomUUID()}, ${id}, ${p.id}, ${p.name},
    ${p.id === author.id ? now : null},
    ${remindIds.has(p.id) ? remindAt : null},
    ${remindIds.has(p.id) ? author.name : null},
    ${now}, ${now}
  )`)

  await prisma.$transaction([
    prisma.$executeRaw`
      INSERT INTO staff_notes (id, authorId, authorName, title, body, color, priority, bookingRef, expiresAt, createdAt, updatedAt)
      VALUES (${id}, ${author.id}, ${author.name}, ${title}, ${body}, ${color}, ${priority}, ${bookingRef}, ${expiresAt}, ${now}, ${now})`,
    prisma.$executeRaw`
      INSERT INTO staff_note_recipients
        (id, noteId, userId, userName, readAt, remindAt, reminderSetByName, createdAt, updatedAt)
      VALUES ${Prisma.join(rows)}`,
  ])

  const [view] = await buildViews([id], author)
  return view
}

export type NoteAction =
  | 'read' | 'unread' | 'done' | 'undone' | 'pin' | 'unpin' | 'react' | 'hide'
  | 'remind' | 'dismiss-reminder' | 'snooze'
  | 'extend' | 'edit' | 'delete' | 'add-people'

export const NOTE_ACTIONS: NoteAction[] = [
  'read', 'unread', 'done', 'undone', 'pin', 'unpin', 'react', 'hide',
  'remind', 'dismiss-reminder', 'snooze', 'extend', 'edit', 'delete', 'add-people',
]

export interface NoteActionInput {
  action: NoteAction
  reaction?: unknown
  at?: unknown
  minutes?: unknown
  userIds?: unknown
  expiresAt?: unknown
  title?: unknown
  body?: unknown
  color?: unknown
  priority?: unknown
  bookingRef?: unknown
}

/** Applies one action and returns the note as the viewer now sees it (null after delete/hide). */
export async function applyNoteAction(viewer: Viewer, noteId: string, input: NoteActionInput): Promise<NoteView | null> {
  const now = new Date()
  const [note] = await prisma.$queryRaw<NoteRow[]>`
    SELECT id, authorId, authorName, title, body, color, priority, bookingRef,
           expiresAt, deletedAt, createdAt, updatedAt
      FROM staff_notes WHERE id = ${noteId} AND deletedAt IS NULL LIMIT 1`
  if (!note) throw new NoteError('Note not found', 404)
  const isAuthor = note.authorId === viewer.id
  const [mine] = await prisma.$queryRaw<RecipientRow[]>`
    SELECT noteId, userId, userName, readAt, doneAt, pinnedAt, hiddenAt, reaction,
           remindAt, reminderFiredAt, reminderSetByName
      FROM staff_note_recipients WHERE noteId = ${noteId} AND userId = ${viewer.id} LIMIT 1`
  if (!isAuthor && !mine) throw new NoteError('Note not found', 404)

  const needMine = () => { if (!mine) throw new NoteError('This note was not sent to you') }
  const needAuthor = () => { if (!isAuthor) throw new NoteError('Only the person who wrote this note can do that', 403) }
  const touchNote = () => prisma.$executeRaw`UPDATE staff_notes SET updatedAt = ${now} WHERE id = ${noteId}`
  const setMine = (sql: Prisma.Sql) => prisma.$executeRaw`
    UPDATE staff_note_recipients SET ${sql}, updatedAt = ${now}
     WHERE noteId = ${noteId} AND userId = ${viewer.id}`

  switch (input.action) {
    case 'read':    needMine(); await setMine(Prisma.sql`readAt = COALESCE(readAt, ${now})`); break
    case 'unread':  needMine(); await setMine(Prisma.sql`readAt = NULL`); break
    case 'done':
      needMine()
      // Done also counts as read and settles a reminder that has not rung yet.
      await setMine(Prisma.sql`doneAt = ${now}, readAt = COALESCE(readAt, ${now}),
        reminderFiredAt = CASE WHEN remindAt IS NOT NULL AND reminderFiredAt IS NULL THEN ${now} ELSE reminderFiredAt END`)
      break
    case 'undone':  needMine(); await setMine(Prisma.sql`doneAt = NULL`); break
    case 'pin':     needMine(); await setMine(Prisma.sql`pinnedAt = ${now}`); break
    case 'unpin':   needMine(); await setMine(Prisma.sql`pinnedAt = NULL`); break
    case 'hide':    needMine(); await setMine(Prisma.sql`hiddenAt = ${now}, readAt = COALESCE(readAt, ${now})`); return null
    case 'react': {
      needMine()
      const r = input.reaction == null || input.reaction === '' ? null : String(input.reaction)
      if (r && !(NOTE_REACTIONS as readonly string[]).includes(r)) throw new NoteError('Unknown reaction')
      await setMine(Prisma.sql`reaction = ${r}, readAt = COALESCE(readAt, ${now})`)
      break
    }
    case 'dismiss-reminder':
      needMine()
      await setMine(Prisma.sql`reminderFiredAt = ${now}, readAt = COALESCE(readAt, ${now})`)
      break
    case 'snooze': {
      needMine()
      const minutes = Math.round(Number(input.minutes))
      const at = input.at != null && input.at !== ''
        ? parseFutureDate(input.at, 'Snooze time', now)
        : Number.isFinite(minutes) && minutes >= 1 && minutes <= 7 * 24 * 60
          ? new Date(now.getTime() + minutes * 60_000)
          : null
      if (!at) throw new NoteError('Pick when to be reminded again')
      await setMine(Prisma.sql`remindAt = ${at}, reminderFiredAt = NULL, reminderSetByName = ${viewer.name}, readAt = COALESCE(readAt, ${now})`)
      break
    }
    case 'remind': {
      const at = parseFutureDate(input.at, 'Reminder time', now)
      const requested = uniqIds(input.userIds)
      const targets = requested.length ? requested : [viewer.id]
      const onlyMe = targets.length === 1 && targets[0] === viewer.id
      if (onlyMe) needMine()
      else needAuthor()
      const result = await prisma.$executeRaw`
        UPDATE staff_note_recipients
           SET remindAt = ${at}, reminderFiredAt = NULL,
               reminderSetByName = ${at ? viewer.name : null}, updatedAt = ${now}
         WHERE noteId = ${noteId} AND userId IN (${Prisma.join(targets)})`
      if (!result) throw new NoteError('None of those people have this note')
      break
    }
    case 'extend': {
      needAuthor()
      const expiresAt = parseFutureDate(input.expiresAt, 'Fade time', now)
      await prisma.$executeRaw`UPDATE staff_notes SET expiresAt = ${expiresAt}, updatedAt = ${now} WHERE id = ${noteId}`
      break
    }
    case 'edit': {
      needAuthor()
      const body = cleanText(input.body, NOTE_BODY_MAX, 'Note', true)!
      const title = cleanText(input.title, NOTE_TITLE_MAX, 'Title', false)
      await prisma.$executeRaw`
        UPDATE staff_notes
           SET body = ${body}, title = ${title}, color = ${parseColor(input.color ?? note.color)},
               priority = ${parsePriority(input.priority ?? note.priority)},
               bookingRef = ${input.bookingRef === undefined ? note.bookingRef : parseBookingRef(input.bookingRef)},
               updatedAt = ${now}
         WHERE id = ${noteId}`
      break
    }
    case 'delete':
      needAuthor()
      await prisma.$executeRaw`UPDATE staff_notes SET deletedAt = ${now}, updatedAt = ${now} WHERE id = ${noteId}`
      return null
    case 'add-people': {
      needAuthor()
      const ids = uniqIds(input.userIds)
      if (!ids.length) throw new NoteError('Pick at least one person')
      const existing = await prisma.$queryRaw<{ userId: string }[]>`
        SELECT userId FROM staff_note_recipients WHERE noteId = ${noteId}`
      const have = new Set(existing.map(e => e.userId))
      const fresh = ids.filter(id => !have.has(id))
      if (have.size + fresh.length > NOTE_MAX_RECIPIENTS) throw new NoteError(`A note can go to at most ${NOTE_MAX_RECIPIENTS} people`)
      const people = await resolvePeople(fresh)
      if (people.length) {
        await prisma.$executeRaw`
          INSERT INTO staff_note_recipients (id, noteId, userId, userName, readAt, createdAt, updatedAt)
          VALUES ${Prisma.join(people.map(p => Prisma.sql`(${randomUUID()}, ${noteId}, ${p.id}, ${p.name}, ${p.id === viewer.id ? now : null}, ${now}, ${now})`))}`
        await touchNote()
      }
      break
    }
    default:
      throw new NoteError('Unknown action')
  }

  const [view] = await buildViews([noteId], viewer)
  return view ?? null
}
