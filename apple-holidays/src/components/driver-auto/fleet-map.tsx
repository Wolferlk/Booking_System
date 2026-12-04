'use client'

/**
 * Driver-Auto fleet map — one pin per app driver of the country, coloured by
 * what they are doing, and the GPS route of the selected driver's day.
 * Leaflet is imported inside the effect so it never reaches the server render
 * (same approach as components/driver-app/drivers-map.tsx).
 */
import { useEffect, useRef } from 'react'
import type { Map as LeafletMap, LayerGroup } from 'leaflet'
import 'leaflet/dist/leaflet.css'

export type PinState = 'DRIVING' | 'PAUSED' | 'SILENT' | 'ENDED'

export interface FleetPin {
  id: string
  name: string
  lat: number
  lng: number
  state: PinState
  label: string
}

export const PIN_COLOR: Record<PinState, string> = {
  DRIVING: '#10b981',
  PAUSED: '#6366f1',
  SILENT: '#f59e0b',
  ENDED: '#94a3b8',
}

const CENTER: Record<string, [number, number, number]> = {
  SRILANKA: [7.8731, 80.7718, 7],
  VIETNAM: [16.0471, 106.2, 5],
  SINGAPORE: [1.3521, 103.8198, 11],
  MALAYSIA: [4.2105, 101.9758, 6],
}

export default function FleetMap({
  pins, track, selected, onSelect, country, height,
}: {
  pins: FleetPin[]
  track: { lat: number; lng: number }[] | null
  selected: string | null
  onSelect: (id: string) => void
  country: string
  height: string
}) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<LeafletMap | null>(null)
  const layer = useRef<LayerGroup | null>(null)
  const L = useRef<typeof import('leaflet') | null>(null)
  // Fit to the pins only when the set of pins / the selection changes, not on every poll.
  const lastFit = useRef('')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const leaflet = await import('leaflet')
      if (cancelled || !el.current || map.current) return
      L.current = leaflet
      const [lat, lng, z] = CENTER[country] ?? CENTER.SRILANKA
      map.current = leaflet.map(el.current, { zoomControl: true }).setView([lat, lng], z)
      leaflet.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap', maxZoom: 18,
      }).addTo(map.current)
      layer.current = leaflet.layerGroup().addTo(map.current)
      draw()
    })()
    return () => { cancelled = true; map.current?.remove(); map.current = null; lastFit.current = '' }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The container changes size when going full screen.
  useEffect(() => {
    const t = window.setTimeout(() => map.current?.invalidateSize(), 120)
    return () => window.clearTimeout(t)
  }, [height])

  useEffect(() => {
    if (!map.current) return
    const [lat, lng, z] = CENTER[country] ?? CENTER.SRILANKA
    lastFit.current = ''
    map.current.setView([lat, lng], z)
    draw()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country])

  useEffect(draw, [pins, track, selected]) // eslint-disable-line react-hooks/exhaustive-deps

  function draw() {
    const leaflet = L.current
    if (!leaflet || !map.current || !layer.current) return
    layer.current.clearLayers()
    const bounds: [number, number][] = []
    if (track && track.length > 1) {
      const line = track.map(p => [p.lat, p.lng] as [number, number])
      leaflet.polyline(line, { color: '#e11d48', weight: 4, opacity: 0.8 }).addTo(layer.current)
      leaflet.circleMarker(line[0], { radius: 5, color: '#0f172a', fillColor: '#fff', fillOpacity: 1, weight: 2 })
        .bindTooltip('Day start').addTo(layer.current)
    }
    for (const p of pins) {
      const isSel = p.id === selected
      const color = PIN_COLOR[p.state]
      const esc = p.name.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!))
      const icon = leaflet.divIcon({
        className: '',
        html: `<div style="background:${color};color:#fff;border:${isSel ? 3 : 2}px solid ${isSel ? '#0f172a' : '#fff'};border-radius:9999px;padding:2px 8px;font:600 11px system-ui;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.3);transform:translate(-50%,-50%);display:inline-block">${p.state === 'ENDED' ? '⏹' : p.state === 'PAUSED' ? '⏸' : '🚗'} ${esc.split(' ')[0]}</div>`,
        iconSize: [0, 0],
      })
      leaflet.marker([p.lat, p.lng], { icon, zIndexOffset: isSel ? 1000 : p.state === 'ENDED' ? -100 : 0 })
        .addTo(layer.current).bindTooltip(p.label).on('click', () => onSelect(p.id))
      bounds.push([p.lat, p.lng])
    }
    const fitKey = `${selected ?? ''}|${track?.length ?? 0}|${pins.map(p => p.id).sort().join(',')}`
    if (fitKey === lastFit.current) return
    lastFit.current = fitKey
    const sel = pins.find(p => p.id === selected)
    if (sel && track && track.length > 1) {
      map.current.fitBounds([...track.map(p => [p.lat, p.lng] as [number, number]), [sel.lat, sel.lng]], { padding: [40, 40], maxZoom: 14 })
    } else if (sel) {
      map.current.setView([sel.lat, sel.lng], Math.max(map.current.getZoom(), 12))
    } else if (bounds.length) {
      map.current.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 })
    }
  }

  return <div ref={el} style={{ height }} className="z-0 w-full overflow-hidden rounded-xl border border-slate-200" />
}
