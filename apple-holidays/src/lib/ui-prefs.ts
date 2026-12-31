/**
 * My Profile → Notifications / Sidebar: what one person wants to see.
 *
 * Pure rules, shared by the API, the browser store (ui-prefs-client.ts) and the
 * screens. Saved per account in `system_settings` as `user_prefs:<userId>`, so
 * the choice follows the person to any computer. No schema change.
 *
 * Only *differences* from the default are stored (`off`, `hidden`, `order`).
 * A new alert or a new page is therefore always shown until somebody hides it.
 *
 * This is presentation only. Hiding a page is not a permission (the menu search
 * still finds it), and switching an alert off never acknowledges anything for
 * the team.
 */

export const USER_PREFS_PREFIX = 'user_prefs:'

export interface AlertSwitch {
  id: string
  label: string
}

export interface AlertCard {
  key: string
  title: string
  about: string
  /** Where the information still is when every switch is off. */
  stillAt: string
  urgent?: boolean
  /** First switch is the main one: the ones listed in `needs` do nothing without it. */
  switches: (AlertSwitch & { needs?: string })[]
}

export const ALERT_CARDS: AlertCard[] = [
  {
    key: 'lastMinute', title: 'Last-minute bookings', urgent: true,
    about: 'A booking sold 4 days or less before the guest arrives.',
    stillAt: 'The red count always stays in the header until somebody takes the booking.',
    switches: [
      { id: 'lastMinute.popup', label: 'Pop-up' },
      { id: 'lastMinute.sound', label: 'Sound', needs: 'lastMinute.popup' },
    ],
  },
  {
    key: 'd7', title: 'D-7 amendments', urgent: true,
    about: 'A booking changed in the last 7 days before arrival, or during the tour.',
    stillAt: 'The count always stays in the header until somebody takes the booking.',
    switches: [
      { id: 'd7.popup', label: 'Pop-up' },
      { id: 'd7.sound', label: 'Sound', needs: 'd7.popup' },
    ],
  },
  {
    key: 'agendaAmended', title: 'Changed after agenda confirmed',
    about: 'A booking changed after its agenda was confirmed and locked.',
    stillAt: 'Always listed on the Agenda Confirmation page.',
    switches: [
      { id: 'agendaAmended.popup', label: 'Pop-up' },
      { id: 'agendaAmended.cards', label: 'Side cards' },
    ],
  },
  {
    key: 'asImport', title: 'Apple System import failed',
    about: 'The morning import of confirmations did not finish.',
    stillAt: 'Still shown to other staff, and in the AS Bookings run history.',
    switches: [{ id: 'asImport.popup', label: 'Pop-up' }],
  },
  {
    key: 'notes', title: 'Notes and reminders',
    about: 'Your reminders when they are due, and new notes from the team.',
    stillAt: 'The Notes icon in the header still shows unread notes and rings.',
    switches: [
      { id: 'notes.reminders', label: 'Reminder cards' },
      { id: 'notes.new', label: 'New note cards' },
      { id: 'notes.sound', label: 'Sound' },
    ],
  },
  {
    key: 'chat', title: 'Team chat',
    about: 'New messages from colleagues in Operations and Accounts.',
    stillAt: 'Unread counts stay in Chat.',
    switches: [
      { id: 'chat.popup', label: 'Message pop-up' },
      { id: 'chat.sound', label: 'Sound' },
    ],
  },
  {
    key: 'header', title: 'Icons at the top and the AI button',
    about: 'Which icons you see at the top of every page, and the OPS AI button in the corner.',
    stillAt: 'Traveller alerts: AI Call Bot → Alerts. Updated B2C bookings: B2C — Aahaas. OPS AI: Ctrl+J.',
    switches: [
      { id: 'header.traveller', label: 'Traveller alerts bell' },
      { id: 'header.lateFiles', label: 'Late bookings icon' },
      { id: 'header.b2c', label: 'Updated B2C bookings' },
      { id: 'header.opsAi', label: 'OPS AI button' },
    ],
  },
]

const ALERT_IDS = new Set(ALERT_CARDS.flatMap(c => c.switches.map(s => s.id)))

export interface SidebarPrefs {
  /** Page links not shown in the menu. */
  hidden: string[]
  /** Section ids, top to bottom. */
  groups: string[]
  /** Page links in the wanted order; only compared inside one section. */
  order: string[]
}

export interface UiPrefs {
  /** Alert switch ids turned off. */
  off: string[]
  sidebar: SidebarPrefs
}

export const DEFAULT_UI_PREFS: UiPrefs = { off: [], sidebar: { hidden: [], groups: [], order: [] } }

function list(v: unknown, ok: (s: string) => boolean, max: number): string[] {
  if (!Array.isArray(v)) return []
  return Array.from(new Set(v.filter((x): x is string => typeof x === 'string' && ok(x)))).slice(0, max)
}

const isPage = (s: string) => /^\/dashboard\/[\w\-/]{1,150}$/.test(s)
const isGroup = (s: string) => /^[a-z]{1,20}$/.test(s)

/** Clean whatever was sent or stored. Unknown entries are dropped, never an error. */
export function parseUiPrefs(raw: unknown): UiPrefs {
  let v = raw
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { v = null } }
  const o = (v && typeof v === 'object' ? v : {}) as { off?: unknown; sidebar?: Record<string, unknown> }
  const sb = o.sidebar && typeof o.sidebar === 'object' ? o.sidebar : {}
  return {
    off: list(o.off, s => ALERT_IDS.has(s), 100),
    sidebar: {
      hidden: list(sb.hidden, isPage, 200),
      groups: list(sb.groups, isGroup, 30),
      order: list(sb.order, isPage, 200),
    },
  }
}

export const isOn = (p: UiPrefs, id: string) => !p.off.includes(id)

export interface MenuGroup<T extends { href: string }> { id: string; items: T[] }

/** Saved entries first, in the saved order; anything new keeps its own place after them. */
function byRank<T>(rows: T[], key: (t: T) => string, saved: string[]): T[] {
  if (!saved.length) return rows
  const rank = new Map(saved.map((s, i) => [s, i]))
  return rows
    .map((row, i) => ({ row, i, r: rank.get(key(row)) ?? Infinity }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r - b.r))
    .map(x => x.row)
}

/** Everything, in this person's order (hidden pages included — the settings screen needs them). */
export function orderMenu<T extends { href: string }, G extends MenuGroup<T>>(groups: G[], sb: SidebarPrefs): G[] {
  return byRank(groups, g => g.id, sb.groups).map(g => ({ ...g, items: byRank(g.items, i => i.href, sb.order) }))
}

/** What the sidebar draws: this person's order, hidden pages and empty sections left out. */
export function visibleMenu<T extends { href: string }, G extends MenuGroup<T>>(groups: G[], sb: SidebarPrefs): G[] {
  const hidden = new Set(sb.hidden)
  return orderMenu<T, G>(groups, sb)
    .map(g => ({ ...g, items: g.items.filter(i => !hidden.has(i.href)) }))
    .filter(g => g.items.length > 0)
}
