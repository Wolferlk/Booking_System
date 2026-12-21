/**
 * The Sri Lankan settlement paperwork — the four sheets that travel with a
 * driver and come back signed.
 *
 * ---- What this is ----
 *
 * The desk currently fills these in by hand: a name board for the airport, a
 * Transport Settlement, a Local Visit Settlement and a Tour Settlement. This
 * file is the *vocabulary* for all four — the shape of a pack, the empty pack,
 * the fixed shop list the Local Visit sheet is printed with, and the
 * arithmetic each sheet totals itself with. It is pure: no Prisma, no accounts
 * database, no React, so the editor on screen, the saved record, the HTML
 * preview and the PDF all describe a document with the same words and can
 * never disagree about what is on it.
 *
 * `sl-settlement-docs-server.ts` prefills a pack from the booking and the
 * accounts figures; `sl-settlement-docs-pdf.ts` prints it.
 *
 * ---- Why a pack is stored rather than re-derived ----
 *
 * Almost everything on these sheets is *not* in either database and never will
 * be: the extra mileage a driver claims, the reason it was approved, who
 * signed at the wood-carving shop, the batta rate agreed for this tour. The
 * derived figures are a starting point — a courtesy — and the desk's typing is
 * the document. So the pack is saved whole, and a saved pack always wins over
 * a freshly derived one. `derivePack()` is offered alongside it so a user can
 * see what the systems currently say and pull a figure back in deliberately,
 * but nothing is ever overwritten under them.
 *
 * ---- Money ----
 *
 * Rupees throughout, because rupees are what a driver is handed and what the
 * shops sign for. Figures are plain numbers, and `null` means "nobody has
 * written one down" — printed as a blank on paper, never as a zero, because a
 * zero on a settlement sheet is a statement that nothing is owed.
 */

import { TOUR_TICKET_CATALOG, normaliseTicketName, type TourTicketItem } from './sl-tour-tickets'

// ── Documents ─────────────────────────────────────────────────────────────────

export type SettlementDocKind =
  | 'name_board' | 'transport' | 'local_visit' | 'tour' | 'qr_card' | 'feedback_form'

export const DOC_KINDS: SettlementDocKind[] =
  ['name_board', 'transport', 'local_visit', 'tour', 'qr_card', 'feedback_form']

export const DOC_LABEL: Record<SettlementDocKind, string> = {
  name_board:    'Name board',
  transport:     'Transport settlement',
  local_visit:   'Local visit settlement',
  tour:          'Tour settlement',
  qr_card:       'Guest QR card',
  feedback_form: 'Feedback form',
}

/**
 * The two guest-facing sheets.
 *
 * They travel in the same pack as the settlement forms because the same person
 * carries them — the driver hands the card to the guest at the end of the tour
 * and brings the filled-in form back with the signed settlement sheets. They
 * are marked out here so the editor and the send box can say plainly which
 * sheets are the driver's paperwork and which are the guest's.
 */
export const GUEST_DOCS: SettlementDocKind[] = ['qr_card', 'feedback_form']

export const DOC_BLURB: Record<SettlementDocKind, string> = {
  name_board:  'Landscape sheet for the arrivals hall — the guest name large, the logo small.',
  transport:   'What the driver is owed for the vehicle: package, extras, batta, tickets and advances.',
  local_visit: 'The shopping stops, for each one to sign and seal as the tour passes through.',
  tour:        'Entrance tickets and the guide, per person, totalled for the tour.',
  qr_card:       'A card for the guest: one scan opens their trip, the other leaves the feedback.',
  feedback_form: 'The feedback sheet on paper, for a guest who would rather write than scan.',
}

/** The file name one document downloads under. */
export const DOC_SLUG: Record<SettlementDocKind, string> = {
  name_board:  'name-board',
  transport:   'transport-settlement',
  local_visit: 'local-visit-settlement',
  tour:        'tour-settlement',
  qr_card:       'guest-qr-card',
  feedback_form: 'feedback-form',
}

// ── Paper ─────────────────────────────────────────────────────────────────────

/**
 * Which way up a sheet is printed.
 *
 * The name board is landscape because it is held up in an arrivals hall and the
 * name has to be as wide as the paper allows; the three settlement forms are
 * portrait because that is the paper the desk, the driver and the shops already
 * fill in. Those are the defaults and nothing else is normally wanted — but a
 * desk that needs a portrait board for a narrow stand, or a landscape transport
 * sheet for a long itinerary, can turn one round and save it with the pack.
 */
export type DocOrientation = 'portrait' | 'landscape'

export const DEFAULT_ORIENTATION: Record<SettlementDocKind, DocOrientation> = {
  name_board:  'landscape',
  transport:   'portrait',
  local_visit: 'portrait',
  tour:        'portrait',
  // The QR card is portrait because it is handed to a guest and read at arm's
  // length, and the feedback form because it is a form.
  qr_card:       'portrait',
  feedback_form: 'portrait',
}

export const defaultLayout = (): Record<SettlementDocKind, DocOrientation> => ({ ...DEFAULT_ORIENTATION })

/** The way this document is printed, falling back to its default. */
export function orientationOf(
  pack: { layout?: Partial<Record<SettlementDocKind, DocOrientation>> | null },
  kind: SettlementDocKind,
): DocOrientation {
  const v = pack.layout?.[kind]
  return v === 'portrait' || v === 'landscape' ? v : DEFAULT_ORIENTATION[kind]
}

// ── Shapes ────────────────────────────────────────────────────────────────────

/**
 * The block that heads three of the four sheets.
 *
 * One header, filled once, printed on each — the paper versions repeat the same
 * six lines and the desk writes them out three times. Dates are `yyyy-mm-dd`
 * calendar days, formatted at print time.
 */
export interface SettlementDocHeader {
  tourNo: string
  arrivalDate: string | null
  departureDate: string | null
  /** Everybody travelling — adults and children together. What the forms print. */
  pax: number | null
  /**
   * The same count, split the way the attractions charge for it.
   *
   * Every entrance in the country has an adult price and a child price, so the
   * Tour Settlement needs the split and not just the headline pax. Both come
   * off the booking and both are editable: a child who has turned twelve
   * mid-tour is charged as an adult at the gate and the sheet has to say so.
   */
  paxAdults: number | null
  paxChildren: number | null
  tourHandler: string
  driverName: string
  driverPhone: string
  guideName: string
  vehicleType: string
  vehiclePlate: string
}

/**
 * Where a line's figure came from on the P&L, in the P&L's own currency.
 *
 * The Apple System P&L is costed in dollars and the sheets are paid in rupees,
 * so a P&L figure is kept with its dollar basis and re-priced whenever the
 * desk changes the exchange rate. Never printed — the sheet shows rupees only.
 */
export interface PnlLineBasis {
  label: string
  count: number | null
  unit: string
  usdRate: number | null
  usdTotal: number
}

/** One line of the Transport sheet's itinerary — a day, what was driven, what it cost. */
export interface TransportLine {
  id: string
  date: string
  description: string
  amount: number | null
  /** Set on lines the P&L wrote; null on itinerary days and the desk's own lines. */
  pnl?: PnlLineBasis | null
}

/** The P&L's per-unit transport prices, in dollars, behind the rupee boxes. */
export interface TransportPnlBasis {
  perKmUsd: number | null
  battaUsd: number | null
  highwayUsd: number | null
}

/**
 * The Transport sheet's footer block.
 *
 * Deliberately a flat set of typed-in figures rather than a calculation: the
 * paper form has a rate column and an amount column side by side, and the desk
 * writes both. `transportTotals()` adds them up for the reader; it never
 * decides them.
 */
export interface TransportTotals {
  totalMileageRate: number | null
  totalMileageAmount: number | null
  battaRate: number | null
  battaCount: number | null
  battaAmount: number | null
  highwayTickets: number | null
  parkingTickets: number | null
  fuelAdvance: number | null
  tourAdvance: number | null
  /**
   * Typed over the added-up figures when the desk settles on a different one.
   * Null means "use the sum". They need not tie to the lines above them — a
   * settlement is sometimes agreed as a round figure, and the sheet says so.
   */
  totalCostOverride: number | null
  totalAmountOverride: number | null
}

export interface TransportDoc {
  vehicleType: string
  perKmRate: number | null
  maxMileage: number | null
  km: number | null
  packageCost: number | null
  lines: TransportLine[]
  totals: TransportTotals
  /** The dollar prices the P&L figures were converted from. Null when none were. */
  pnl?: TransportPnlBasis | null
  /** Who the cheque is made out to, and where the transfer goes. */
  chequeFavour: string
  bankDetails: string
  idNo: string
  note: string
}

/** One shop on the Local Visit sheet — a printed name and a box to sign in. */
export interface LocalVisitShop {
  id: string
  name: string
  /** Anything typed in place of a signature — a reference, a note, an initial. */
  note: string
}

export interface LocalVisitSection {
  id: string
  title: string
  shops: LocalVisitShop[]
}

export interface LocalVisitDoc {
  driverRef: string
  sections: LocalVisitSection[]
  note: string
}

/**
 * One entrance ticket line on the Tour sheet.
 *
 * Adults and children are priced apart because that is how every gate in the
 * country sells: Sigiriya is $30 and $15, the safari jeep is one price for the
 * vehicle, the guide package is one figure for the tour. `perPersonRate` and
 * `count` are the *adult* columns and keep their old names on purpose — a pack
 * saved before the child columns existed reads straight back as adult figures
 * instead of quietly losing them.
 *
 * `active` is what a blue pen does to the printed form. The sheet carries the
 * whole catalogue of attractions, and the ones this tour did not take are not
 * deleted — they stay on it, faded, so the desk and the driver can both see
 * they were considered and not settled. Only active lines are totalled.
 */
export interface TourLine {
  id: string
  name: string
  perPersonRate: number | null
  count: number | null
  childRate: number | null
  childCount: number | null
  /** Left null to mean adults + children priced out; typed in to override. */
  totalCost: number | null
  active: boolean
  /** The P&L's dollar prices behind this line's rupees, when the P&L priced it. */
  usd?: { adult: number | null; child: number | null; total: number | null } | null
}

export interface TourDoc {
  guideName: string
  chauffeurName: string
  lines: TourLine[]
  /**
   * Whether the untaken lines are printed at all.
   *
   * Off by default: a driver is handed a sheet of what he is settling, not a
   * price list. Turned on when the desk wants the full catalogue on paper —
   * the faded rows then print greyed, exactly as they look on screen.
   */
  showUnusedOnPrint: boolean
  note: string
  /** Typed over the sheet's sum when the tour is settled at another figure. */
  totalOverride?: number | null
}

/**
 * The guest QR card.
 *
 * ---- What it is for ----
 *
 * Every booking already has two login-free links: the trip portal
 * (`/trip/<ref>?t=…`) that shows the guest their own itinerary, hotels, driver
 * and vouchers, and the feedback form (`/feedback/<ref>?t=…`) that the
 * post-departure WhatsApp asks them to fill in. Both are long signed URLs
 * nobody types off a phone screen, and the WhatsApp message that carries them
 * only reaches a guest whose number we hold and who reads it.
 *
 * So they are printed. The driver hands the card over at the start of the tour
 * and points at a square: one scan opens the trip, the other leaves the
 * feedback. Nothing on it needs a login.
 *
 * ---- What is *not* stored here ----
 *
 * The URLs. They are HMACs of the booking reference, derived on the server at
 * print time from `portal-link.ts` and the feedback-link secret, so a card
 * printed today and a card printed next month carry the same working links and
 * nothing signed is ever kept in a document a browser can POST back.
 */
export interface QrCardDoc {
  /** The line across the top. */
  headline: string
  subtitle: string
  /** Who the card is for. Usually the lead passenger. */
  guestName: string
  showPortal: boolean
  portalCaption: string
  portalBlurb: string
  showFeedback: boolean
  feedbackCaption: string
  feedbackBlurb: string
  /** Print the link itself under each code, for a phone that will not scan. */
  showUrls: boolean
  /** The mark at the top. Null means the house default. */
  logoUrl: string | null
  /** The one colour the card is drawn in, as `#rrggbb`. */
  accent: string
  note: string
}

/** One thing a guest is asked to rate. */
export interface FeedbackItem {
  id: string
  label: string
}

export interface FeedbackSection {
  id: string
  title: string
  items: FeedbackItem[]
}

/**
 * The feedback form, on paper.
 *
 * The same questions as the digital form at `/feedback/[ref]`, in the same
 * order, so the two can be read side by side and counted together. It exists
 * because a guest at the airport with a dead phone still has an opinion, and
 * because a driver who hands over a sheet and a pen gets an answer far more
 * often than a WhatsApp link sent after they have flown home.
 */
export interface FeedbackFormDoc {
  intro: string
  /** The rating columns, printed as ticked boxes. */
  ratings: string[]
  sections: FeedbackSection[]
  /** "Purpose of your visit" — the digital form asks it, so does this. */
  askPurpose: boolean
  purposeOptions: string[]
  /** The block for the guest's own details at the top. */
  showGuestBlock: boolean
  /** A small code in the corner, for a guest who would rather do it on a phone. */
  showQr: boolean
  commentsLabel: string
  note: string
}

export interface NameBoardDoc {
  /** The line printed large. Usually the lead passenger. */
  guestName: string
  /** Under it, smaller — "Welcome to Sri Lanka", the agent, whatever the desk wants. */
  subtitle: string
  /** Smaller still, at the foot — pax count, IS number, flight. */
  footnote: string
  /** Off for a guest who should not see a booking reference on a board. */
  showReference: boolean
  /** The mark printed at the top. Null means the house default. */
  logoUrl: string | null
  /** The small row of company marks along the foot. On unless switched off. */
  showSubLogos: boolean
  /** Which of the printed layouts the board uses. */
  theme: NameBoardTheme
  /** The one colour the layout is drawn in, as `#rrggbb`. */
  accent: string
}

// ── How the board is printed ──────────────────────────────────────────────────

/**
 * The board layouts.
 *
 * A name board is read across an arrivals hall from ten metres away, so every
 * one of these keeps the name enormous and everything else quiet; they differ
 * in how the sheet is dressed around it, not in how loud the name is. Choosing
 * a layout is the desk's decision — a corporate arrival and a honeymoon
 * transfer want different paper.
 */
export type NameBoardTheme = 'spotlight' | 'ribbon' | 'frame' | 'minimal'

export const NAME_BOARD_THEMES: { id: NameBoardTheme; label: string; blurb: string }[] = [
  { id: 'spotlight', label: 'Spotlight', blurb: 'A soft wash of colour behind the name, logo above it, centred.' },
  { id: 'ribbon',    label: 'Ribbon',    blurb: 'A colour band top and bottom, the logo reversed out of it.' },
  { id: 'frame',     label: 'Frame',     blurb: 'A ruled border with corner ticks — the formal, hotel-desk look.' },
  { id: 'minimal',   label: 'Minimal',   blurb: 'White paper, the name set left, one hairline. Nothing else.' },
]

const THEME_IDS = NAME_BOARD_THEMES.map(t => t.id)

/** The colour the board is drawn in. Apple red is the house mark. */
export const NAME_BOARD_ACCENTS: { label: string; value: string }[] = [
  { label: 'Apple red', value: '#d1002a' },
  { label: 'Ink',       value: '#111827' },
  { label: 'Ceylon',    value: '#0f766e' },
  { label: 'Midnight',  value: '#1e3a8a' },
  { label: 'Saffron',   value: '#b45309' },
  { label: 'Orchid',    value: '#7e22ce' },
]

export const DEFAULT_ACCENT = NAME_BOARD_ACCENTS[0].value

/** The mark the board carries when nobody has chosen another. */
export const DEFAULT_LOGO = '/png/AppleHolidaysLogo.png'

/**
 * The house wordmark — "appleholidaysds.com" set as artwork.
 *
 * The settlement forms used to print that line as *type*, in whatever the
 * printer's Arial happened to be, which is not the mark: the wordmark has its
 * own weight, spacing and the red/black split across "appleholidays·ds·.com".
 * It is the same image on all three forms and along the foot of the board, so
 * every sheet in a pack carries one identical mark.
 */
export const WORDMARK_LOGO = '/png/appleholidaysds.png'

/** The marks that ship with the app — always in the gallery, never deletable. */
export const BUILTIN_LOGOS: { url: string; label: string }[] = [
  { url: '/png/AppleHolidaysLogo.png', label: 'Apple Holidays' },
  { url: WORDMARK_LOGO,                label: 'appleholidaysds.com' },
  { url: '/png/aahaas.png',            label: 'aahaas' },
  { url: '/png/aahaslogo.png',         label: 'aahaas mark' },
  { url: '/logo.png',                  label: 'Apple mark' },
]

/**
 * The small marks along the foot of the board.
 *
 * Both houses appear on the sheet a guest is met with, whichever single logo is
 * printed large at the top. Fixed rather than editable: this is a branding
 * rule, not a per-booking decision.
 */
export const SUB_LOGOS: string[] = [
  '/png/aahaas.png',
  '/png/aahaslogo.png',
  '/png/AppleHolidaysLogo.png',
  WORDMARK_LOGO,
]

/** Where an uploaded logo lives under the uploads prefix. */
export const LOGO_UPLOAD_DIR = 'branding/logos'

/**
 * Is this a logo path we are willing to print?
 *
 * The value arrives from a browser and is turned into a file read on the
 * server, so it is whitelisted rather than sanitised: one of the marks shipped
 * in `public/png`, the Apple mark, or something previously uploaded into the
 * bucket under `uploads/branding/logos/`. Anything else — an absolute URL, a
 * traversal, a path into the rest of `public` — is refused and the board falls
 * back to the default.
 */
export function isSafeLogoPath(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 300) return false
  if (v.includes('..') || v.includes('\0')) return false
  if (/^\/png\/[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp|svg)$/i.test(v)) return true
  if (v === '/logo.png') return true
  return new RegExp(`^/api/uploads/${LOGO_UPLOAD_DIR}/[A-Za-z0-9._-]+\\.(png|jpg|jpeg|webp|svg)$`, 'i').test(v)
}

export interface SettlementDocPack {
  /** Bumped when the shape changes, so an old saved pack can be recognised. */
  version: 1
  bookingRef: string
  isNumber: string | null
  header: SettlementDocHeader
  /** Which way up each sheet prints. Defaults in `DEFAULT_ORIENTATION`. */
  layout: Record<SettlementDocKind, DocOrientation>
  nameBoard: NameBoardDoc
  transport: TransportDoc
  localVisit: LocalVisitDoc
  tour: TourDoc
  qrCard: QrCardDoc
  feedbackForm: FeedbackFormDoc
  /**
   * Rupees per dollar the P&L figures are priced at on these sheets.
   *
   * Recovered from the P&L when the draft is built and editable in the editor.
   * It is a working figure, never a printed one: no sheet mentions an exchange
   * rate or a dollar amount.
   */
  lkrRate?: number | null
}

/** What the API hands the editor: the pack in force, and what the systems say today. */
export interface SettlementDocState {
  pack: SettlementDocPack
  /** The pack as the booking and the accounts figures would build it right now. */
  derived: SettlementDocPack
  /** True when `pack` is the desk's saved version rather than the derived one. */
  saved: boolean
  savedAt: string | null
  savedBy: string | null
  /** Why a figure is missing, when the accounts system could not be read. */
  notices: string[]
}

// ── The fixed shop list ───────────────────────────────────────────────────────

/**
 * The Local Visit sheet as it is printed.
 *
 * These are the stops the tours actually pass through, in the order the paper
 * form lists them, and they are the *default* only: a saved pack keeps whatever
 * the desk edited, so a new shop is added on the sheet and not in this file.
 */
export const LOCAL_VISIT_SECTIONS: { title: string; shops: string[] }[] = [
  { title: 'Spice Garden',           shops: ['Susantha', 'Lakgrow'] },
  { title: 'Gem & Jewelry Shop',     shops: ['Ishini', 'Pure Gem', 'Opanima Gem'] },
  { title: 'Water Sports',           shops: ['Diyakawa'] },
  { title: 'Wood Craft',             shops: ['Rajanima Craft'] },
  { title: 'Tea Tasting',            shops: ['Tea Bush', 'Ebilimeegama'] },
  { title: 'Madu River Boat Riding', shops: ['Mangrove Cave'] },
]

// ── The feedback form as it is printed ────────────────────────────────────────

/**
 * The questions, in the order the digital form asks them.
 *
 * Deliberately identical to `/feedback/[ref]`: a form filled in on paper and
 * one filled in on a phone have to be countable together, and a paper sheet
 * that asks something the digital one does not is an answer nobody can file.
 * The desk can still add a line on any particular sheet — this is the default,
 * not a constraint.
 */
export const FEEDBACK_SECTIONS: { title: string; items: string[] }[] = [
  { title: 'Accommodation',     items: ['Room', 'Quality of Food'] },
  { title: 'Restaurants',       items: ['Quality of Food', 'Ambience'] },
  { title: 'Transport & Guide', items: ['Quality of Vehicle', 'Service Delivery of Driver'] },
]

export const FEEDBACK_RATINGS = ['Excellent', 'Good', 'Average', 'Poor']

export const FEEDBACK_PURPOSES = ['Only Leisure', 'Only Business', 'Business & Leisure']

// ── Identity ──────────────────────────────────────────────────────────────────

let seq = 0

/**
 * A row id that is stable inside one pack and unique across it.
 *
 * Rows are added, deleted and reordered in the editor, so React needs a key
 * that is not the array index. It never leaves this document, so a counter and
 * a timestamp are enough — no randomness is wanted, because a derived pack
 * should be byte-comparable with itself when nothing has changed.
 */
export function rowId(prefix: string, n?: number): string {
  return `${prefix}-${n ?? ++seq}`
}

// ── Empty and default packs ───────────────────────────────────────────────────

export function emptyHeader(): SettlementDocHeader {
  return {
    tourNo: '', arrivalDate: null, departureDate: null,
    pax: null, paxAdults: null, paxChildren: null,
    tourHandler: '', driverName: '', driverPhone: '', guideName: '',
    vehicleType: '', vehiclePlate: '',
  }
}

export function defaultLocalVisit(): LocalVisitDoc {
  return {
    driverRef: '',
    sections: LOCAL_VISIT_SECTIONS.map((s, i) => ({
      id: rowId('sec', i + 1),
      title: s.title,
      shops: s.shops.map((name, j) => ({ id: rowId(`shop-${i + 1}`, j + 1), name, note: '' })),
    })),
    note: '',
  }
}

/** A catalogue row as it starts life on a sheet: printed, priced at nothing, faded. */
export function catalogLine(item: TourTicketItem, n: number): TourLine {
  return {
    id: rowId('e', n),
    name: item.name,
    perPersonRate: null, count: null,
    childRate: null, childCount: null,
    totalCost: null,
    active: false,
  }
}

/**
 * The Tour sheet as it comes out of the drawer: every attraction the desk sells,
 * in catalogue order, all of them faded until somebody prices one.
 *
 * The alternative — an empty sheet the handler types thirty names into — is
 * what the spreadsheet does today, and it is why the same attraction is spelt
 * four ways across four files. Starting from the catalogue means a rate lands
 * on a row that already has the right name on it.
 */
export function defaultTourLines(): TourLine[] {
  return TOUR_TICKET_CATALOG.map((item, i) => catalogLine(item, i + 1))
}

export function defaultTour(): TourDoc {
  return { guideName: '', chauffeurName: '', lines: defaultTourLines(), showUnusedOnPrint: false, note: '' }
}

/** Catalogue rows this sheet no longer has, so the editor can offer them back. */
export function missingCatalogItems(lines: TourLine[]): TourTicketItem[] {
  const have = new Set(lines.map(l => normaliseTicketName(l.name)).filter(Boolean))
  return TOUR_TICKET_CATALOG.filter(i => !have.has(normaliseTicketName(i.name)))
}

/** Has anybody written a figure on this line? */
export function tourLineIsPriced(l: TourLine): boolean {
  return [l.perPersonRate, l.count, l.childRate, l.childCount, l.totalCost]
    .some(v => typeof v === 'number' && Number.isFinite(v))
}

export function defaultQrCard(): QrCardDoc {
  return {
    headline: 'Your trip, in two squares',
    subtitle: 'Scan with the camera — no app, no login, no password.',
    guestName: '',
    showPortal: true,
    portalCaption: 'Your trip',
    portalBlurb: 'Itinerary, hotels, flights, your driver and your vouchers — kept up to date while you travel.',
    showFeedback: true,
    feedbackCaption: 'Tell us how it went',
    feedbackBlurb: 'Two minutes, and it reaches the people who arranged your tour.',
    showUrls: false,
    logoUrl: null,
    accent: DEFAULT_ACCENT,
    note: '',
  }
}

export function defaultFeedbackForm(): FeedbackFormDoc {
  return {
    intro: 'Thank you for travelling with us. Please tell us how it went — your driver will bring this sheet back to the office.',
    ratings: [...FEEDBACK_RATINGS],
    sections: FEEDBACK_SECTIONS.map((sec, i) => ({
      id: rowId('fs', i + 1),
      title: sec.title,
      items: sec.items.map((label, j) => ({ id: rowId(`fi-${i + 1}`, j + 1), label })),
    })),
    askPurpose: true,
    purposeOptions: [...FEEDBACK_PURPOSES],
    showGuestBlock: true,
    showQr: true,
    commentsLabel: 'Comments and suggestions',
    note: '',
  }
}

export function emptyTransportTotals(): TransportTotals {
  return {
    totalMileageRate: null, totalMileageAmount: null,
    battaRate: null, battaCount: null, battaAmount: null,
    highwayTickets: null, parkingTickets: null,
    fuelAdvance: null, tourAdvance: null,
    totalCostOverride: null, totalAmountOverride: null,
  }
}

export function emptyPack(bookingRef: string, isNumber: string | null = null): SettlementDocPack {
  return {
    version: 1,
    bookingRef,
    isNumber,
    header: emptyHeader(),
    layout: defaultLayout(),
    nameBoard: {
      guestName: '', subtitle: 'Welcome to Sri Lanka', footnote: '', showReference: true,
      logoUrl: null, showSubLogos: true, theme: 'spotlight', accent: DEFAULT_ACCENT,
    },
    transport: {
      vehicleType: '', perKmRate: null, maxMileage: null, km: null, packageCost: null,
      lines: [], totals: emptyTransportTotals(),
      chequeFavour: '', bankDetails: '', idNo: '', note: '',
    },
    localVisit: defaultLocalVisit(),
    tour: defaultTour(),
    qrCard: defaultQrCard(),
    feedbackForm: defaultFeedbackForm(),
  }
}

// ── Arithmetic ────────────────────────────────────────────────────────────────

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Sum of the figures actually written down. Null when none were. */
function sum(values: (number | null | undefined)[]): number | null {
  const present = values.filter(isNum)
  if (present.length === 0) return null
  return Math.round(present.reduce((a, b) => a + b, 0) * 100) / 100
}

/**
 * What one Tour line comes to: the typed total, or the two halves priced out.
 *
 * A typed total always wins — the gate charged what it charged, and a family
 * ticket or a jeep hired for the vehicle does not divide into per-head rates.
 * Otherwise adults and children are priced separately and added; a half that
 * was never filled in contributes nothing rather than blocking the other.
 */
export function tourLineTotal(l: TourLine): number | null {
  if (isNum(l.totalCost)) return l.totalCost
  const adults  = isNum(l.perPersonRate) && isNum(l.count)      ? l.perPersonRate * l.count : null
  const children = isNum(l.childRate)    && isNum(l.childCount) ? l.childRate * l.childCount : null
  if (adults === null && children === null) return null
  return Math.round(((adults ?? 0) + (children ?? 0)) * 100) / 100
}

/** The tour's cost: the lines that were actually taken. Faded rows add nothing. */
export function tourTotal(doc: TourDoc): number | null {
  return isNum(doc.totalOverride) ? doc.totalOverride : tourComputedTotal(doc)
}

/** The tour's lines added up, ignoring any figure typed over the total. */
export function tourComputedTotal(doc: TourDoc): number | null {
  return sum(doc.lines.filter(l => l.active).map(tourLineTotal))
}

/** The lines that print — all of them, or only the ones settled. */
export function tourPrintedLines(doc: TourDoc): TourLine[] {
  return doc.showUnusedOnPrint ? doc.lines : doc.lines.filter(l => l.active)
}

/**
 * The Transport sheet's three totals.
 *
 * `extras` is the itinerary column — the extra mileage and the one-off charges
 * the desk writes in by hand. `totalCost` is the whole obligation before any
 * advance, and `balance` is what is left to pay. Every one of them is null
 * until something has been written down, so an untouched sheet prints blank
 * boxes for the driver and the desk to fill in together, exactly as it does now.
 */
export function transportTotals(doc: TransportDoc): {
  extras: number | null
  totalCost: number | null
  advances: number | null
  balance: number | null
  /** The two totals as the lines add up, before anything typed over them. */
  computedTotalCost: number | null
  computedBalance: number | null
} {
  const t = doc.totals
  const extras = sum(doc.lines.map(l => l.amount))

  const computedTotalCost = sum([
    doc.packageCost, extras,
    t.totalMileageAmount, t.battaAmount, t.highwayTickets, t.parkingTickets,
  ])
  const totalCost = isNum(t.totalCostOverride) ? t.totalCostOverride : computedTotalCost
  const advances = sum([t.fuelAdvance, t.tourAdvance])
  const computedBalance = isNum(totalCost)
    ? Math.round((totalCost - (advances ?? 0)) * 100) / 100
    : null
  const balance = isNum(t.totalAmountOverride) ? t.totalAmountOverride : computedBalance

  return { extras, totalCost, advances, balance, computedTotalCost, computedBalance }
}

// ── Rupees from the P&L's dollars ─────────────────────────────────────────────

const lkrOf = (usd: number | null | undefined, rate: number): number | null =>
  isNum(usd) ? Math.round(usd * rate * 100) / 100 : null

const fmt2 = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** "Driver Accommodation — 2 nights × 2,640.00": the description a P&L line prints with. */
export function pnlLineText(b: PnlLineBasis, rate: number): string {
  const unitRate = lkrOf(b.usdRate, rate)
  const total = lkrOf(b.usdTotal, rate)
  const c = b.count
  const u = b.unit && b.unit !== 'NA' ? b.unit.toLowerCase() : ''
  const parts: string[] = []
  if (c && u) parts.push(`${c} ${c === 1 ? u.replace(/s$/, '') : u}`)
  else if (c && unitRate !== null && unitRate !== total) parts.push(String(c))
  if (unitRate !== null && unitRate !== total) parts.push(`× ${fmt2(unitRate)}`)
  return [b.label, parts.join(' ')].filter(Boolean).join(' — ')
}

/**
 * Re-price every P&L figure on the pack at `rate` rupees to the dollar.
 *
 * Only figures that carry a dollar basis move: the per-km rate, batta and
 * highway on the Transport sheet, the P&L's own charge lines, and the tour
 * lines the P&L priced. Everything the desk typed — itinerary extras, advances,
 * parking, a ticket nobody costed — is left exactly as it was. Amounts are
 * multiplied back out from the new rates so the sheet still adds up, and any
 * total typed over the sum stays typed over it.
 */
export function applyLkrRate(pack: SettlementDocPack, rate: number): SettlementDocPack {
  if (!isNum(rate) || rate <= 0) return pack
  const tr = pack.transport
  const b = tr.pnl
  const totals = { ...tr.totals }
  let perKmRate = tr.perKmRate

  if (b) {
    if (isNum(b.perKmUsd)) {
      perKmRate = lkrOf(b.perKmUsd, rate)
      totals.totalMileageRate = perKmRate
      totals.totalMileageAmount = isNum(tr.km) && isNum(perKmRate) ? Math.round(tr.km * perKmRate * 100) / 100 : null
    }
    if (isNum(b.battaUsd)) {
      totals.battaRate = lkrOf(b.battaUsd, rate)
      totals.battaAmount = isNum(totals.battaCount) && isNum(totals.battaRate)
        ? Math.round(totals.battaCount * totals.battaRate * 100) / 100 : null
    }
    if (isNum(b.highwayUsd) && b.highwayUsd > 0) totals.highwayTickets = lkrOf(b.highwayUsd, rate)
  }

  const lines = tr.lines.map(l => l.pnl
    ? { ...l, amount: lkrOf(l.pnl.usdTotal, rate), description: pnlLineText(l.pnl, rate) }
    : l)

  const tourLines = pack.tour.lines.map(l => {
    if (!l.usd) return l
    return {
      ...l,
      perPersonRate: l.usd.adult !== null ? lkrOf(l.usd.adult, rate) : l.perPersonRate,
      childRate:     l.usd.child !== null ? lkrOf(l.usd.child, rate) : l.childRate,
      totalCost:     l.usd.total !== null ? lkrOf(l.usd.total, rate) : l.totalCost,
    }
  })

  return {
    ...pack,
    lkrRate: Math.round(rate * 10000) / 10000,
    transport: { ...tr, perKmRate, totals, lines },
    tour: { ...pack.tour, lines: tourLines },
  }
}

// ── Formatting ────────────────────────────────────────────────────────────────

/** A rupee figure for paper, or a blank — never a zero standing in for silence. */
export function money(v: number | null | undefined): string {
  if (!isNum(v)) return ''
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** "02-12-2025" — the day format the printed forms already use. */
export function docDate(day: string | null | undefined): string {
  if (!day) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day)
  if (!m) return day
  return `${m[3]}-${m[2]}-${m[1]}`
}

// ── Parsing what comes back from the browser ──────────────────────────────────

const str = (v: unknown, max = 400): string =>
  typeof v === 'string' ? v.slice(0, max) : ''

const dayOrNull = (v: unknown): string | null =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null

/**
 * A number off the wire, or null.
 *
 * "" is silence, not zero. A figure that cannot be read is dropped rather than
 * guessed — a settlement sheet with a made-up number on it is worse than one
 * with a gap, and the editor shows the gap straight back to the person typing.
 */
function figure(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim())
  if (!Number.isFinite(n)) return null
  return Math.round(n * 100) / 100
}

const MAX_LINES = 200

/** A dollar figure, kept to four places — 0.2727… × 330 has to come back to 90. */
function usdFigure(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim())
  return Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : null
}

/** An exchange rate: positive, and inside any rate a rupee has ever traded at. */
function rateFigure(v: unknown): number | null {
  const n = usdFigure(v)
  return n !== null && n > 0 && n < 100000 ? Math.round(n * 10000) / 10000 : null
}

function lineBasis(v: unknown): PnlLineBasis | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const usdTotal = usdFigure(o.usdTotal)
  if (usdTotal === null) return null
  return {
    label: str(o.label, 160),
    count: figure(o.count),
    unit: str(o.unit, 20),
    usdRate: usdFigure(o.usdRate),
    usdTotal,
  }
}

function transportBasis(v: unknown): TransportPnlBasis | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const b = { perKmUsd: usdFigure(o.perKmUsd), battaUsd: usdFigure(o.battaUsd), highwayUsd: usdFigure(o.highwayUsd) }
  return b.perKmUsd === null && b.battaUsd === null && b.highwayUsd === null ? null : b
}

function tourUsd(v: unknown): TourLine['usd'] {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const u = { adult: usdFigure(o.adult), child: usdFigure(o.child), total: usdFigure(o.total) }
  return u.adult === null && u.child === null && u.total === null ? null : u
}

/**
 * Rebuild a pack from untrusted JSON.
 *
 * Everything is clamped: unknown keys are dropped, strings are truncated,
 * numbers are parsed or nulled, and the row lists are capped — this is what a
 * browser POSTs and it is written to the database, so the shape has to be
 * decided here and nowhere else. `fallback` supplies the identity fields, which
 * the client is never allowed to choose.
 */
export function parsePack(raw: unknown, fallback: SettlementDocPack): SettlementDocPack {
  const src = (raw ?? {}) as Record<string, any>
  const base = emptyPack(fallback.bookingRef, fallback.isNumber)

  const h = (src.header ?? {}) as Record<string, unknown>
  const header: SettlementDocHeader = {
    tourNo:        str(h.tourNo, 60)      || base.header.tourNo,
    arrivalDate:   dayOrNull(h.arrivalDate),
    departureDate: dayOrNull(h.departureDate),
    pax:           figure(h.pax),
    paxAdults:     figure(h.paxAdults),
    paxChildren:   figure(h.paxChildren),
    tourHandler:   str(h.tourHandler, 120),
    driverName:    str(h.driverName, 120),
    driverPhone:   str(h.driverPhone, 60),
    guideName:     str(h.guideName, 120),
    vehicleType:   str(h.vehicleType, 80),
    vehiclePlate:  str(h.vehiclePlate, 40),
  }

  const rawLayout = (src.layout ?? {}) as Record<string, unknown>
  const layout = { ...DEFAULT_ORIENTATION }
  for (const k of DOC_KINDS) {
    const v = rawLayout[k]
    if (v === 'portrait' || v === 'landscape') layout[k] = v
  }

  const nb = (src.nameBoard ?? {}) as Record<string, unknown>
  const nameBoard: NameBoardDoc = {
    guestName:     str(nb.guestName, 120),
    subtitle:      str(nb.subtitle, 120),
    footnote:      str(nb.footnote, 200),
    showReference: nb.showReference !== false,
    logoUrl:       isSafeLogoPath(nb.logoUrl) ? nb.logoUrl : null,
    showSubLogos:  nb.showSubLogos !== false,
    theme:         THEME_IDS.includes(nb.theme as NameBoardTheme) ? (nb.theme as NameBoardTheme) : 'spotlight',
    accent:        /^#[0-9a-f]{6}$/i.test(String(nb.accent ?? '')) ? String(nb.accent) : DEFAULT_ACCENT,
  }

  const tr = (src.transport ?? {}) as Record<string, any>
  const trTotals = (tr.totals ?? {}) as Record<string, unknown>
  const transport: TransportDoc = {
    vehicleType: str(tr.vehicleType, 120),
    perKmRate:   figure(tr.perKmRate),
    maxMileage:  figure(tr.maxMileage),
    km:          figure(tr.km),
    packageCost: figure(tr.packageCost),
    lines: (Array.isArray(tr.lines) ? tr.lines : []).slice(0, MAX_LINES).map((l: any, i: number) => ({
      id:          str(l?.id, 40) || rowId('t', i + 1),
      date:        str(l?.date, 40),
      description: str(l?.description, 600),
      amount:      figure(l?.amount),
      pnl:         lineBasis(l?.pnl),
    })),
    totals: {
      totalMileageRate:   figure(trTotals.totalMileageRate),
      totalMileageAmount: figure(trTotals.totalMileageAmount),
      battaRate:          figure(trTotals.battaRate),
      battaCount:         figure(trTotals.battaCount),
      battaAmount:        figure(trTotals.battaAmount),
      highwayTickets:     figure(trTotals.highwayTickets),
      parkingTickets:     figure(trTotals.parkingTickets),
      fuelAdvance:        figure(trTotals.fuelAdvance),
      tourAdvance:        figure(trTotals.tourAdvance),
      totalCostOverride:  figure(trTotals.totalCostOverride),
      totalAmountOverride: figure(trTotals.totalAmountOverride),
    },
    pnl: transportBasis(tr.pnl),
    chequeFavour: str(tr.chequeFavour, 200),
    bankDetails:  str(tr.bankDetails, 400),
    idNo:         str(tr.idNo, 60),
    note:         str(tr.note, 1000),
  }

  const lv = (src.localVisit ?? {}) as Record<string, any>
  const sections = (Array.isArray(lv.sections) ? lv.sections : []).slice(0, 40)
  const localVisit: LocalVisitDoc = {
    driverRef: str(lv.driverRef, 80),
    sections: sections.length
      ? sections.map((s: any, i: number) => ({
          id:    str(s?.id, 40) || rowId('sec', i + 1),
          title: str(s?.title, 120),
          shops: (Array.isArray(s?.shops) ? s.shops : []).slice(0, 40).map((p: any, j: number) => ({
            id:   str(p?.id, 40) || rowId(`shop-${i + 1}`, j + 1),
            name: str(p?.name, 160),
            note: str(p?.note, 300),
          })),
        }))
      : base.localVisit.sections,
    note: str(lv.note, 1000),
  }

  const to = (src.tour ?? {}) as Record<string, any>
  const tourLines: TourLine[] = (Array.isArray(to.lines) ? to.lines : []).slice(0, MAX_LINES).map((l: any, i: number) => ({
    id:            str(l?.id, 40) || rowId('e', i + 1),
    name:          str(l?.name, 200),
    perPersonRate: figure(l?.perPersonRate),
    count:         figure(l?.count),
    childRate:     figure(l?.childRate),
    childCount:    figure(l?.childCount),
    totalCost:     figure(l?.totalCost),
    // A pack saved before the catalogue existed held only lines that were
    // actually settled, so a missing flag means active — never faded, which
    // would drop a figure out of a total somebody has already signed.
    active:        typeof l?.active === 'boolean' ? l.active : true,
    usd:           tourUsd(l?.usd),
  }))
  const tour: TourDoc = {
    guideName:     str(to.guideName, 120),
    chauffeurName: str(to.chauffeurName, 120),
    // An empty list is a sheet nobody has opened; it starts from the catalogue.
    lines: tourLines.length ? tourLines : base.tour.lines,
    showUnusedOnPrint: to.showUnusedOnPrint === true,
    note: str(to.note, 1000),
    totalOverride: figure(to.totalOverride),
  }

  const qr = (src.qrCard ?? {}) as Record<string, unknown>
  const qrCard: QrCardDoc = {
    headline:        str(qr.headline, 120)        || base.qrCard.headline,
    subtitle:        str(qr.subtitle, 200),
    guestName:       str(qr.guestName, 120),
    showPortal:      qr.showPortal !== false,
    portalCaption:   str(qr.portalCaption, 80)    || base.qrCard.portalCaption,
    portalBlurb:     str(qr.portalBlurb, 300),
    showFeedback:    qr.showFeedback !== false,
    feedbackCaption: str(qr.feedbackCaption, 80)  || base.qrCard.feedbackCaption,
    feedbackBlurb:   str(qr.feedbackBlurb, 300),
    showUrls:        qr.showUrls === true,
    logoUrl:         isSafeLogoPath(qr.logoUrl) ? qr.logoUrl : null,
    accent:          /^#[0-9a-f]{6}$/i.test(String(qr.accent ?? '')) ? String(qr.accent) : DEFAULT_ACCENT,
    note:            str(qr.note, 400),
  }

  const fb = (src.feedbackForm ?? {}) as Record<string, any>
  const fbSections = (Array.isArray(fb.sections) ? fb.sections : []).slice(0, 20)
  const fbRatings = (Array.isArray(fb.ratings) ? fb.ratings : [])
    .map((r: unknown) => str(r, 30)).filter(Boolean).slice(0, 6)
  const feedbackForm: FeedbackFormDoc = {
    intro:    str(fb.intro, 600) || base.feedbackForm.intro,
    // A form with no rating columns cannot be filled in, so an empty list falls
    // back to the printed four rather than producing a sheet of blank boxes.
    ratings:  fbRatings.length ? fbRatings : base.feedbackForm.ratings,
    sections: fbSections.length
      ? fbSections.map((sec: any, i: number) => ({
          id:    str(sec?.id, 40) || rowId('fs', i + 1),
          title: str(sec?.title, 120),
          items: (Array.isArray(sec?.items) ? sec.items : []).slice(0, 20).map((it: any, j: number) => ({
            id:    str(it?.id, 40) || rowId(`fi-${i + 1}`, j + 1),
            label: str(it?.label, 160),
          })),
        }))
      : base.feedbackForm.sections,
    askPurpose:     fb.askPurpose !== false,
    purposeOptions: (Array.isArray(fb.purposeOptions) ? fb.purposeOptions : [])
      .map((o: unknown) => str(o, 60)).filter(Boolean).slice(0, 6),
    showGuestBlock: fb.showGuestBlock !== false,
    showQr:         fb.showQr !== false,
    commentsLabel:  str(fb.commentsLabel, 120) || base.feedbackForm.commentsLabel,
    note:           str(fb.note, 600),
  }
  if (!feedbackForm.purposeOptions.length) feedbackForm.purposeOptions = base.feedbackForm.purposeOptions

  return {
    version: 1, bookingRef: fallback.bookingRef, isNumber: fallback.isNumber,
    header, layout, nameBoard, transport, localVisit, tour, qrCard, feedbackForm,
    lkrRate: rateFigure(src.lkrRate),
  }
}

/** The documents a request asked for, defaulting to all four in printing order. */
export function parseDocKinds(raw: string | null): SettlementDocKind[] {
  if (!raw) return [...DOC_KINDS]
  const asked = raw.split(',').map(s => s.trim()).filter(Boolean)
  const picked = DOC_KINDS.filter(k => asked.includes(k))
  return picked.length ? picked : [...DOC_KINDS]
}
