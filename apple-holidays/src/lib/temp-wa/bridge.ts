/**
 * Talks to the Temp WhatsApp bridge (wa-web-bridge/server.mjs) over 127.0.0.1.
 * Server-only. When the bridge is not set up or not running, every call fails
 * with a BridgeError the routes turn into a calm "not available" answer; nothing
 * else in the app depends on it.
 */
export class BridgeError extends Error {
  constructor(message: string, readonly status: number, readonly code: 'not-configured' | 'offline' | 'bridge' = 'bridge') {
    super(message)
  }
}

const secret = () => (process.env.WA_WEB_BRIDGE_SECRET ?? '').trim()
const base = () => `http://127.0.0.1:${Number(process.env.WA_WEB_BRIDGE_PORT || 4815)}`

export const bridgeConfigured = () => secret().length >= 24

export async function bridgeCall<T>(
  path: string,
  init: { method?: 'GET' | 'POST' | 'PATCH'; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  if (!bridgeConfigured()) {
    throw new BridgeError('Temp WhatsApp is not set up on this server yet (WA_WEB_BRIDGE_SECRET is missing).', 503, 'not-configured')
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 15_000)
  let res: Response
  try {
    res = await fetch(`${base()}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        'x-bridge-secret': secret(),
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: ctrl.signal,
      cache: 'no-store',
    })
  } catch (err) {
    const aborted = (err as { name?: string })?.name === 'AbortError'
    throw new BridgeError(
      aborted ? 'The Temp WhatsApp service took too long to answer.' : 'The Temp WhatsApp service is not running on this server.',
      aborted ? 504 : 503, 'offline',
    )
  } finally {
    clearTimeout(timer)
  }
  const json = await res.json().catch(() => ({})) as { error?: string }
  if (!res.ok) throw new BridgeError(json.error ?? `Temp WhatsApp service error ${res.status}`, res.status)
  return json as T
}

export const enc = encodeURIComponent
