/**
 * Default time of the guest's daily AI service call (agenda check-in), in the
 * guest's local time. 15:00 = 3 PM (QA #33, 2026-12-11; was 18:00).
 *
 * Every OPS path that registers a booking on the AI-call server sends this as
 * `call_time`, so it wins over the call server's own TE_DEFAULT_CALL_TIME.
 * Bookings already registered keep the time saved on them.
 *
 * Client-safe: no server imports — the booking panel and AI Call Bot use it too.
 */
export const DEFAULT_AI_CALL_TIME = '15:00'

/** "15:00" → "3 PM", for hints. */
export function callTimeLabel(t: string = DEFAULT_AI_CALL_TIME): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t)
  if (!m) return t
  const h = Number(m[1]); const min = m[2]
  return `${h % 12 || 12}${min === '00' ? '' : `:${min}`} ${h < 12 ? 'AM' : 'PM'}`
}
