/**
 * WhatsApp reply reconfirm — reading the guest's answer (client-safe, no I/O).
 *
 * Settings → "WhatsApp reply reconfirm" (default off): when the AI call could
 * not reconfirm, the final-agenda WhatsApp asks the guest to reply YES.
 *
 *   yes      a short, plain agreement ("Yes", "Ok", "Confirmed", "Yes thank
 *            you", 👍) → the case closes as WHATSAPP_REPLY;
 *   other    anything else (a change, a question, "yes but…", a photo, a
 *            reaction) → a person reads it (Needs attention + alert mail).
 *
 * Kept deliberately strict: a wrong "yes" would mark a tour reconfirmed that
 * still has an open question, a wrong "other" only costs one look by staff.
 */

/** Inbox stand-ins that are not the guest answering us (whatsapp-shared-inbox-sync.ts). */
const NOT_A_REPLY = new Set([
  '✅ Approved WhatsApp call request',
  '❌ Declined WhatsApp call request',
  '📞 Answered the WhatsApp call request',
  'ℹ️ WhatsApp account update',
])

export function isGuestReply(body: string | null | undefined): boolean {
  return !NOT_A_REPLY.has(String(body ?? '').trim())
}

/** Words that carry the "yes". At least one must be there. */
const YES_WORDS = new Set([
  'yes', 'yess', 'yesss', 'yeah', 'yea', 'yep', 'yup', 'ya', 'yah',
  'ok', 'okay', 'okey', 'okk', 'okie', 'k', 'kk',
  'sure', 'confirmed', 'confirm', 'reconfirmed', 'correct', 'perfect', 'noted', 'fine', 'good', 'great',
  'alright', 'agreed', 'agree', 'thanks', 'thank', 'thx', 'ty', 'haan', 'han', 'ji', 'done',
])

/** Filler that may sit next to the yes ("Yes sir, all good thank you"). */
const FILLER = new Set([
  'i', 'we', 'am', 'are', 'is', 'it', 'its', 'all', 'everything', 'looks', 'seems', 'that', 'this', 'the',
  'you', 'u', 'very', 'much', 'so', 'sir', 'madam', 'mam', 'maam', 'dear', 'team', 'and', 'details', 'agenda',
  'trip', 'tour', 'got', 'it', 'received', 'well', 'hi', 'hello', 'dear', 'please', 'pls', 'ok', 'from', 'my', 'our', 'side',
])

/** Any of these and it is not a plain yes. */
const DOUBT = /\b(no|not|nope|but|change|changed|wrong|cancel|cancelled|issue|problem|call|however|except|instead|update|missing|late|delay|delayed|when|where|what|why|how|which)\b|n't|\?/i

const YES_EMOJI_PARTS = ['\u{1F44D}', '\u{1F44C}', '\u2705', '\u2714', '\u2611', '\u{1F64F}', '\u{1F3FB}', '\u{1F3FC}', '\u{1F3FD}', '\u{1F3FE}', '\u{1F3FF}', '\u200d', '\ufe0f']
/** Only thumbs-up / OK hand / tick / folded hands (any skin tone), nothing else. */
function onlyYesEmoji(raw: string): boolean {
  let rest = raw.replace(/\s+/g, '')
  for (const e of YES_EMOJI_PARTS) rest = rest.split(e).join('')
  return rest.length === 0 && raw.trim().length > 0
}

/** A short, plain agreement — nothing else in it. */
export function isYesReply(body: string | null | undefined): boolean {
  const raw = String(body ?? '').trim()
  if (!raw || !isGuestReply(raw)) return false
  if (raw.startsWith('👍 Reacted') || raw.startsWith('🔘') || raw.startsWith('📷') || raw.startsWith('🎤')) return false
  if (onlyYesEmoji(raw)) return true
  if (raw.length > 80 || DOUBT.test(raw)) return false
  const words = raw.toLowerCase().replace(/[^a-z\s']/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean)
  if (!words.length || words.length > 9) return false
  let yes = 0
  for (const w of words) {
    if (YES_WORDS.has(w)) { yes++; continue }
    if (!FILLER.has(w)) return false
  }
  return yes > 0
}

/** One line for an event / email: the reply, trimmed. */
export function replySnippet(body: string | null | undefined, max = 160): string {
  const s = String(body ?? '').replace(/\s+/g, ' ').trim() || '(no text)'
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}
