#!/usr/bin/env node
/**
 * `npm run db:push` guard.
 *
 * A Prisma schema push deletes every table, column and index that is not in
 * schema.prisma. The live database has many raw-SQL tables, and on 2026-12-04
 * a push dropped five of them with their rows. So this refuses unless the
 * target is a local database on this machine.
 *
 * Live schema changes go through prisma/sql/*.sql + its apply-*.sh script.
 */
import { spawnSync } from 'node:child_process'
import nextEnv from '@next/env'

nextEnv.loadEnvConfig(process.cwd())

const url = process.env.DATABASE_URL ?? ''
let host = ''
try { host = new URL(url).hostname } catch { /* no / bad URL */ }

const LOCAL = new Set(['localhost', '127.0.0.1', '::1', 'host.docker.internal'])
if (!LOCAL.has(host)) {
  console.error(`Refusing to run a Prisma schema push: target host is "${host || 'unknown'}", not a local database.`)
  console.error('A push deletes tables/columns/indexes that are not in schema.prisma.')
  console.error('For the live database write a prisma/sql/*.sql file and apply it with its apply-*.sh script.')
  process.exit(1)
}

const args = process.argv.slice(2).filter(a => a !== '--accept-data-loss' && a !== '--force-reset')
const r = spawnSync('npx', ['prisma', 'db', 'push', ...args], { stdio: 'inherit', shell: process.platform === 'win32' })
process.exit(r.status ?? 1)
