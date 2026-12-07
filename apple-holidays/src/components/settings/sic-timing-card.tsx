'use client'

/**
 * VN SIC Pickup Times — the desk's "SIC TOUR PICK-UP TIMES (Movement Chart)"
 * sheet as a list of conditions an admin can switch off, edit, reorder and add
 * to. One JSON row (`sic_timing_rules`, lib/sic-timing-rules.ts); the card keeps
 * a draft and saves it in one go, like Airport Pickup Timings.
 *
 * Used by AI chart generation for Vietnam bookings and by the agenda editor's
 * "Apply SIC times" button. Existing saved charts are never changed by a save here.
 */

import { useEffect, useMemo, useState } from 'react'
import { Bus, ChevronDown, ChevronUp, Pencil, Plus, RotateCcw, Save, Search, Trash2, X, Utensils, CornerDownRight } from 'lucide-react'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import { TimeInput } from '@/components/ui/time-input'
import {
  DEFAULT_SIC_TIMING_SETTINGS, SIC_TIMING_KEY, isCatchAll, matchSicRule, mealFor, parseSicTimingSettings, ruleTimeLabel,
  type SicTimingRule, type SicTimingSettings,
} from '@/lib/sic-timing-rules'

interface Props {
  settings: { sic_timing_rules?: string }
  saving: string | null
  onSave: (key: string, value: string) => Promise<void>
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full transition-colors ${on ? 'bg-emerald-600' : 'bg-slate-300'}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  )
}

const listToText = (l: string[]) => l.join(', ')
const textToList = (t: string) => t.split(',').map(s => s.trim()).filter(Boolean)

function RuleEditor({ rule, onChange, onClose }: { rule: SicTimingRule; onChange: (r: SicTimingRule) => void; onClose: () => void }) {
  const set = <K extends keyof SicTimingRule>(k: K, v: SicTimingRule[K]) => onChange({ ...rule, [k]: v })
  // Keyword boxes are edited as text and turned into lists on blur, so a
  // half-typed "cozy bay|" is not cleaned away while typing.
  const [kw, setKw] = useState(listToText(rule.keywords))
  const [fromKw, setFromKw] = useState(listToText(rule.fromKeywords))
  const field = 'form-input text-xs py-1.5 w-full'
  const label = 'block text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 mb-0.5'
  return (
    <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50/40 p-3 space-y-2.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <span className={label}>Area</span>
          <input className={field} value={rule.area} onChange={e => set('area', e.target.value)} placeholder="Ha Long" />
        </div>
        <div>
          <span className={label}>Name</span>
          <input className={field} value={rule.name} onChange={e => set('name', e.target.value)} placeholder="Cozy Bay day cruise" />
        </div>
      </div>
      <div>
        <span className={label}>Tour title contains</span>
        <input
          className={field} value={kw} onChange={e => setKw(e.target.value)} onBlur={() => set('keywords', textToList(kw))}
          placeholder="e.g. 3 island|three island, cab|north"
        />
        <p className="mt-0.5 text-[10.5px] text-slate-500">
          Comma = all of these must be there. <b>|</b> = either word. Whole words; &quot;island&quot; also finds &quot;islands&quot;.
          Leave empty for a catch-all (&quot;any other SIC tour&quot;).
        </p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <span className={label}>From point contains (optional)</span>
          <input
            className={field} value={fromKw} onChange={e => setFromKw(e.target.value)} onBlur={() => set('fromKeywords', textToList(fromKw))}
            placeholder="e.g. pier|cruise or a hotel name"
          />
        </div>
        <label className="flex items-center gap-2 pt-4 text-[11.5px] text-slate-600 cursor-pointer">
          <input type="checkbox" checked={rule.searchDetails} onChange={e => set('searchDetails', e.target.checked)} />
          Also look in the Details text
        </label>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div>
          <span className={label}>Pickup from</span>
          <TimeInput className={field} value={rule.timeFrom} onChange={v => set('timeFrom', v)} />
        </div>
        <div>
          <span className={label}>Pickup to (blank = one time)</span>
          <TimeInput className={field} value={rule.timeTo} onChange={v => set('timeTo', v)} placeholder="optional" />
        </div>
        <div>
          <span className={label}>Meal plan</span>
          <input className={field} value={rule.meal} onChange={e => set('meal', e.target.value)} placeholder="Local Lunch" />
        </div>
        <div>
          <span className={label}>Keep if already</span>
          <TimeInput className={field} value={rule.keepIfTime} onChange={v => set('keepIfTime', v)} placeholder="optional" />
        </div>
      </div>
      <label className="flex items-center gap-2 text-[11.5px] text-slate-600 cursor-pointer">
        <input type="checkbox" checked={rule.mealOnlyIfEmpty} onChange={e => set('mealOnlyIfEmpty', e.target.checked)} />
        Set the meal only when the movement has none
      </label>
      <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-2">
        <label className="flex items-center gap-2 text-[11.5px] font-semibold text-slate-600 cursor-pointer">
          <input
            type="checkbox" checked={Boolean(rule.extraRow)}
            onChange={e => set('extraRow', e.target.checked ? { time: '18:00', fromPoint: '', toPoint: '{hotel}', details: '' } : null)}
          />
          Add an extra movement after it (e.g. Water Puppet Theater → hotel)
        </label>
        {rule.extraRow && (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <div>
              <span className={label}>Time</span>
              <TimeInput className={field} value={rule.extraRow.time} onChange={v => set('extraRow', { ...rule.extraRow!, time: v })} />
            </div>
            <div>
              <span className={label}>From</span>
              <input className={field} value={rule.extraRow.fromPoint} onChange={e => set('extraRow', { ...rule.extraRow!, fromPoint: e.target.value })} />
            </div>
            <div>
              <span className={label}>To ({'{hotel}'} = guest&apos;s hotel)</span>
              <input className={field} value={rule.extraRow.toPoint} onChange={e => set('extraRow', { ...rule.extraRow!, toPoint: e.target.value })} />
            </div>
            <div>
              <span className={label}>Details</span>
              <input className={field} value={rule.extraRow.details} onChange={e => set('extraRow', { ...rule.extraRow!, details: e.target.value })} />
            </div>
          </div>
        )}
      </div>
      <div>
        <span className={label}>Note</span>
        <input className={field} value={rule.note} onChange={e => set('note', e.target.value)} placeholder="Anything the desk should know" />
      </div>
      <div className="flex justify-end">
        <button type="button" onClick={onClose} className="px-3 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600">
          Done
        </button>
      </div>
    </div>
  )
}

export default function SicTimingCard({ settings, saving, onSave }: Props) {
  const stored = useMemo(() => parseSicTimingSettings(settings.sic_timing_rules), [settings.sic_timing_rules])
  const [draft, setDraft] = useState<SicTimingSettings>(stored)
  useEffect(() => setDraft(stored), [stored])
  const [editing, setEditing] = useState<string | null>(null)
  const [probe, setProbe] = useState('')

  const dirty = JSON.stringify(draft) !== JSON.stringify(stored)
  const isDefault = JSON.stringify(draft) === JSON.stringify(DEFAULT_SIC_TIMING_SETTINGS)
  const invalid = draft.rules.filter(r => !r.timeFrom)
  const onCount = draft.rules.filter(r => r.enabled).length

  const setRule = (id: string, next: SicTimingRule) =>
    setDraft(d => ({ ...d, rules: d.rules.map(r => (r.id === id ? next : r)) }))
  const move = (i: number, dir: -1 | 1) => setDraft(d => {
    const j = i + dir
    if (j < 0 || j >= d.rules.length) return d
    const rules = [...d.rules]
    ;[rules[i], rules[j]] = [rules[j], rules[i]]
    return { ...d, rules }
  })
  const remove = (id: string) => {
    const r = draft.rules.find(x => x.id === id)
    if (r && !window.confirm(`Delete the condition "${r.name}"? (Switching it off keeps it for later.)`)) return
    setDraft(d => ({ ...d, rules: d.rules.filter(x => x.id !== id) }))
  }
  const add = () => {
    const id = `rule-${Date.now().toString(36)}`
    const rule: SicTimingRule = {
      id, enabled: true, area: '', name: 'New condition', keywords: [], fromKeywords: [], searchDetails: false,
      timeFrom: '07:30', timeTo: '08:00', meal: '', mealOnlyIfEmpty: false, keepIfTime: '', extraRow: null, note: '',
    }
    // New conditions go above the catch-all, so they are tried before it.
    setDraft(d => {
      const at = d.rules.findIndex(isCatchAll)
      const rules = [...d.rules]
      rules.splice(at < 0 ? rules.length : at, 0, rule)
      return { ...d, rules }
    })
    setEditing(id)
  }

  // "Which condition would this title hit?" — same matcher the chart uses.
  const probeHit = probe.trim() ? matchSicRule({ toPoint: probe, details: probe }, draft) : null
  const probeMeal = probeHit ? mealFor(probeHit, { toPoint: probe, details: probe, mealPlan: '' }, draft) : null

  return (
    <Card>
      <CardHeader>
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <Bus className="w-4 h-4 text-slate-400" /> VN SIC Pickup Times
        </h3>
        <p className="mt-1 text-[11.5px] text-slate-500">
          Pickup window and meal for Vietnam shared (SIC) tours on the movement chart. Set when the AI builds a new chart,
          and by <b>Apply SIC times</b> in the agenda editor. Conditions are tried top to bottom — the first that fits wins,
          so keep narrow ones above broad ones. Airport rows follow Airport Pickup Timings instead. Saving here never changes a saved chart.
        </p>
      </CardHeader>
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <label className="flex items-center gap-2 text-[12px] font-semibold text-slate-700">
            <Switch on={draft.enabled} onChange={v => setDraft(d => ({ ...d, enabled: v }))} label="Use these conditions" />
            Use these conditions {draft.enabled ? '' : <span className="text-slate-400 font-normal">(off — SIC times are left to the AI)</span>}
          </label>
          <label className="flex items-center gap-2 text-[12px] font-semibold text-slate-700">
            <Switch on={draft.indianMeals} onChange={v => setDraft(d => ({ ...d, indianMeals: v }))} label="Indian meals" />
            Indian in the TC → Indian Lunch / Dinner, and never change an Indian meal
          </label>
        </div>

        <div className={`space-y-1.5 ${draft.enabled ? '' : 'opacity-50'}`}>
          {draft.rules.map((r, i) => {
            const showArea = i === 0 || draft.rules[i - 1].area !== r.area
            return (
              <div key={r.id}>
                {showArea && (
                  <p className="pt-2 pb-0.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">{r.area || 'Other'}</p>
                )}
                <div className={`rounded-lg border px-2.5 py-2 ${r.enabled ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50'} ${!r.timeFrom ? 'border-rose-300' : ''}`}>
                  <div className="flex items-start gap-2.5">
                    <div className="pt-0.5"><Switch on={r.enabled} onChange={v => setRule(r.id, { ...r, enabled: v })} label={r.enabled ? 'Turn off' : 'Turn on'} /></div>
                    <div className={`flex-1 min-w-0 ${r.enabled ? '' : 'opacity-60'}`}>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[12.5px] font-semibold text-slate-800">{r.name}</span>
                        <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 text-[11px] font-bold tabular-nums">
                          {r.timeFrom ? ruleTimeLabel(r) : 'no time'}
                        </span>
                        {r.meal && (
                          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[11px] font-semibold">
                            <Utensils className="w-3 h-3" />{r.meal}{r.mealOnlyIfEmpty ? ' (if none)' : ''}
                          </span>
                        )}
                        {r.extraRow && (
                          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 text-[11px] font-semibold">
                            <CornerDownRight className="w-3 h-3" />+ {r.extraRow.fromPoint || 'extra'} → {r.extraRow.toPoint === '{hotel}' ? 'hotel' : r.extraRow.toPoint}
                          </span>
                        )}
                        {r.keepIfTime && <span className="text-[11px] text-slate-500">keeps rows already at {ruleTimeLabel({ timeFrom: r.keepIfTime, timeTo: '' })}</span>}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                        {isCatchAll(r)
                          ? 'Every other SIC tour (no keywords)'
                          : <>Title: {r.keywords.map(k => <code key={k} className="mx-0.5 px-1 rounded bg-slate-100 text-slate-600">{k}</code>)}
                            {r.fromKeywords.length > 0 && <> · From: {r.fromKeywords.map(k => <code key={k} className="mx-0.5 px-1 rounded bg-slate-100 text-slate-600">{k}</code>)}</>}
                            {r.searchDetails && ' · + details'}</>}
                      </p>
                      {r.note && <p className="text-[11px] text-slate-400 italic">{r.note}</p>}
                    </div>
                    <div className="flex items-center gap-0.5 flex-shrink-0">
                      <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="p-1 rounded hover:bg-slate-100 disabled:opacity-30" title="Move up (tried earlier)"><ChevronUp className="w-3.5 h-3.5" /></button>
                      <button type="button" onClick={() => move(i, 1)} disabled={i === draft.rules.length - 1} className="p-1 rounded hover:bg-slate-100 disabled:opacity-30" title="Move down"><ChevronDown className="w-3.5 h-3.5" /></button>
                      <button type="button" onClick={() => setEditing(editing === r.id ? null : r.id)} className="p-1 rounded hover:bg-slate-100" title="Edit">
                        {editing === r.id ? <X className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                      </button>
                      <button type="button" onClick={() => remove(r.id)} className="p-1 rounded hover:bg-rose-50 text-rose-500" title="Delete"><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                  {editing === r.id && <RuleEditor rule={r} onChange={next => setRule(r.id, next)} onClose={() => setEditing(null)} />}
                </div>
              </div>
            )
          })}
          <button type="button" onClick={add} className="mt-1 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100">
            <Plus className="w-3.5 h-3.5" /> Add condition
          </button>
        </div>

        {/* Try a title against the draft — the same matcher the chart uses */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-1.5">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <Search className="w-3.5 h-3.5" /> Test a tour title
          </p>
          <input
            className="form-input text-xs py-1.5 w-full" value={probe} onChange={e => setProbe(e.target.value)}
            placeholder="Paste a SIC tour title, e.g. Halong Cozy Bay Day Cruise from Hanoi (Sung sot Cave + Luon Cave + Titop Island)"
          />
          {probe.trim() && (
            <p className="text-[12px] text-slate-700">
              {!draft.enabled ? 'Conditions are switched off — nothing would be set.'
                : probeHit
                  ? <>→ <b>{probeHit.name}</b>: {ruleTimeLabel(probeHit)}{probeMeal ? <> · {probeMeal}</> : null}{probeHit.extraRow ? <> · + extra row at {ruleTimeLabel({ timeFrom: probeHit.extraRow.time, timeTo: '' })}</> : null}</>
                  : 'No condition fits — the AI time stays.'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-slate-500">
            {onCount} of {draft.rules.length} conditions on.
            {invalid.length > 0 && <span className="text-rose-600"> {invalid.length} without a pickup time will be dropped on save.</span>}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => { if (window.confirm('Put back the desk sheet conditions? Your added and edited conditions are removed.')) setDraft(DEFAULT_SIC_TIMING_SETTINGS) }}
              disabled={isDefault}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Defaults
            </button>
            <button
              type="button"
              onClick={() => void onSave(SIC_TIMING_KEY, JSON.stringify(draft))}
              disabled={!dirty || saving === SIC_TIMING_KEY}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-brand-500 hover:bg-brand-600 disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" /> {saving === SIC_TIMING_KEY ? 'Saving…' : dirty ? 'Save conditions' : 'Saved'}
            </button>
          </div>
        </div>
      </CardBody>
    </Card>
  )
}
