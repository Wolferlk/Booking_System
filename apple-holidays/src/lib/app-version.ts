/** Version and build time of this build, set in next.config.js (scripts/build-version.js). */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? ''

/** "26 Dec 2026, 16:05" in Sri Lanka time, the same for every viewer. Empty if unknown. */
export const APP_BUILT_AT = formatBuiltAt(process.env.NEXT_PUBLIC_APP_BUILT_AT)

function formatBuiltAt(iso: string | undefined): string {
  const at = iso ? new Date(iso) : null
  if (!at || isNaN(at.getTime())) return ''
  // Sri Lanka is UTC+5:30 all year. Built by hand, not with Intl, so the server
  // and the browser cannot print it differently.
  const d = new Date(at.getTime() + 330 * 60_000)
  const two = (n: number) => String(n).padStart(2, '0')
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]
  return `${d.getUTCDate()} ${month} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`
}
