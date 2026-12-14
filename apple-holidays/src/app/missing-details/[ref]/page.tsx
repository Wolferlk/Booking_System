'use client'

/**
 * Public "add your missing travel details" form — opened from the email /
 * WhatsApp link. No login; the signed ?t= token is checked server-side.
 * Shows only what is missing for this booking. A ticket photo / PDF can be
 * read by AI to pre-fill the flight rows, which the guest checks before saving.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'next/navigation'

type Key = 'arrival_flight' | 'departure_flight' | 'own_hotel' | 'guest_phone' | 'guest_email'
interface Missing { key: Key; detail: string; stayId: string | null; city: string | null; checkIn: string | null; checkOut: string | null }
interface View {
  bookingRef: string; firstName: string | null; destination: string | null; arrival: string; departure: string
  daysToGo: number; tripOver: boolean; missing: Missing[]; signature: string
}
interface FlightRow { id: number; direction: 'arrival' | 'departure' | 'other'; flightNo: string; date: string; fromApt: string; toApt: string; depTime: string; arrTime: string; airline: string }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pretty = (s: string | null) => {
  if (!s) return ''
  const [y, m, d] = s.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

let seq = 1
const blankFlight = (direction: FlightRow['direction'], date: string): FlightRow =>
  ({ id: seq++, direction, flightNo: '', date, fromApt: '', toApt: '', depTime: '', arrTime: '', airline: '' })

const input = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-[15px] text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20'
const label = 'block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1'

export default function MissingDetailsForm() {
  const params = useParams<{ ref: string }>()
  const sp = useSearchParams()
  const token = sp.get('t') ?? ''
  const ref = decodeURIComponent(params.ref)
  const api = `/api/public/missing-details/${encodeURIComponent(ref)}?t=${encodeURIComponent(token)}`

  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [flights, setFlights] = useState<FlightRow[]>([])
  const [hotels, setHotels] = useState<Record<string, { hotel: string; address: string; phone: string }>>({})
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [readNote, setReadNote] = useState<string | null>(null)
  const [result, setResult] = useState<{ applied: string[]; skipped: string[] } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const prime = useCallback((v: View) => {
    const rows: FlightRow[] = []
    if (v.missing.some(m => m.key === 'arrival_flight')) rows.push(blankFlight('arrival', v.arrival))
    if (v.missing.some(m => m.key === 'departure_flight')) rows.push(blankFlight('departure', v.departure))
    setFlights(rows)
    setHotels(Object.fromEntries(v.missing.filter(m => m.key === 'own_hotel' && m.stayId).map(m => [m.stayId!, { hotel: '', address: '', phone: '' }])))
  }, [])

  useEffect(() => {
    fetch(api).then(r => r.json()).then(j => {
      if (!j.success) { setError(j.error ?? 'This link is not valid.'); return }
      setView(j.data); prime(j.data)
    }).catch(() => setError('Could not open the form — please check your connection.'))
  }, [api, prime])

  const needs = useMemo(() => new Set(view?.missing.map(m => m.key) ?? []), [view])
  const stays = view?.missing.filter(m => m.key === 'own_hotel') ?? []

  async function readTicket(file: File) {
    setReading(true); setReadNote(null)
    try {
      const fd = new FormData(); fd.append('file', file)
      const j = await fetch(`/api/public/missing-details/${encodeURIComponent(ref)}/ticket?t=${encodeURIComponent(token)}`, { method: 'POST', body: fd }).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      const found = (j.data.flights ?? []) as Partial<FlightRow>[]
      if (!found.length) { setReadNote('No flights could be read from that file — please type them below.'); return }
      const rows: FlightRow[] = found.map(f => {
        const date = String(f.date ?? '')
        const dir: FlightRow['direction'] = view && date && Math.abs(Date.parse(date) - Date.parse(view.arrival)) <= 2 * 86400000 ? 'arrival'
          : view && date && Math.abs(Date.parse(date) - Date.parse(view.departure)) <= 1 * 86400000 ? 'departure' : 'other'
        return { id: seq++, direction: dir, flightNo: String(f.flightNo ?? ''), date, fromApt: String(f.fromApt ?? ''), toApt: String(f.toApt ?? ''), depTime: String(f.depTime ?? ''), arrTime: String(f.arrTime ?? ''), airline: String(f.airline ?? '') }
      })
      // Replace the empty placeholder rows, keep anything already typed.
      setFlights(prev => [...prev.filter(r => r.flightNo.trim()), ...rows])
      setReadNote(`✨ ${rows.length} flight${rows.length > 1 ? 's' : ''} read from your ticket — please check them below.`)
    } catch (e) {
      setReadNote(e instanceof Error ? e.message : 'Could not read that file.')
    } finally {
      setReading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function submit() {
    if (!view) return
    setBusy(true); setResult(null)
    const details = {
      guestEmail: needs.has('guest_email') ? email.trim() : undefined,
      guestPhone: needs.has('guest_phone') ? phone.trim() : undefined,
      flights: flights.filter(f => f.flightNo.trim() && f.date).map(f => ({ ...f, flightNo: f.flightNo.trim() })),
      hotels: Object.entries(hotels).filter(([, h]) => h.hotel.trim()).map(([stayId, h]) => ({ stayId, ...h })),
    }
    try {
      const j = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ details }) }).then(r => r.json())
      if (!j.success) throw new Error(j.error)
      setResult({ applied: j.data.applied, skipped: j.data.skipped })
      setView(j.data.view); prime(j.data.view)
      setPhone(''); setEmail('')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e) {
      setResult({ applied: [], skipped: [e instanceof Error ? e.message : 'Could not save — please try again.'] })
    } finally { setBusy(false) }
  }

  if (error) {
    return (
      <Shell>
        <div className="text-center py-16">
          <div className="text-5xl mb-3">🔒</div>
          <p className="text-lg font-semibold text-slate-800">{error}</p>
          <p className="text-sm text-slate-500 mt-2">Please use the latest link from our email or WhatsApp, or simply reply to our email.</p>
        </div>
      </Shell>
    )
  }
  if (!view) {
    return <Shell><div className="py-24 text-center text-slate-400 animate-pulse">Loading your trip…</div></Shell>
  }

  const done = view.missing.length === 0
  const canSubmit = (needs.has('guest_email') && email.trim()) || (needs.has('guest_phone') && phone.trim())
    || flights.some(f => f.flightNo.trim() && f.date) || Object.values(hotels).some(h => h.hotel.trim())

  return (
    <Shell>
      {/* Header */}
      <div className="rounded-3xl bg-gradient-to-br from-teal-600 to-cyan-700 p-6 text-white shadow-lg">
        <p className="text-xs uppercase tracking-[0.2em] opacity-80">Booking {view.bookingRef}</p>
        <h1 className="mt-1 text-2xl font-bold leading-tight">
          {done ? 'All set — thank you!' : `Hi${view.firstName ? ` ${view.firstName}` : ''}, a few details for your trip`}
        </h1>
        <p className="mt-2 text-sm opacity-90">
          {pretty(view.arrival)} → {pretty(view.departure)}{view.destination ? ` · ${view.destination}` : ''}
        </p>
        {!view.tripOver && view.daysToGo >= 0 && (
          <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-sm font-semibold">
            ✈️ {view.daysToGo === 0 ? 'Your trip starts today' : view.daysToGo === 1 ? 'Your trip starts tomorrow' : `${view.daysToGo} days to go`}
          </div>
        )}
      </div>

      {result && (
        <div className={`mt-4 rounded-2xl border p-4 text-sm ${result.applied.length ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
          {result.applied.length > 0 && (
            <>
              <p className="font-semibold text-emerald-800">Saved to your booking ✓</p>
              <ul className="mt-1 list-disc pl-5 text-emerald-900">{result.applied.map(a => <li key={a}>{a}</li>)}</ul>
            </>
          )}
          {result.skipped.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-amber-900">{result.skipped.map(a => <li key={a}>{a}</li>)}</ul>
          )}
        </div>
      )}

      {done ? (
        <div className="mt-6 rounded-3xl border border-emerald-200 bg-white p-8 text-center shadow-sm">
          <div className="text-6xl">🎉</div>
          <p className="mt-3 text-lg font-semibold text-slate-800">We have everything we need.</p>
          <p className="mt-1 text-sm text-slate-500">Our team will take care of your airport pick-up and transfers. Have a wonderful trip!</p>
        </div>
      ) : (
        <>
          {/* What is missing */}
          <div className="mt-5 flex flex-wrap gap-2">
            {view.missing.map((m, i) => (
              <span key={i} className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700">
                {m.key === 'arrival_flight' ? '🛬 Arrival flight' : m.key === 'departure_flight' ? '🛫 Departure flight'
                  : m.key === 'own_hotel' ? `🏨 Hotel · ${m.city}` : m.key === 'guest_phone' ? '📞 Mobile number' : '✉️ Email'}
              </span>
            ))}
          </div>

          {/* Flights */}
          {(needs.has('arrival_flight') || needs.has('departure_flight')) && (
            <Section title="Your flights" icon="✈️" hint="We use these to time your airport pick-up and drop.">
              <button type="button" onClick={() => fileRef.current?.click()} disabled={reading}
                className="mb-4 flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-teal-300 bg-teal-50/60 px-4 py-5 text-sm font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-60">
                {reading ? '⏳ Reading your ticket…' : '📷 Upload a photo or PDF of your ticket — we fill it in for you'}
              </button>
              <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) void readTicket(f) }} />
              {readNote && <p className="mb-3 text-sm text-teal-800">{readNote}</p>}

              <div className="space-y-4">
                {flights.map((f, idx) => (
                  <div key={f.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <select value={f.direction} onChange={e => setFlights(fs => fs.map(x => x.id === f.id ? { ...x, direction: e.target.value as FlightRow['direction'] } : x))}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm font-semibold text-slate-700">
                        <option value="arrival">🛬 Arrival flight</option>
                        <option value="departure">🛫 Departure flight</option>
                        <option value="other">✈️ Other flight</option>
                      </select>
                      {flights.length > 1 && (
                        <button type="button" onClick={() => setFlights(fs => fs.filter(x => x.id !== f.id))} className="text-xs font-semibold text-rose-600">Remove</button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div><label className={label}>Flight no.</label><input className={input} placeholder="e.g. VN 123" value={f.flightNo} onChange={e => setFlights(fs => fs.map(x => x.id === f.id ? { ...x, flightNo: e.target.value } : x))} /></div>
                      <div><label className={label}>Date</label><input type="date" className={input} value={f.date} onChange={e => setFlights(fs => fs.map(x => x.id === f.id ? { ...x, date: e.target.value } : x))} /></div>
                      <div><label className={label}>From</label><input className={input} placeholder="Airport / city" value={f.fromApt} onChange={e => setFlights(fs => fs.map(x => x.id === f.id ? { ...x, fromApt: e.target.value } : x))} /></div>
                      <div><label className={label}>To</label><input className={input} placeholder="Airport / city" value={f.toApt} onChange={e => setFlights(fs => fs.map(x => x.id === f.id ? { ...x, toApt: e.target.value } : x))} /></div>
                      <div><label className={label}>Departs</label><input type="time" className={input} value={f.depTime} onChange={e => setFlights(fs => fs.map(x => x.id === f.id ? { ...x, depTime: e.target.value } : x))} /></div>
                      <div><label className={label}>Lands</label><input type="time" className={input} value={f.arrTime} onChange={e => setFlights(fs => fs.map(x => x.id === f.id ? { ...x, arrTime: e.target.value } : x))} /></div>
                    </div>
                    {idx === 0 && <p className="mt-2 text-[11px] text-slate-400">Local times as printed on the ticket.</p>}
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => setFlights(fs => [...fs, blankFlight('other', '')])}
                className="mt-3 text-sm font-semibold text-teal-700">+ Add another flight</button>
            </Section>
          )}

          {/* Own-arrangement hotels */}
          {stays.length > 0 && (
            <Section title="Hotels you booked yourselves" icon="🏨" hint="So our driver knows where to pick you up and drop you off.">
              <div className="space-y-4">
                {stays.map(s => (
                  <div key={s.stayId!} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                    <p className="mb-3 text-sm font-semibold text-slate-800">{s.city} <span className="font-normal text-slate-500">· {pretty(s.checkIn)} → {pretty(s.checkOut)}</span></p>
                    <div className="space-y-3">
                      <div><label className={label}>Hotel name</label><input className={input} placeholder="Hotel name" value={hotels[s.stayId!]?.hotel ?? ''} onChange={e => setHotels(h => ({ ...h, [s.stayId!]: { ...h[s.stayId!], hotel: e.target.value } }))} /></div>
                      <div><label className={label}>Address (optional)</label><input className={input} placeholder="Street, area" value={hotels[s.stayId!]?.address ?? ''} onChange={e => setHotels(h => ({ ...h, [s.stayId!]: { ...h[s.stayId!], address: e.target.value } }))} /></div>
                      <div><label className={label}>Hotel phone (optional)</label><input className={input} placeholder="+84 …" value={hotels[s.stayId!]?.phone ?? ''} onChange={e => setHotels(h => ({ ...h, [s.stayId!]: { ...h[s.stayId!], phone: e.target.value } }))} /></div>
                    </div>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {/* Contact */}
          {(needs.has('guest_phone') || needs.has('guest_email')) && (
            <Section title="How we reach you on the trip" icon="📱" hint="Your driver and our 24/7 team use this during the tour.">
              <div className="space-y-3">
                {needs.has('guest_phone') && (
                  <div><label className={label}>Mobile / WhatsApp (with country code)</label><input className={input} inputMode="tel" placeholder="+94 77 123 4567" value={phone} onChange={e => setPhone(e.target.value)} /></div>
                )}
                {needs.has('guest_email') && (
                  <div><label className={label}>Email</label><input className={input} type="email" inputMode="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} /></div>
                )}
              </div>
            </Section>
          )}

          <div className="sticky bottom-0 mt-6 -mx-4 bg-gradient-to-t from-slate-100 via-slate-100 to-transparent px-4 pb-5 pt-6">
            <button type="button" onClick={submit} disabled={busy || !canSubmit}
              className="w-full rounded-2xl bg-teal-600 py-4 text-base font-bold text-white shadow-lg shadow-teal-600/30 transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50">
              {busy ? 'Saving…' : 'Save details'}
            </button>
            <p className="mt-2 text-center text-xs text-slate-500">You can save part now and come back to this link later.</p>
          </div>
        </>
      )}

      <p className="mt-8 text-center text-xs text-slate-400">— {view.signature} · booking {view.bookingRef}</p>
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="min-h-screen bg-slate-100"><div className="mx-auto max-w-xl px-4 py-6">{children}</div></main>
}

function Section({ title, icon, hint, children }: { title: string; icon: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-bold text-slate-900">{icon} {title}</h2>
      <p className="mb-4 mt-0.5 text-sm text-slate-500">{hint}</p>
      {children}
    </section>
  )
}
