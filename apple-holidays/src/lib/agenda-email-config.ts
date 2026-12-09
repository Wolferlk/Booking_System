/**
 * Agenda email — who gets a copy (CC) when the agenda / movement chart is emailed.
 *
 * Settings → Agenda Email writes one `system_settings` row (AGENDA_EMAIL_CONFIG_KEY):
 *
 *   defaultCc       addresses copied on every agenda email (e.g. the ops inbox)
 *   ccFileHandler   also copy the booking's file handler (default ON)
 *   handlers        file-handler directory: name + spelling variants → email.
 *                   Booking.fileHandler is free text from the TC ("Esther R",
 *                   "R. Esther", "ESTHER"…), so the desk maps each spelling once.
 *
 * A name not in the directory falls back to an exact (normalised) name match on
 * the File Handler portal accounts, then on staff users.
 *
 * The send modal pre-fills its CC chips from agendaEmailDefaults(); the desk can
 * remove or add any before sending. A caller that sends no CC list at all (the
 * WhatsApp inbox's trip send) gets the same defaults applied server-side.
 */
import { prisma } from '@/lib/prisma'
import { isPlaceholderFileHandler } from '@/lib/file-handler-placeholder'

export const AGENDA_EMAIL_CONFIG_KEY = 'agenda_email_config'

export interface FileHandlerEmail {
  name: string
  aliases: string[]
  email: string
}

export interface AgendaEmailConfig {
  defaultCc: string[]
  ccFileHandler: boolean
  handlers: FileHandlerEmail[]
}

export const DEFAULT_AGENDA_EMAIL_CONFIG: AgendaEmailConfig = { defaultCc: [], ccFileHandler: true, handlers: [] }

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/

export function isEmail(v: string): boolean {
  return EMAIL_RE.test(v.trim())
}

/** Valid, de-duplicated (case-insensitive) addresses from a list or "a@x; b@y" text. */
export function cleanEmails(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,;\s]+/) : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const v of list) {
    const e = String(v ?? '').trim().replace(/^mailto:/i, '')
    if (!isEmail(e) || seen.has(e.toLowerCase())) continue
    seen.add(e.toLowerCase())
    out.push(e)
  }
  return out
}

/** Name comparison key: "Ms. R. Esther" / "esther r" / "ESTHER" → letters only, sorted words. */
export function handlerKey(name: string | null | undefined): string {
  return (name ?? '')
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|miss|dr)\b\.?/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1)       // drop initials: "R. Esther" ≈ "Esther R" ≈ "Esther"
    .sort()
    .join(' ')
}

export function parseAgendaEmailConfig(raw: string | null | undefined): AgendaEmailConfig {
  if (!raw) return { ...DEFAULT_AGENDA_EMAIL_CONFIG }
  try {
    const j = JSON.parse(raw) as Partial<AgendaEmailConfig>
    return {
      defaultCc: cleanEmails(j.defaultCc),
      ccFileHandler: j.ccFileHandler !== false,
      handlers: (Array.isArray(j.handlers) ? j.handlers : [])
        .map(h => ({
          name: String(h?.name ?? '').trim().slice(0, 120),
          aliases: (Array.isArray(h?.aliases) ? h.aliases : [])
            .map(a => String(a ?? '').trim().slice(0, 120)).filter(Boolean),
          email: String(h?.email ?? '').trim(),
        }))
        .filter(h => h.name && isEmail(h.email)),
    }
  } catch {
    return { ...DEFAULT_AGENDA_EMAIL_CONFIG }
  }
}

export async function getAgendaEmailConfig(): Promise<AgendaEmailConfig> {
  const row = await prisma.systemSetting.findUnique({ where: { key: AGENDA_EMAIL_CONFIG_KEY } }).catch(() => null)
  return parseAgendaEmailConfig(row?.value)
}

export async function saveAgendaEmailConfig(cfg: AgendaEmailConfig): Promise<AgendaEmailConfig> {
  const clean = parseAgendaEmailConfig(JSON.stringify(cfg))
  const value = JSON.stringify(clean)
  await prisma.systemSetting.upsert({
    where: { key: AGENDA_EMAIL_CONFIG_KEY }, update: { value }, create: { key: AGENDA_EMAIL_CONFIG_KEY, value },
  })
  return clean
}

export type HandlerEmailSource = 'directory' | 'portal' | 'staff'

/** The file handler's email for a booking's free-text fileHandler, or null. */
export async function resolveFileHandlerEmail(
  name: string | null | undefined,
  cfg?: AgendaEmailConfig,
): Promise<{ email: string; source: HandlerEmailSource } | null> {
  const key = handlerKey(name)
  if (!key || isPlaceholderFileHandler(name ?? '')) return null
  const config = cfg ?? await getAgendaEmailConfig()

  const hit = config.handlers.find(h => [h.name, ...h.aliases].some(n => handlerKey(n) === key))
  if (hit) return { email: hit.email, source: 'directory' }

  const portal = await prisma.fileHandler.findMany({ select: { name: true, email: true, isActive: true } }).catch(() => [])
  const p = portal.find(r => r.isActive && handlerKey(r.name) === key && isEmail(r.email))
  if (p) return { email: p.email, source: 'portal' }

  const staff = await prisma.user.findMany({ select: { name: true, email: true, isActive: true } }).catch(() => [])
  const s = staff.find(r => r.isActive !== false && handlerKey(r.name) === key && isEmail(r.email))
  if (s) return { email: s.email, source: 'staff' }
  return null
}

export interface AgendaEmailDefaults {
  to: string | null
  cc: string[]
  fileHandler: { name: string; email: string | null; source: HandlerEmailSource | null } | null
  ccFileHandler: boolean
}

/** What the send modal starts with for one booking. */
export async function agendaEmailDefaults(booking: { contactEmail: string | null; fileHandler: string | null }): Promise<AgendaEmailDefaults> {
  const cfg = await getAgendaEmailConfig()
  const name = (booking.fileHandler ?? '').trim()
  const fh = name && !isPlaceholderFileHandler(name) ? await resolveFileHandlerEmail(name, cfg).catch(() => null) : null
  const to = cleanEmails(booking.contactEmail)[0] ?? null
  const cc = cleanEmails([...cfg.defaultCc, ...(cfg.ccFileHandler && fh ? [fh.email] : [])])
    .filter(e => e.toLowerCase() !== to?.toLowerCase())
  return {
    to,
    cc,
    fileHandler: name ? { name, email: fh?.email ?? null, source: fh?.source ?? null } : null,
    ccFileHandler: cfg.ccFileHandler,
  }
}
