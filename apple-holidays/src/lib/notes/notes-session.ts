/**
 * Shared session gate for /api/notes/* — any signed-in staff member (every
 * role except CLIENT) can leave and receive notes.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError } from '@/lib/utils'
import { NoteError, NOTES_NOT_INSTALLED, isMissingNotesTable, type Viewer } from '@/lib/notes/staff-notes'

export async function notesViewer(): Promise<Viewer | Response> {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return buildApiError('Unauthorized', 401)
  if (session.user.role === 'CLIENT') return buildApiError('Forbidden', 403)
  return { id: session.user.id, name: session.user.name ?? 'Someone' }
}

export function notesError(err: unknown, where: string): Response {
  if (err instanceof NoteError) return buildApiError(err.message, err.status)
  if (isMissingNotesTable(err)) return buildApiError(NOTES_NOT_INSTALLED, 503)
  console.error(`[notes] ${where}:`, err)
  return buildApiError('Notes could not be saved or loaded right now', 500)
}
