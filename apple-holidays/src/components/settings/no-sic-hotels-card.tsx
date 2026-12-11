'use client'

/**
 * Hotels with no SIC — hotels the shared (SIC) coach does not pick up from.
 * On a movement at one of them the agenda editor does not offer "SIC Tour" /
 * "SIC Transfer" (QA #24). One JSON row (`no_sic_hotels`, lib/no-sic-hotels.ts);
 * the card keeps a draft and saves it in one go. Saved charts are not changed.
 */

import { useEffect, useMemo, useState } from 'react'
import { BusFront, Plus, Save, Search, Trash2 } from 'lucide-react'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import {
  NO_SIC_HOTELS_KEY, namesHotel, parseNoSicHotels, type NoSicHotel, type NoSicHotelSettings,
} from '@/lib/no-sic-hotels'

interface Props {
  settings: { no_sic_hotels?: string }
  saving: string | null
  onSave: (key: string, value: string) => Promise<void>
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={label} title={label}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full transition-colors ${on ? 'bg-emerald-600' : 'bg-slate-300'}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  )
}

const newId = () => `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export default function NoSicHotelsCard({ settings, saving, onSave }: Props) {
  const stored = useMemo(() => parseNoSicHotels(settings.no_sic_hotels), [settings.no_sic_hotels])
  const [draft, setDraft] = useState<NoSicHotelSettings>(stored)
  const [probe, setProbe] = useState('')
  useEffect(() => { setDraft(stored) }, [stored])

  // Rows without a hotel name are dropped on save (parseNoSicHotels), so compare the cleaned draft.
  const cleaned: NoSicHotelSettings = { ...draft, hotels: draft.hotels.map(h => ({ ...h, hotel: h.hotel.trim(), city: h.city.trim(), note: h.note.trim() })).filter(h => h.hotel) }
  const dirty = JSON.stringify(cleaned) !== JSON.stringify(stored)
  const onCount = cleaned.hotels.filter(h => h.enabled).length

  const setHotel = (id: string, patch: Partial<NoSicHotel>) =>
    setDraft(d => ({ ...d, hotels: d.hotels.map(h => (h.id === id ? { ...h, ...patch } : h)) }))
  const add = () => setDraft(d => ({ ...d, hotels: [...d.hotels, { id: newId(), hotel: '', city: '', note: '', enabled: true }] }))
  const remove = (id: string) => setDraft(d => ({ ...d, hotels: d.hotels.filter(h => h.id !== id) }))

  const probeHit = probe.trim() && draft.enabled
    ? draft.hotels.find(h => h.enabled && h.hotel.trim() && namesHotel(h.hotel, probe))
    : undefined
  const field = 'form-input text-xs py-1.5 w-full'

  return (
    <Card>
      <CardHeader>
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <BusFront className="w-4 h-4 text-slate-400" /> Hotels with no SIC
        </h3>
        <p className="mt-1 text-[11.5px] text-slate-500">
          The shared (SIC) coach does not pick up from these hotels. On a movement at one of them the agenda editor does not
          offer <b>SIC Tour</b> or <b>SIC Transfer</b>; use <b>Private Transfer + SIC Tour</b> or <b>Private Transfer</b>.
          A movement is &quot;at&quot; a hotel when the guest stays there that night, or the hotel is its From / To.
        </p>
      </CardHeader>
      <CardBody className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5">
          <div>
            <p className="text-[12.5px] font-semibold text-slate-800">Hide SIC options for these hotels</p>
            <p className="text-[11px] text-slate-500">Off = every movement offers SIC as before. Saved charts are never changed.</p>
          </div>
          <Switch on={draft.enabled} onChange={v => setDraft(d => ({ ...d, enabled: v }))} label={draft.enabled ? 'Turn off' : 'Turn on'} />
        </div>

        <div className="space-y-1.5">
          {draft.hotels.length === 0 && (
            <p className="text-[12px] text-slate-500">No hotels yet. Add the hotels the SIC coach does not go to.</p>
          )}
          {draft.hotels.map(h => (
            <div key={h.id} className={`rounded-lg border px-2.5 py-2 ${h.enabled ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50'} ${!h.hotel.trim() ? 'border-rose-300' : ''}`}>
              <div className="flex items-start gap-2.5">
                <div className="pt-1.5"><Switch on={h.enabled} onChange={v => setHotel(h.id, { enabled: v })} label={h.enabled ? 'Turn off' : 'Turn on'} /></div>
                <div className={`flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-[2fr_1fr_2fr] gap-2 ${h.enabled ? '' : 'opacity-60'}`}>
                  <input className={field} value={h.hotel} onChange={e => setHotel(h.id, { hotel: e.target.value })} placeholder="Hotel name, e.g. Vinpearl Resort & Spa Phu Quoc" />
                  <input className={field} value={h.city} onChange={e => setHotel(h.id, { city: e.target.value })} placeholder="City (optional)" />
                  <input className={field} value={h.note} onChange={e => setHotel(h.id, { note: e.target.value })} placeholder="Note (optional), e.g. outside pickup zone" />
                </div>
                <button type="button" onClick={() => remove(h.id)} className="mt-1 p-1 rounded hover:bg-rose-50 text-rose-500" title="Delete"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          ))}
          <button type="button" onClick={add} className="mt-1 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100">
            <Plus className="w-3.5 h-3.5" /> Add hotel
          </button>
          <p className="text-[10.5px] text-slate-500">
            Matching ignores case, accents and words like “Hotel”, “Resort”, “Spa”, “&amp;”: every other word of the name must be in the booking&apos;s hotel (or the movement&apos;s From / To).
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-1.5">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <Search className="w-3.5 h-3.5" /> Test a hotel name
          </p>
          <input className={field} value={probe} onChange={e => setProbe(e.target.value)} placeholder="Paste the hotel as it is on a booking" />
          {probe.trim() && (
            <p className="text-[12px] text-slate-700">
              {!draft.enabled ? 'Switched off — SIC stays available.'
                : probeHit ? <>→ No SIC: <b>{probeHit.hotel}</b>{probeHit.city ? ` (${probeHit.city})` : ''}</>
                  : 'Not on the list — SIC stays available.'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-slate-500">
            {onCount} of {cleaned.hotels.length} hotels on.
            {draft.hotels.length > cleaned.hotels.length && <span className="text-rose-600"> Rows without a hotel name are dropped on save.</span>}
          </p>
          <button
            type="button"
            onClick={() => void onSave(NO_SIC_HOTELS_KEY, JSON.stringify(cleaned))}
            disabled={!dirty || saving === NO_SIC_HOTELS_KEY}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-brand-500 hover:bg-brand-600 disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" /> {saving === NO_SIC_HOTELS_KEY ? 'Saving…' : dirty ? 'Save hotels' : 'Saved'}
          </button>
        </div>
      </CardBody>
    </Card>
  )
}
