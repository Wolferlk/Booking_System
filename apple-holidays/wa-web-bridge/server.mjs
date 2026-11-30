/**
 * Temp WhatsApp bridge.
 *
 * Links ordinary WhatsApp phones to the OPS desk by QR code (the WhatsApp Web
 * protocol, via Baileys), so the desk can see and post into phone-made groups,
 * which Meta's Cloud API cannot do.
 *
 * Safety properties, on purpose:
 *   - Never touches a database. OPS (Next.js) owns every DB read and write; this
 *     process only talks to WhatsApp and to OPS over 127.0.0.1.
 *   - Listens on 127.0.0.1 only, and every call must carry WA_WEB_BRIDGE_SECRET.
 *   - Reads only WA_WEB_* keys from the app's .env, so no DB or API secrets are
 *     ever loaded into this process.
 *   - Sends nothing on its own: every message is a desk request. Sends are queued
 *     one at a time per phone, spaced 8–15 s apart with a "typing…" indicator, and
 *     stop at a hard daily cap.
 *   - Read receipts are never sent: opening a chat in OPS does not blue-tick the
 *     sender's message on their phone.
 *   - A second copy of this process cannot start (the port is taken), and if the
 *     same login connects somewhere else WhatsApp closes it with "replaced": the
 *     bridge then stops instead of fighting over the session.
 *   - A QR nobody scans expires and is not regenerated until someone asks again.
 *
 * Phone logins (creds) and a small chat cache live under WA_WEB_BRIDGE_DATA
 * (default ./.sessions), one folder per phone, mode 0700. Logging out deletes it.
 *
 * Run:  node server.mjs   (or pm2 start ecosystem.config.cjs)
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import makeWASocket, {
  Browsers, DisconnectReason, fetchLatestBaileysVersion, getContentType, isJidBroadcast, isJidGroup,
  isJidNewsletter, isJidStatusBroadcast, isLidUser, jidNormalizedUser, makeCacheableSignalKeyStore,
  normalizeMessageContent, useMultiFileAuthState,
} from '@whiskeysockets/baileys'
import pino from 'pino'
import QRCode from 'qrcode'

const HERE = path.dirname(fileURLToPath(import.meta.url))

// ── Config ───────────────────────────────────────────────────────────────────

/** Only WA_WEB_* keys are taken from the app's .env; nothing else is read. */
function loadOwnEnv() {
  const file = process.env.WA_WEB_BRIDGE_ENV_FILE || path.join(HERE, '..', '.env')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { return }
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(WA_WEB_[A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(raw)
    if (!m || process.env[m[1]] !== undefined) continue
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
}
loadOwnEnv()

const SECRET = (process.env.WA_WEB_BRIDGE_SECRET ?? '').trim()
const PORT = Number(process.env.WA_WEB_BRIDGE_PORT || 4815)
const DATA_DIR = path.resolve(HERE, process.env.WA_WEB_BRIDGE_DATA || '.sessions')
const MIN_GAP_MS = Math.max(3000, Number(process.env.WA_WEB_MIN_GAP_MS || 8000))
const JITTER_MS = Math.max(0, Number(process.env.WA_WEB_JITTER_MS || 7000))
const HARD_DAILY_CAP = Math.max(1, Number(process.env.WA_WEB_HARD_DAILY_CAP || 300))
const MAX_BODY_BYTES = 24 * 1024 * 1024
const MAX_DOC_BYTES = 16 * 1024 * 1024
const MSGS_PER_CHAT = 80
const MAX_CHATS = 2000
const VERSION = '1.0.0'

if (SECRET.length < 24) {
  console.error('[wa-web-bridge] WA_WEB_BRIDGE_SECRET is missing or shorter than 24 characters. Not starting.')
  process.exit(1)
}

const logger = pino({ level: process.env.WA_WEB_LOG_LEVEL || 'warn' })
const log = (...a) => console.log(new Date().toISOString(), '[wa-web-bridge]', ...a)
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const num = (v) => (v == null ? 0 : typeof v === 'number' ? v : typeof v.toNumber === 'function' ? v.toNumber() : Number(v) || 0)
const digits = (s) => String(s ?? '').replace(/\D/g, '')
const today = () => new Date().toISOString().slice(0, 10)

// ── Sessions ─────────────────────────────────────────────────────────────────

/** @type {Map<string, any>} */
const sessions = new Map()
const ID_RE = /^[a-z0-9][a-z0-9-]{1,46}$/

function sessionDir(id) { return path.join(DATA_DIR, id) }
function authDir(id) { return path.join(sessionDir(id), 'auth') }

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
  fs.renameSync(tmp, file)
}

function newSession(id, meta) {
  const s = {
    id,
    meta: { id, label: meta.label || id, country: meta.country || null, createdBy: meta.createdBy || null, createdAt: meta.createdAt || new Date().toISOString() },
    sock: null,
    status: 'stopped',          // stopped | connecting | qr | open | qr_expired | logged_out | replaced | banned | error
    qr: null,
    qrDataUrl: null,
    me: null,
    lastError: null,
    attempts: 0,
    stopping: false,
    reconnectTimer: null,
    chats: new Map(),           // jid → { jid, name, ts, unread, archived }
    msgs: new Map(),            // jid → simple messages, oldest first
    contacts: new Map(),        // jid → { name, notify, verifiedName }
    groups: new Map(),          // jid → { subject, participants: [{ jid, phone, admin }], at }
    lidToPn: new Map(),         // lid jid → phone digits
    sentRaw: new Map(),         // message id → content, for WhatsApp's retry requests
    chain: Promise.resolve(),
    lastSendAt: 0,
    sent: { date: today(), count: 0 },
    dirty: false,
  }
  const stored = readJson(path.join(sessionDir(id), 'meta.json'), null)
  if (stored?.sent?.date === today()) s.sent = stored.sent
  loadStore(s)
  return s
}

function saveMeta(s) {
  fs.mkdirSync(sessionDir(s.id), { recursive: true, mode: 0o700 })
  writeJsonAtomic(path.join(sessionDir(s.id), 'meta.json'), { ...s.meta, sent: s.sent })
}

function loadStore(s) {
  const data = readJson(path.join(sessionDir(s.id), 'store.json'), null)
  if (!data) return
  for (const c of data.chats ?? []) s.chats.set(c.jid, c)
  for (const [jid, list] of data.msgs ?? []) s.msgs.set(jid, list)
  for (const [jid, c] of data.contacts ?? []) s.contacts.set(jid, c)
  for (const [jid, g] of data.groups ?? []) s.groups.set(jid, g)
  for (const [lid, pn] of data.lidToPn ?? []) s.lidToPn.set(lid, pn)
}

function saveStore(s) {
  if (!s.dirty || !fs.existsSync(sessionDir(s.id))) return
  s.dirty = false
  try {
    writeJsonAtomic(path.join(sessionDir(s.id), 'store.json'), {
      chats: [...s.chats.values()],
      msgs: [...s.msgs.entries()],
      contacts: [...s.contacts.entries()],
      groups: [...s.groups.entries()],
      lidToPn: [...s.lidToPn.entries()],
    })
  } catch (err) {
    log(`store save failed for ${s.id}:`, err.message)
  }
}

function summary(s, withQr) {
  return {
    id: s.id,
    label: s.meta.label,
    country: s.meta.country,
    createdBy: s.meta.createdBy,
    createdAt: s.meta.createdAt,
    status: s.status,
    me: s.me,
    lastError: s.lastError,
    qrDataUrl: withQr ? s.qrDataUrl : null,
    sentToday: s.sent.date === today() ? s.sent.count : 0,
    hardDailyCap: HARD_DAILY_CAP,
    chats: s.chats.size,
    groups: s.groups.size,
  }
}

// ── Addresses ────────────────────────────────────────────────────────────────

function rememberLid(s, lid, pn) {
  if (!lid || !pn || !isLidUser(lid)) return
  const phone = digits(String(pn).split('@')[0].split(':')[0])
  if (phone.length < 7) return
  const lidJid = jidNormalizedUser(lid)
  if (s.lidToPn.get(lidJid) === phone) return
  s.lidToPn.set(lidJid, phone)
  s.dirty = true
  // A chat first seen under the anonymous id moves to the phone number.
  const pnJid = `${phone}@s.whatsapp.net`
  const lidChat = s.chats.get(lidJid)
  if (lidChat) {
    const into = s.chats.get(pnJid)
    s.chats.set(pnJid, { ...lidChat, ...(into ?? {}), jid: pnJid, ts: Math.max(lidChat.ts || 0, into?.ts || 0), unread: (lidChat.unread || 0) + (into?.unread || 0) })
    s.chats.delete(lidJid)
    const merged = [...(s.msgs.get(pnJid) ?? []), ...(s.msgs.get(lidJid) ?? [])]
    const seen = new Set()
    s.msgs.set(pnJid, merged.filter(m => !seen.has(m.id) && seen.add(m.id)).sort((a, b) => a.ts - b.ts).slice(-MSGS_PER_CHAT))
    s.msgs.delete(lidJid)
  }
}

/** One key per conversation: groups as they are, people by phone number when known. */
function canon(s, jid) {
  if (!jid) return null
  const n = jidNormalizedUser(jid)
  if (isLidUser(n)) {
    const pn = s.lidToPn.get(n)
    return pn ? `${pn}@s.whatsapp.net` : n
  }
  return n
}

function phoneOf(s, jid) {
  if (!jid) return null
  const n = jidNormalizedUser(jid)
  if (n.endsWith('@s.whatsapp.net')) return digits(n.split('@')[0]) || null
  if (isLidUser(n)) return s.lidToPn.get(n) ?? null
  return null
}

const skipJid = (jid) => !jid || isJidStatusBroadcast(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)

// ── Store updates ────────────────────────────────────────────────────────────

const IGNORED = new Set([
  'protocolMessage', 'senderKeyDistributionMessage', 'reactionMessage', 'messageContextInfo',
  'pollUpdateMessage', 'keepInChatMessage', 'encReactionMessage', 'pinInChatMessage',
])
const MEDIA_LABEL = {
  imageMessage: 'Photo', videoMessage: 'Video', audioMessage: 'Voice message', stickerMessage: 'Sticker',
  locationMessage: 'Location', liveLocationMessage: 'Live location', contactMessage: 'Contact',
  contactsArrayMessage: 'Contacts', documentMessage: 'Document', pollCreationMessage: 'Poll',
  pollCreationMessageV3: 'Poll', ptvMessage: 'Video note',
}

function simplify(s, m) {
  const content = normalizeMessageContent(m.message)
  if (!content) return null
  const type = getContentType(content)
  if (!type || IGNORED.has(type)) return null
  const body = content[type] ?? {}
  const text = content.conversation || content.extendedTextMessage?.text || body.caption || ''
  const media = type === 'conversation' || type === 'extendedTextMessage' ? null : (MEDIA_LABEL[type] ?? 'Message')
  const fromMe = Boolean(m.key?.fromMe)
  const senderJid = fromMe ? null : (m.key?.participant || m.key?.remoteJid)
  return {
    id: m.key?.id,
    fromMe,
    ts: num(m.messageTimestamp) || Math.floor(Date.now() / 1000),
    text: String(text).slice(0, 6000),
    media,
    fileName: body.fileName ?? null,
    pollName: body.name ?? null,
    senderPhone: senderJid ? phoneOf(s, senderJid) : null,
    senderName: fromMe ? null : (m.pushName || null),
    status: num(m.status) || null,
  }
}

function touchChat(s, jid, patch) {
  const prev = s.chats.get(jid) ?? { jid, name: null, ts: 0, unread: 0, archived: false }
  s.chats.set(jid, { ...prev, ...patch, jid })
  if (s.chats.size > MAX_CHATS) {
    const oldest = [...s.chats.values()].sort((a, b) => a.ts - b.ts).slice(0, s.chats.size - MAX_CHATS)
    for (const c of oldest) { s.chats.delete(c.jid); s.msgs.delete(c.jid) }
  }
  s.dirty = true
}

function addMessage(s, waMsg, { countUnread }) {
  const remote = waMsg.key?.remoteJid
  if (skipJid(remote)) return
  if (waMsg.key?.remoteJidAlt) rememberLid(s, remote, waMsg.key.remoteJidAlt)
  if (waMsg.key?.participantAlt) rememberLid(s, waMsg.key.participant, waMsg.key.participantAlt)
  const jid = canon(s, remote)
  const simple = simplify(s, waMsg)
  if (!jid || !simple?.id) return
  const list = s.msgs.get(jid) ?? []
  const at = list.findIndex(x => x.id === simple.id)
  if (at >= 0) list[at] = { ...list[at], ...simple, status: Math.max(list[at].status ?? 0, simple.status ?? 0) || null }
  else list.push(simple)
  list.sort((a, b) => a.ts - b.ts)
  s.msgs.set(jid, list.slice(-MSGS_PER_CHAT))
  const chat = s.chats.get(jid)
  const name = !isJidGroup(jid) && !simple.fromMe && simple.senderName && !chat?.name ? { name: simple.senderName } : {}
  touchChat(s, jid, {
    ts: Math.max(chat?.ts ?? 0, simple.ts),
    unread: (chat?.unread ?? 0) + (countUnread && !simple.fromMe && at < 0 ? 1 : 0),
    ...name,
  })
}

function setStatus(s, key, status) {
  const jid = canon(s, key?.remoteJid)
  const list = jid && s.msgs.get(jid)
  const m = list?.find(x => x.id === key.id)
  if (m && status > (m.status ?? 0)) { m.status = status; s.dirty = true }
}

function storeGroup(s, g) {
  if (!g?.id) return
  const prev = s.groups.get(g.id)
  const participants = Array.isArray(g.participants)
    ? g.participants.map(p => {
      if (p.lid && p.phoneNumber) rememberLid(s, p.lid, p.phoneNumber)
      if (isLidUser(p.id) && p.phoneNumber) rememberLid(s, p.id, p.phoneNumber)
      return { jid: p.id, phone: phoneOf(s, p.phoneNumber || p.id), admin: p.admin ?? null }
    })
    : prev?.participants ?? []
  s.groups.set(g.id, {
    subject: g.subject ?? prev?.subject ?? null,
    desc: typeof g.desc === 'string' ? g.desc.slice(0, 500) : prev?.desc ?? null,
    participants,
    at: Date.now(),
  })
  touchChat(s, g.id, { name: g.subject ?? s.chats.get(g.id)?.name ?? null, ts: s.chats.get(g.id)?.ts || num(g.creation) || 0 })
}

function storeContact(s, c) {
  if (!c?.id) return
  if (c.lid && c.phoneNumber) rememberLid(s, c.lid, c.phoneNumber)
  if (isLidUser(c.id) && c.phoneNumber) rememberLid(s, c.id, c.phoneNumber)
  const jid = canon(s, c.id)
  if (!jid || isJidGroup(jid)) return
  const prev = s.contacts.get(jid) ?? {}
  s.contacts.set(jid, {
    name: c.name ?? prev.name ?? null,
    notify: c.notify ?? prev.notify ?? null,
    verifiedName: c.verifiedName ?? prev.verifiedName ?? null,
  })
  s.dirty = true
}

function storeChat(s, c) {
  if (!c?.id || skipJid(c.id)) return
  if (c.lidJid && c.pnJid) rememberLid(s, c.lidJid, c.pnJid)
  const jid = canon(s, c.id)
  if (!jid) return
  const prev = s.chats.get(jid)
  const patch = {}
  if (c.name || c.displayName) patch.name = c.name || c.displayName
  const ts = num(c.conversationTimestamp) || num(c.lastMessageRecvTimestamp)
  if (ts) patch.ts = Math.max(prev?.ts ?? 0, ts)
  if (typeof c.unreadCount === 'number') patch.unread = Math.max(0, c.unreadCount)
  if (typeof c.archived === 'boolean') patch.archived = c.archived
  touchChat(s, jid, patch)
}

async function refreshGroups(s) {
  if (!s.sock || s.status !== 'open') return
  try {
    const all = await s.sock.groupFetchAllParticipating()
    for (const g of Object.values(all ?? {})) storeGroup(s, g)
  } catch (err) {
    log(`group list failed for ${s.id}:`, err.message)
  }
}

async function groupDetail(s, jid) {
  const cached = s.groups.get(jid)
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached
  if (s.sock && s.status === 'open') {
    try { storeGroup(s, await s.sock.groupMetadata(jid)) } catch { /* keep the cached copy */ }
  }
  return s.groups.get(jid) ?? null
}

/** Phone numbers for participants still known only by their anonymous id. */
async function fillLidPhones(s, list) {
  const lidMap = s.sock?.signalRepository?.lidMapping
  if (!lidMap?.getPNForLID) return
  for (const p of list) {
    if (p.phone || !isLidUser(p.jid)) continue
    try {
      const pn = await lidMap.getPNForLID(p.jid)
      if (pn) { rememberLid(s, p.jid, pn); p.phone = phoneOf(s, p.jid) }
    } catch { /* unknown is fine */ }
  }
}

// ── Connection ───────────────────────────────────────────────────────────────

let cachedVersion = null
async function waVersion() {
  if (cachedVersion) return cachedVersion
  try {
    const { version } = await fetchLatestBaileysVersion()
    cachedVersion = version
  } catch { /* the library's built-in version is used */ }
  return cachedVersion
}

async function connect(s) {
  if (s.sock || s.opening) return
  s.opening = true
  clearTimeout(s.reconnectTimer)
  s.stopping = false
  s.status = 'connecting'
  fs.mkdirSync(authDir(s.id), { recursive: true, mode: 0o700 })
  saveMeta(s)

  let state, saveCreds, version
  try {
    ({ state, saveCreds } = await useMultiFileAuthState(authDir(s.id)))
    version = await waVersion()
  } finally {
    s.opening = false
  }
  if (s.stopping) { s.status = 'stopped'; return }
  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
    logger,
    browser: Browsers.ubuntu('OPS Temp WhatsApp'),
    syncFullHistory: false,
    markOnlineOnConnect: false,
    generateHighQualityLinkPreview: false,
    getMessage: async (key) => s.sentRaw.get(key.id) ?? undefined,
  })
  s.sock = sock

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async (u) => {
    if (s.sock !== sock) return
    if (u.qr) {
      s.status = 'qr'
      s.qr = u.qr
      s.qrDataUrl = await QRCode.toDataURL(u.qr, { margin: 1, width: 320 }).catch(() => null)
    }
    if (u.connection === 'open') {
      s.status = 'open'
      s.qr = null
      s.qrDataUrl = null
      s.attempts = 0
      s.lastError = null
      const meJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null
      s.me = { jid: meJid, phone: phoneOf(s, meJid), name: sock.user?.name ?? sock.user?.verifiedName ?? null }
      log(`${s.id}: connected`)
      refreshGroups(s)
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode
      const registered = Boolean(state.creds?.me)
      s.sock = null
      s.qr = null
      s.qrDataUrl = null
      try { sock.ev.removeAllListeners() } catch { /* already gone */ }
      if (s.stopping) { s.status = 'stopped'; return }
      if (code === DisconnectReason.loggedOut) {
        s.status = 'logged_out'
        s.lastError = 'The phone removed this linked device. Scan a new QR to link it again.'
        fs.rmSync(authDir(s.id), { recursive: true, force: true })
        log(`${s.id}: logged out from the phone`)
        return
      }
      if (code === DisconnectReason.connectionReplaced) {
        s.status = 'replaced'
        s.lastError = 'This login was opened somewhere else, so this desk stopped to avoid a tug of war. Press Reconnect when that is closed.'
        log(`${s.id}: connection replaced`)
        return
      }
      if (code === DisconnectReason.forbidden) {
        s.status = 'banned'
        s.lastError = 'WhatsApp refused this number (403). It may be restricted or banned.'
        log(`${s.id}: forbidden`)
        return
      }
      if (!registered && code !== DisconnectReason.restartRequired) {
        s.status = 'qr_expired'
        s.lastError = null
        return
      }
      s.attempts += 1
      const wait = code === DisconnectReason.restartRequired ? 500 : Math.min(60_000, 2000 * 2 ** Math.min(s.attempts, 5))
      s.status = 'connecting'
      s.lastError = `Disconnected (${code ?? 'network'}). Reconnecting in ${Math.round(wait / 1000)} s.`
      s.reconnectTimer = setTimeout(() => connect(s).catch(err => fail(s, err)), wait)
    }
  })

  sock.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings }) => {
    for (const p of lidPnMappings ?? []) rememberLid(s, p.lid, p.pn)
    for (const c of contacts ?? []) storeContact(s, c)
    for (const c of chats ?? []) storeChat(s, c)
    for (const m of messages ?? []) addMessage(s, m, { countUnread: false })
  })
  sock.ev.on('lid-mapping.update', (p) => rememberLid(s, p?.lid, p?.pn))
  sock.ev.on('chats.upsert', (list) => list.forEach(c => storeChat(s, c)))
  sock.ev.on('chats.update', (list) => list.forEach(c => storeChat(s, c)))
  sock.ev.on('chats.delete', (ids) => ids.forEach(id => { const j = canon(s, id); s.chats.delete(j); s.msgs.delete(j); s.dirty = true }))
  sock.ev.on('contacts.upsert', (list) => list.forEach(c => storeContact(s, c)))
  sock.ev.on('contacts.update', (list) => list.forEach(c => storeContact(s, c)))
  sock.ev.on('messages.upsert', ({ messages, type }) => messages.forEach(m => addMessage(s, m, { countUnread: type === 'notify' })))
  sock.ev.on('messages.update', (list) => list.forEach(({ key, update }) => { if (update?.status != null) setStatus(s, key, num(update.status)) }))
  sock.ev.on('message-receipt.update', (list) => list.forEach(({ key, receipt }) => {
    if (receipt?.readTimestamp) setStatus(s, key, 4)
    else if (receipt?.receiptTimestamp) setStatus(s, key, 3)
  }))
  sock.ev.on('groups.upsert', (list) => list.forEach(g => storeGroup(s, g)))
  // A partial update carries no participant list; storeGroup keeps the known one.
  sock.ev.on('groups.update', (list) => list.forEach(g => storeGroup(s, g)))
  sock.ev.on('group-participants.update', ({ id }) => {
    const g = s.groups.get(id)
    if (g) g.at = 0 // re-read on next open
  })
}

function fail(s, err) {
  s.sock = null
  s.status = 'error'
  s.lastError = String(err?.message ?? err).slice(0, 300)
  log(`${s.id}: error`, s.lastError)
}

async function stop(s) {
  s.stopping = true
  clearTimeout(s.reconnectTimer)
  const sock = s.sock
  s.sock = null
  try { sock?.end(undefined) } catch { /* closed */ }
  s.status = 'stopped'
  s.qr = null
  s.qrDataUrl = null
  saveStore(s)
}

async function logout(s) {
  s.stopping = true
  clearTimeout(s.reconnectTimer)
  try { await s.sock?.logout() } catch { /* the phone may already have removed it */ }
  try { s.sock?.end(undefined) } catch { /* closed */ }
  s.sock = null
  sessions.delete(s.id)
  fs.rmSync(sessionDir(s.id), { recursive: true, force: true })
  log(`${s.id}: logged out and removed`)
}

// ── Sending ──────────────────────────────────────────────────────────────────

function toJid(s, body) {
  if (body.jid) {
    const j = String(body.jid)
    if (!/@(s\.whatsapp\.net|g\.us|lid)$/.test(j)) throw httpError(400, 'Not a chat address')
    return isLidUser(j) ? (canon(s, j) ?? j) : j
  }
  const phone = digits(body.phone)
  if (phone.length < 7) throw httpError(400, 'A chat or a full phone number is required')
  return `${phone}@s.whatsapp.net`
}

function send(s, body) {
  const run = async () => {
    if (s.status !== 'open' || !s.sock) throw httpError(409, 'This phone is not connected')
    if (s.sent.date !== today()) s.sent = { date: today(), count: 0 }
    if (s.sent.count >= HARD_DAILY_CAP) throw httpError(429, `This phone reached its hard limit of ${HARD_DAILY_CAP} messages today`)

    const jid = toJid(s, body)
    if (body.phone && !body.jid) {
      const [hit] = await s.sock.onWhatsApp(jid).catch(() => [])
      if (!hit?.exists) throw httpError(404, 'That number is not on WhatsApp')
    }
    if (isJidGroup(jid) && !s.groups.has(jid)) {
      await groupDetail(s, jid)
      if (!s.groups.has(jid)) throw httpError(404, 'This phone is not in that group')
    }

    let content
    const text = typeof body.text === 'string' ? body.text.slice(0, 60000) : ''
    if (body.document?.base64) {
      const buffer = Buffer.from(String(body.document.base64), 'base64')
      if (!buffer.length || buffer.length > MAX_DOC_BYTES) throw httpError(400, 'The file is empty or over 16 MB')
      content = {
        document: buffer,
        mimetype: String(body.document.mimetype || 'application/pdf'),
        fileName: String(body.document.fileName || 'document.pdf').slice(0, 120),
        ...(text ? { caption: text } : {}),
      }
    } else {
      if (!text.trim()) throw httpError(400, 'Nothing to send')
      content = { text }
    }

    // Space sends out like a person would, and show "typing…" first.
    const gap = MIN_GAP_MS + Math.floor(Math.random() * JITTER_MS)
    const wait = s.lastSendAt + gap - Date.now()
    if (wait > 0) await sleep(wait)
    if (s.status !== 'open' || !s.sock) throw httpError(409, 'This phone disconnected before the message went out')
    try {
      await s.sock.sendPresenceUpdate('composing', jid)
      await sleep(Math.min(4500, 900 + text.length * 20))
      await s.sock.sendPresenceUpdate('paused', jid)
    } catch { /* typing is cosmetic */ }

    const sent = await s.sock.sendMessage(jid, content)
    s.lastSendAt = Date.now()
    s.sent.count += 1
    saveMeta(s)
    if (sent?.key?.id && sent.message) {
      s.sentRaw.set(sent.key.id, sent.message)
      if (s.sentRaw.size > 400) s.sentRaw.delete(s.sentRaw.keys().next().value)
      addMessage(s, sent, { countUnread: false })
    }
    return { id: sent?.key?.id ?? null, jid, ts: Math.floor(Date.now() / 1000) }
  }
  const p = s.chain.then(run, run)
  s.chain = p.catch(() => undefined)
  return p
}

// ── Reads for the desk ───────────────────────────────────────────────────────

function chatName(s, jid, chat) {
  if (isJidGroup(jid)) return s.groups.get(jid)?.subject || chat?.name || 'Group'
  const c = s.contacts.get(jid)
  const phone = phoneOf(s, jid)
  return c?.name || chat?.name || c?.notify || c?.verifiedName || (phone ? `+${phone}` : 'Unknown')
}

function lastMessage(s, jid) {
  const list = s.msgs.get(jid)
  const m = list?.[list.length - 1]
  if (!m) return null
  return { fromMe: m.fromMe, text: (m.text || (m.media ? `[${m.media}]` : '')).slice(0, 120), ts: m.ts, status: m.status }
}

function listChats(s, q, limit, onlyGroups) {
  const needle = String(q ?? '').trim().toLowerCase()
  const nd = digits(needle)
  const out = []
  for (const [jid, chat] of s.chats) {
    if (skipJid(jid)) continue
    const isGroup = Boolean(isJidGroup(jid))
    if (onlyGroups && !isGroup) continue
    const name = chatName(s, jid, chat)
    const phone = isGroup ? null : phoneOf(s, jid)
    if (needle && !name.toLowerCase().includes(needle) && !(nd.length >= 4 && phone?.includes(nd))) continue
    const g = isGroup ? s.groups.get(jid) : null
    out.push({
      jid, name, isGroup, phone,
      participants: g?.participants?.length ?? null,
      unread: chat.unread ?? 0,
      archived: Boolean(chat.archived),
      ts: chat.ts ?? 0,
      last: lastMessage(s, jid),
    })
  }
  out.sort((a, b) => (b.last?.ts ?? b.ts) - (a.last?.ts ?? a.ts))
  return out.slice(0, limit)
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

function httpError(status, message) {
  const e = new Error(message)
  e.status = status
  return e
}

function authorised(req) {
  const given = Buffer.from(String(req.headers['x-bridge-secret'] ?? ''))
  const want = Buffer.from(SECRET)
  return given.length === want.length && crypto.timingSafeEqual(given, want)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const parts = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) { reject(httpError(413, 'Request too large')); req.destroy(); return }
      parts.push(chunk)
    })
    req.on('end', () => {
      if (!parts.length) return resolve({})
      try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))) } catch { reject(httpError(400, 'Bad JSON')) }
    })
    req.on('error', reject)
  })
}

function reply(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

function getSession(id) {
  const s = sessions.get(id)
  if (!s) throw httpError(404, 'No such phone')
  return s
}

async function route(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1')
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  const method = req.method

  if (parts[0] === 'health' && method === 'GET') return { ok: true, version: VERSION, sessions: sessions.size }
  if (parts[0] !== 'sessions') throw httpError(404, 'Not found')

  if (parts.length === 1) {
    if (method === 'GET') return { sessions: [...sessions.values()].map(s => summary(s, url.searchParams.get('qr') === '1')) }
    if (method === 'POST') {
      const body = await readBody(req)
      const id = String(body.id ?? '')
      if (!ID_RE.test(id)) throw httpError(400, 'Bad phone id')
      if (sessions.has(id)) throw httpError(409, 'That phone id already exists')
      const s = newSession(id, { label: String(body.label ?? '').slice(0, 80) || id, country: body.country ? String(body.country).slice(0, 32) : null, createdBy: body.createdBy ? String(body.createdBy).slice(0, 120) : null })
      sessions.set(id, s)
      saveMeta(s)
      connect(s).catch(err => fail(s, err))
      return summary(s, true)
    }
  }

  const s = getSession(parts[1])

  if (parts.length === 2) {
    if (method === 'GET') return summary(s, true)
    if (method === 'PATCH') {
      const body = await readBody(req)
      if (typeof body.label === 'string' && body.label.trim()) s.meta.label = body.label.trim().slice(0, 80)
      if (body.country !== undefined) s.meta.country = body.country ? String(body.country).slice(0, 32) : null
      saveMeta(s)
      return summary(s, false)
    }
  }

  if (parts.length === 3 && method === 'POST') {
    if (parts[2] === 'start') {
      // Already up, or a socket is live and showing a QR: nothing to do.
      if (s.sock || s.opening) return summary(s, true)
      // Waiting out a reconnect back-off, expired QR, stopped, replaced…: go now.
      clearTimeout(s.reconnectTimer)
      s.lastError = null
      await connect(s).catch(err => fail(s, err))
      await sleep(1500) // usually long enough for the first QR to arrive
      return summary(s, true)
    }
    if (parts[2] === 'stop') { await stop(s); return summary(s, false) }
    if (parts[2] === 'logout') { await logout(s); return { ok: true } }
    if (parts[2] === 'refresh-groups') { await refreshGroups(s); return { groups: s.groups.size } }
    if (parts[2] === 'send') return send(s, await readBody(req))
  }

  if (parts[2] === 'chats') {
    if (parts.length === 3 && method === 'GET') {
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 300)))
      return { chats: listChats(s, url.searchParams.get('q'), limit, url.searchParams.get('groups') === '1') }
    }
    const jid = canon(s, parts[3])
    if (!jid) throw httpError(400, 'Bad chat')
    if (parts.length === 4 && method === 'GET') {
      const isGroup = Boolean(isJidGroup(jid))
      const g = isGroup ? await groupDetail(s, jid) : null
      const participants = g ? g.participants.map(p => ({ ...p })) : []
      await fillLidPhones(s, participants)
      return {
        jid, isGroup, name: chatName(s, jid, s.chats.get(jid)),
        phone: isGroup ? null : phoneOf(s, jid),
        desc: g?.desc ?? null,
        participants,
      }
    }
    if (parts.length === 5 && parts[4] === 'messages' && method === 'GET') {
      const limit = Math.min(MSGS_PER_CHAT, Math.max(1, Number(url.searchParams.get('limit') || 60)))
      return { jid, name: chatName(s, jid, s.chats.get(jid)), messages: (s.msgs.get(jid) ?? []).slice(-limit) }
    }
    if (parts.length === 5 && parts[4] === 'seen' && method === 'POST') {
      const chat = s.chats.get(jid)
      if (chat && chat.unread) { chat.unread = 0; s.dirty = true }
      return { ok: true }
    }
  }

  throw httpError(404, 'Not found')
}

const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host ?? '').split(':')[0]
  if (host !== '127.0.0.1' && host !== 'localhost') return reply(res, 403, { error: 'Local calls only' })
  if (!authorised(req)) return reply(res, 401, { error: 'Unauthorised' })
  try {
    reply(res, 200, await route(req, res))
  } catch (err) {
    const status = err?.status ?? 500
    if (status >= 500) log('request failed:', req.method, req.url?.split('?')[0], err?.message)
    reply(res, status, { error: String(err?.message ?? 'Failed').slice(0, 300) })
  }
})

// ── Boot ─────────────────────────────────────────────────────────────────────

server.on('error', (err) => {
  console.error(`[wa-web-bridge] cannot listen on 127.0.0.1:${PORT}: ${err.message}. Is another copy already running?`)
  process.exit(1)
})

server.listen(PORT, '127.0.0.1', () => {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
  log(`listening on 127.0.0.1:${PORT}, data in ${DATA_DIR}`)
  // Reconnect phones that were linked before. A folder without a login waits
  // for someone to ask for a QR, so nothing is generated unseen.
  for (const id of fs.readdirSync(DATA_DIR)) {
    if (!ID_RE.test(id)) continue
    const meta = readJson(path.join(sessionDir(id), 'meta.json'), null)
    if (!meta) continue
    const s = newSession(id, meta)
    sessions.set(id, s)
    if (fs.existsSync(path.join(authDir(id), 'creds.json'))) connect(s).catch(err => fail(s, err))
  }
})

setInterval(() => sessions.forEach(saveStore), 20_000).unref()
setInterval(() => sessions.forEach(s => { if (s.status === 'open') refreshGroups(s) }), 30 * 60_000).unref()

function shutdown() {
  log('shutting down')
  for (const s of sessions.values()) {
    s.stopping = true
    clearTimeout(s.reconnectTimer)
    saveStore(s)
    try { s.sock?.end(undefined) } catch { /* closed */ }
  }
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
