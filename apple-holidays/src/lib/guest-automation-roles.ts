/**
 * Roles that may run guest automation (call requests, AI-call switches).
 * Dependency-free so client components can import it; guest-automation-access.ts
 * re-exports it for server code.
 */
export const GUEST_AUTOMATION_ROLES: string[] = [
  'BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN',
]
