/**
 * Team Performance — who is who.
 *
 * Every source names the person differently: booking logs carry the user id,
 * WhatsApp carries a display name, the reservation desk an email. Everything
 * is resolved to one key per person: the OPS user id when we can find the
 * account, otherwise `name:<lowercased name>` so the work still shows up.
 */
import { prisma } from '@/lib/prisma'

export interface StaffUser {
  id: string
  name: string
  email: string
  role: string
  country: string
  isActive: boolean
}

export interface Directory {
  users: Map<string, StaffUser>
  resolve(p: { id?: string | null; name?: string | null; email?: string | null }): { key: string; name: string } | null
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

let cache: { at: number; dir: Directory } | null = null

export async function loadDirectory(): Promise<Directory> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.dir
  const rows = await prisma.user.findMany({
    where: { role: { not: 'CLIENT' } },
    select: { id: true, name: true, email: true, role: true, country: true, isActive: true },
  })
  const users = new Map<string, StaffUser>()
  const byName = new Map<string, string>()
  const byEmail = new Map<string, string>()
  // Active accounts win a name clash over old, switched-off ones.
  const ordered = [...rows].sort((a, b) => Number(a.isActive) - Number(b.isActive))
  for (const u of ordered) {
    const su: StaffUser = { id: u.id, name: u.name, email: u.email, role: String(u.role), country: String(u.country), isActive: u.isActive }
    users.set(u.id, su)
    byName.set(norm(u.name), u.id)
    byEmail.set(u.email.toLowerCase(), u.id)
  }

  const dir: Directory = {
    users,
    resolve({ id, name, email }) {
      if (id && users.has(id)) { const u = users.get(id)!; return { key: u.id, name: u.name } }
      if (email) {
        const hit = byEmail.get(email.trim().toLowerCase())
        if (hit) return { key: hit, name: users.get(hit)!.name }
      }
      const n = (name ?? '').trim()
      if (!n) return null
      const hit = byName.get(norm(n))
      if (hit) return { key: hit, name: users.get(hit)!.name }
      return { key: `name:${norm(n)}`, name: n }
    },
  }
  cache = { at: Date.now(), dir }
  return dir
}

/** Country groups used by the sidebar filter. */
export function userInCountry(u: StaffUser | undefined, country: string | null): boolean {
  if (!country || country === 'ALL') return true
  if (!u) return false
  if (u.country === 'ALL') return false
  if (country === 'SINGAPORE_MALAYSIA' || country === 'SINGAPORE' || country === 'MALAYSIA') {
    return ['SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA'].includes(u.country)
  }
  return u.country === country
}
