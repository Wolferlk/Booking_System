/**
 * Who a missing-details mail goes to.
 *
 *   To  — every guest address on the booking + the agent's address (the
 *         booking's own, else the agent directory's primary)
 *   CC  — the Settings list (Travel Experience team …), the file handler and the
 *         directory's extra addresses for the agent, each switchable
 *
 * Our own mailbox is never a recipient: replies come back to it anyway.
 */
import { matchAgentForBooking, agentAddresses } from '@/lib/mailbox/resolve'
import { mailboxSenderAddress, normaliseAddresses } from '@/lib/mailbox/send'
import { getAgendaEmailConfig, resolveFileHandlerEmail } from '@/lib/agenda-email-config'
import { FALLBACK_AGENT_EMAIL } from '@/lib/send-mail'
import { emailsIn, type MissingDetailsConfig } from './shared'

export interface MdRecipients {
  to: string[]
  cc: string[]
  guestTo: string[]
  agentTo: string[]
  fileHandlerCc: string | null
  directoryCc: string[]
  settingsCc: string[]
}

export async function resolveMdRecipients(
  b: { agent: string | null; agentEmail: string | null; contactEmail: string | null; fileHandler: string | null },
  cfg: MissingDetailsConfig,
): Promise<MdRecipients> {
  const own = new Set([mailboxSenderAddress().toLowerCase(), FALLBACK_AGENT_EMAIL.toLowerCase()])
  const notOurs = (list: string[]) => list.filter(a => !own.has(a.toLowerCase()))

  const guestTo = cfg.emailToGuest ? notOurs(emailsIn(b.contactEmail)) : []

  let agentTo: string[] = []
  let directoryCc: string[] = []
  if (cfg.emailToAgent || cfg.ccAgentDirectory) {
    const bookingAgent = emailsIn(b.agentEmail)
    let dir = { to: [] as string[], cc: [] as string[] }
    try {
      const m = await matchAgentForBooking({ agent: b.agent, agentEmail: bookingAgent[0] ?? null })
      if (m.agent && m.reason !== 'partial') dir = agentAddresses(m.agent)
    } catch { /* directory is optional */ }
    if (cfg.emailToAgent) agentTo = notOurs(bookingAgent.length ? bookingAgent : dir.to.slice(0, 1))
    if (cfg.ccAgentDirectory) directoryCc = notOurs([...(bookingAgent.length ? dir.to : dir.to.slice(1)), ...dir.cc])
  }

  let fileHandlerCc: string | null = null
  if (cfg.ccFileHandler && b.fileHandler) {
    const conf = await getAgendaEmailConfig().catch(() => undefined)
    const r = await resolveFileHandlerEmail(b.fileHandler, conf).catch(() => null)
    fileHandlerCc = r?.email ?? null
  }

  const to = normaliseAddresses([...guestTo, ...agentTo])
  const toKeys = new Set(to.map(a => a.toLowerCase()))
  const cc = normaliseAddresses([...cfg.cc, ...(fileHandlerCc ? [fileHandlerCc] : []), ...directoryCc])
    .filter(a => !toKeys.has(a.toLowerCase()) && !own.has(a.toLowerCase()))

  return { to, cc, guestTo, agentTo, fileHandlerCc, directoryCc, settingsCc: cfg.cc }
}
