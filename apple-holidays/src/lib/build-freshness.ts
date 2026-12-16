/**
 * Which Next.js build this process is running, and whether a newer one has
 * been built on disk since it started.
 *
 * Why: the background schedulers run in a separate pm2 process
 * (OPS_PROCESS_ROLE=worker, see process-role.ts). A deploy that rebuilds and
 * reloads only the web process leaves the worker on the build it booted with.
 * Its code stays loaded in memory, so every scheduled job keeps running the
 * old code. On 16 Dec 2026 the 00:15 daily ops mail was built by old report
 * code (DRAFT files still counted: "381 D-10 unexplained" against about 120
 * with the current rule), while every "Send now" from the web process was
 * right.
 *
 * Next writes `.next/BUILD_ID` once per `next build`. A process reads it when
 * it boots and compares it with the file on disk later.
 */
import { readFileSync, statSync } from 'fs'
import path from 'path'

/**
 * How long a new BUILD_ID must have been on disk before a worker restarts onto
 * it. `next build` writes BUILD_ID before it has finished writing the rest of
 * `.next`, so restarting the moment the file changes could boot a half-written
 * build.
 */
const SETTLE_MS = 10 * 60_000

let bootBuild: string | null | undefined

function readDiskBuild(): { id: string; mtimeMs: number } | null {
  try {
    const file = path.join(process.cwd(), '.next', 'BUILD_ID')
    const id = readFileSync(file, 'utf8').trim()
    return id ? { id, mtimeMs: statSync(file).mtimeMs } : null
  } catch {
    return null
  }
}

/** Call once at boot, before anything can rebuild `.next`. Repeat calls keep the first value. */
export function rememberBootBuild(): void {
  if (bootBuild === undefined) bootBuild = readDiskBuild()?.id ?? null
}

/** The BUILD_ID this process booted with, or null if none could be read. */
export function bootBuildId(): string | null {
  rememberBootBuild()
  return bootBuild ?? null
}

/**
 * The BUILD_ID of a newer build that has finished settling on disk, or null if
 * this process is on the current build or the files cannot be read.
 */
export function newerBuildOnDisk(now: number = Date.now()): string | null {
  const booted = bootBuildId()
  if (!booted) return null
  const disk = readDiskBuild()
  if (!disk || disk.id === booted) return null
  if (now - disk.mtimeMs < SETTLE_MS) return null
  return disk.id
}
