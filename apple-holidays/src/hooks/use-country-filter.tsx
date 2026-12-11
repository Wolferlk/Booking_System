'use client'

import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import type { OperationCountry } from '@/lib/country-detection'
import type { UserRole } from '@prisma/client'

// SINGAPORE and MALAYSIA are now first-class stored operationCountry values.
// SINGAPORE_MALAYSIA remains as the legacy combined value.
export type CountryFilter = OperationCountry | 'ALL'

interface CountryFilterContextValue {
  countryFilter: CountryFilter
  setCountryFilter: (c: CountryFilter) => void
  /** true when this user may switch country from the sidebar; false = locked to their assigned country */
  canFilter: boolean
  /** The values `setCountryFilter` will accept. Empty when `canFilter` is false. */
  allowedCountries: CountryFilter[]
  /**
   * The filter as a ready-made query *fragment* — "country=VIETNAM", or "" for
   * ALL — for appending to a URL string: `/api/x?a=1&${countryParam}`.
   *
   * It is not a value. Passing it to `URLSearchParams.set('country', …)` sends
   * `country=country%3DVIETNAM`, which Prisma rejects as an invalid enum and
   * which takes the whole page down with it. Use `countryFilter` (skipping
   * 'ALL') anywhere a value is wanted.
   */
  countryParam: string
  /**
   * true once the session and the saved sidebar choice have loaded. Before
   * that `countryFilter` is a placeholder 'ALL' and pages should not copy it.
   */
  ready: boolean
}

const CountryFilterContext = createContext<CountryFilterContextValue>({
  countryFilter: 'ALL',
  setCountryFilter: () => {},
  canFilter: false,
  allowedCountries: [],
  countryParam: '',
  ready: false,
})

const STORAGE_KEY = 'ah_country_filter'

/** Every value the sidebar selector can offer, in display order. */
const ALL_COUNTRY_FILTERS: CountryFilter[] = [
  'ALL', 'VIETNAM', 'SRILANKA', 'SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA',
]

/**
 * Roles allowed to switch country from the sidebar.
 *
 * ULTRA_SUPER_ADMIN always could. RS_USER joins it because the Reservation
 * Team works every country's hotels from one desk and needs to flip between
 * them — but the switch is only offered to a user whose *assigned* scope is
 * already every country (see `allowedCountries` below), so it can never widen
 * anyone's access. Server routes intersect with the session scope regardless.
 */
const COUNTRY_SWITCH_ROLES: UserRole[] = ['ULTRA_SUPER_ADMIN', 'RS_USER']

export function CountryFilterProvider({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession()
  const role = session?.user?.role as UserRole | undefined
  const sessionCountry = session?.user?.country as OperationCountry | undefined
  const sessionCountries = session?.user?.countries as OperationCountry[] | null | undefined

  // What this user is allowed to pick between.
  //
  // A role outside the switch list gets nothing and stays locked to its
  // assigned country, exactly as before. Inside the list, the choices are the
  // user's *own* scope and never more: every country when they are assigned
  // ALL, otherwise just the ones on their multi-country assignment. 'ALL'
  // there means "all of mine" — it clears `countryParam`, and the server falls
  // back to the session scope. Someone pinned to a single country has nothing
  // to switch between, so they stay locked too.
  const allowedCountries: CountryFilter[] = (() => {
    if (role === 'ULTRA_SUPER_ADMIN') return ALL_COUNTRY_FILTERS
    if (!role || !COUNTRY_SWITCH_ROLES.includes(role)) return []
    if (!sessionCountry || sessionCountry === 'ALL') return ALL_COUNTRY_FILTERS

    const own = new Set<string>((sessionCountries ?? []).filter(c => c !== 'ALL'))
    return own.size > 1 ? ['ALL', ...ALL_COUNTRY_FILTERS.filter(c => own.has(c))] : []
  })()

  const canFilter = allowedCountries.length > 1

  const [storedFilter, setStoredFilter] = useState<CountryFilter>('ALL')
  const [loaded, setLoaded] = useState(false)

  // Load persisted selection from localStorage (switch roles only). `loaded`
  // flips in the same render as the stored value, so pages never take the
  // placeholder 'ALL' for the user's choice.
  useEffect(() => {
    if (status === 'loading') return
    if (canFilter) {
      try {
        const stored = localStorage.getItem(STORAGE_KEY) as CountryFilter | null
        if (stored) setStoredFilter(stored)
      } catch {}
    }
    setLoaded(true)
  }, [canFilter, status])

  const setCountryFilter = (c: CountryFilter) => {
    setStoredFilter(c)
    try { localStorage.setItem(STORAGE_KEY, c) } catch {}
  }

  // Users who cannot switch are locked to their session country — no override
  // possible. A stored value that is no longer allowed falls back to 'ALL'.
  const effectiveFilter: CountryFilter = canFilter
    ? (allowedCountries.includes(storedFilter) ? storedFilter : 'ALL')
    : (sessionCountry ?? 'ALL')

  const countryParam = effectiveFilter && effectiveFilter !== 'ALL'
    ? `country=${effectiveFilter}`
    : ''

  return (
    <CountryFilterContext.Provider value={{
      countryFilter: effectiveFilter,
      setCountryFilter: canFilter ? setCountryFilter : () => {},
      canFilter,
      allowedCountries,
      countryParam,
      ready: loaded,
    }}>
      {children}
    </CountryFilterContext.Provider>
  )
}

export function useCountryFilter() {
  return useContext(CountryFilterContext)
}

/**
 * Runs `apply` with the sidebar country once it has loaded, and again every
 * time the sidebar country changes. For pages that keep their own country
 * buttons: the page starts from the sidebar and follows it, while the page's
 * buttons still narrow just that page until the sidebar is changed again.
 *
 * `keepInitial`: the page opened with an explicit choice (a ?country= link),
 * so skip the first apply and only follow later sidebar changes.
 */
export function useFollowSidebarCountry(apply: (c: CountryFilter) => void, opts?: { keepInitial?: boolean }) {
  const { countryFilter, ready } = useCountryFilter()
  const seen = useRef<CountryFilter | null>(null)
  const applyRef = useRef(apply)
  applyRef.current = apply
  const keepInitial = !!opts?.keepInitial
  useEffect(() => {
    if (!ready || seen.current === countryFilter) return
    const first = seen.current === null
    seen.current = countryFilter
    if (first && keepInitial) return
    applyRef.current(countryFilter)
  }, [ready, countryFilter, keepInitial])
}

/** The Singapore / Malaysia sidebar values, which most pages show as one "SG & MY" button. */
export const isSgMyCountry = (c: CountryFilter) => c === 'SINGAPORE' || c === 'MALAYSIA' || c === 'SINGAPORE_MALAYSIA'
