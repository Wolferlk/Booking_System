/**
 * Operations Board settings — the gear on the board. Client-safe.
 *
 * One `system_settings` row shared by everyone, so the board, its Excel export
 * and the daily report mail always count the same way.
 */
export const OPS_BOARD_SETTINGS_KEY = 'ops_board_settings'

/** Who may change them; everyone who can open the board can see them. */
export const OPS_BOARD_SETTINGS_ROLES = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

export interface OpsBoardSettings {
  /** Count Hotel Only bookings under Call Request. Default ON. */
  callRequestHotelOnly: boolean
}

export const OPS_BOARD_DEFAULTS: OpsBoardSettings = { callRequestHotelOnly: true }

/** Missing or unreadable → the defaults. */
export function parseOpsBoardSettings(raw: string | null | undefined): OpsBoardSettings {
  try {
    const v = raw ? JSON.parse(raw) as Partial<OpsBoardSettings> | null : null
    return {
      callRequestHotelOnly: typeof v?.callRequestHotelOnly === 'boolean'
        ? v.callRequestHotelOnly : OPS_BOARD_DEFAULTS.callRequestHotelOnly,
    }
  } catch {
    return { ...OPS_BOARD_DEFAULTS }
  }
}
