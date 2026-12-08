/**
 * VN Suppliers settings — shape and defaults (client-safe).
 * Stored as one JSON row in system_settings (`vn_services_settings`).
 */

export type VnBrand = 'ASIA_CHARM' | 'AAHAAS'

export const BRANDS: Record<VnBrand, { label: string; sender: string; defaultLogo: string | null }> = {
  ASIA_CHARM: { label: 'Asia Charm', sender: 'ASIA CHARM', defaultLogo: null },
  AAHAAS:     { label: 'Aahaas',     sender: 'AAHAAS',     defaultLogo: '/png/aahaas.png' },
}

export interface VnServicesSettings {
  /** Show VN services (+ Transport · Restaurant · Hotel · Cruise · Tickets) on VN agendas. */
  enabled: boolean
  /** Which logo and name the supplier emails carry. */
  brand: VnBrand
  /** Name the requests are signed with — defaults to the brand's. */
  senderName: string | null
  /** Logo per brand: a /png/… or /api/uploads/… path. Null = the brand's default (or a text logo). */
  logos: Record<VnBrand, string | null>
  /** Always copied on supplier emails (the VN desk). */
  defaultCc: string[]
  /** Put the lead guest's phone / email in supplier emails. */
  includeGuestContact: boolean
  /** The desk's SharePoint supplier workbook. */
  supplierSheetUrl: string | null
  /** Re-read the workbook once a day. */
  sheetSyncDaily: boolean
  /** Hour of day (Vietnam time, 0–23) the daily sync runs from. */
  sheetSyncHour: number
  /** Read supplier email replies with OpenAI (approve / reject). */
  aiReplyCheck: boolean
  /** Apply a confident AI reading straight away (confirm / mark declined). Off = suggest only. */
  aiAutoApply: boolean
  /** Email the sender (+ notifyEmails) when a supplier declines. */
  notifyOnDecline: boolean
  notifyEmails: string[]
}

export const DEFAULT_SUPPLIER_SHEET_URL =
  'https://aahaas-my.sharepoint.com/:x:/p/sasindu/IQCInCmPKLQnQo25x2cw1yxpAf7BTDKp0ievR9B4vMsx0v4?e=WheeBh'

export const DEFAULT_VN_SERVICES_SETTINGS: VnServicesSettings = {
  enabled: true,
  brand: 'ASIA_CHARM',
  senderName: null,
  logos: { ASIA_CHARM: null, AAHAAS: null },
  defaultCc: [],
  includeGuestContact: true,
  supplierSheetUrl: DEFAULT_SUPPLIER_SHEET_URL,
  sheetSyncDaily: true,
  sheetSyncHour: 6,
  aiReplyCheck: true,
  aiAutoApply: true,
  notifyOnDecline: true,
  notifyEmails: [],
}

export const senderFor = (s: VnServicesSettings) => s.senderName?.trim() || BRANDS[s.brand].sender
export const logoFor = (s: VnServicesSettings): string | null => s.logos[s.brand] || BRANDS[s.brand].defaultLogo

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
const emails = (v: unknown): string[] =>
  Array.from(new Set((Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)).map(x => String(x).trim()).filter(isEmail))).slice(0, 20)

/** A logo path we are willing to put in an email: shipped in /png or uploaded under branding. */
export function isSafeVnLogo(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 300 || v.includes('..')) return false
  return /^\/png\/[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp)$/i.test(v)
    || /^\/api\/uploads\/branding\/vn-logos\/[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp)$/i.test(v)
}

/** Merge a partial (from the API or the database) over the defaults, cleaning every field. */
export function normaliseSettings(raw: unknown): VnServicesSettings {
  const d = DEFAULT_VN_SERVICES_SETTINGS
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof VnServicesSettings, unknown>>
  const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def)
  const logosRaw = (r.logos && typeof r.logos === 'object' ? r.logos : {}) as Record<string, unknown>
  const url = typeof r.supplierSheetUrl === 'string' ? r.supplierSheetUrl.trim() : undefined
  const hour = Number(r.sheetSyncHour)
  return {
    enabled: bool(r.enabled, d.enabled),
    brand: r.brand === 'AAHAAS' || r.brand === 'ASIA_CHARM' ? r.brand : d.brand,
    senderName: typeof r.senderName === 'string' && r.senderName.trim() ? r.senderName.trim().slice(0, 80) : null,
    logos: {
      ASIA_CHARM: isSafeVnLogo(logosRaw.ASIA_CHARM) ? logosRaw.ASIA_CHARM : null,
      AAHAAS: isSafeVnLogo(logosRaw.AAHAAS) ? logosRaw.AAHAAS : null,
    },
    defaultCc: r.defaultCc === undefined ? d.defaultCc : emails(r.defaultCc),
    includeGuestContact: bool(r.includeGuestContact, d.includeGuestContact),
    supplierSheetUrl: url === undefined ? d.supplierSheetUrl : (/^https:\/\/[^\s]+$/.test(url) ? url.slice(0, 1000) : null),
    sheetSyncDaily: bool(r.sheetSyncDaily, d.sheetSyncDaily),
    sheetSyncHour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : d.sheetSyncHour,
    aiReplyCheck: bool(r.aiReplyCheck, d.aiReplyCheck),
    aiAutoApply: bool(r.aiAutoApply, d.aiAutoApply),
    notifyOnDecline: bool(r.notifyOnDecline, d.notifyOnDecline),
    notifyEmails: r.notifyEmails === undefined ? d.notifyEmails : emails(r.notifyEmails),
  }
}
