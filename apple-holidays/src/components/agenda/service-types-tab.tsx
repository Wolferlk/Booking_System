'use client'

/**
 * Agenda settings → Service types: the agenda's Service Type dropdown, as it
 * will read. Types added here can be edited and removed; built-in types and
 * types already typed on agendas are locked (lib/service-type-list.ts).
 * Everything is a draft until the drawer's Save.
 */
import { useState } from 'react'
import { Lock, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { CUSTOM_SERVICE_TYPE_MAX, SERVICE_TYPE_LABELS, SERVICE_TYPE_VALUES } from '@/lib/service-types'
import {
  MAX_ADDED_SERVICE_TYPES, TYPE_COLORS, TYPE_ICONS, typeKey, typeNameProblem, type TypeLook, type TypeOps,
} from '@/lib/service-type-list'
import type { AgendaSettingsView } from '@/lib/agenda-settings'
import { TYPE_ICON, TYPE_LOOK } from '@/components/agenda/service-type-look'

const BUILT_IN = SERVICE_TYPE_VALUES.filter(v => v !== 'FLIGHT').map(v => SERVICE_TYPE_LABELS[v])
const BLANK: TypeLook = { name: '', color: 'blue', icon: 'car' }

export default function ServiceTypesTab({ view, ops, disabled, onChange }: {
  view: AgendaSettingsView
  ops: TypeOps
  disabled: boolean
  onChange: (next: TypeOps) => void
}) {
  const [adding, setAdding] = useState(false)
  /** A saved type's id, or `new:<name>` for one not saved yet. */
  const [editing, setEditing] = useState<string | null>(null)

  const saved = view.serviceTypes.map(t => {
    const edit = ops.edit.find(e => e.id === t.id)
    return { ref: t.id, now: (edit ?? t) as TypeLook, was: edit ? t : null, gone: ops.remove.includes(t.id), isNew: false, by: t.by, at: t.at }
  })
  const rows = [...saved, ...ops.add.map(t => ({ ref: `new:${t.name}`, now: t, was: null, gone: false, isNew: true, by: '', at: '' }))]
  const live = rows.filter(r => !r.gone)
  const full = live.length >= MAX_ADDED_SERVICE_TYPES
  /** Every other name in the dropdown. */
  const others = (ref?: string) => [...live.filter(r => r.ref !== ref).map(r => r.now.name), ...view.typedServiceTypes]

  function saveEdit(ref: string, look: TypeLook) {
    if (ref.startsWith('new:')) {
      onChange({ ...ops, add: ops.add.map(t => (`new:${t.name}` === ref ? look : t)) })
    } else {
      const t = view.serviceTypes.find(x => x.id === ref)
      if (!t) return
      const rest = ops.edit.filter(e => e.id !== ref)
      const same = t.name === look.name && t.color === look.color && t.icon === look.icon
      onChange({ ...ops, edit: same ? rest : [...rest, { ...look, id: ref, was: t.name }] })
    }
    setEditing(null)
  }
  function remove(ref: string) {
    if (ref.startsWith('new:')) onChange({ ...ops, add: ops.add.filter(t => `new:${t.name}` !== ref) })
    else onChange({ ...ops, edit: ops.edit.filter(e => e.id !== ref), remove: [...ops.remove, ref] })
  }
  function restore(ref: string) {
    const t = view.serviceTypes.find(x => x.id === ref)
    // Its name may have been given to another type in this draft.
    if (t && others(ref).some(n => typeKey(n) === typeKey(t.name))) return
    onChange({ ...ops, remove: ops.remove.filter(id => id !== ref) })
  }

  return (
    <div className="space-y-6">
      <section>
        <div className="mb-2 flex items-end justify-between gap-3">
          <div>
            <h4 className="text-[13px] font-semibold text-slate-900">Added types{live.length ? ` (${live.length})` : ''}</h4>
            <p className="text-[12px] text-slate-500">Offered on every booking. You can edit or remove these at any time.</p>
          </div>
          {!disabled && !adding && (
            <button type="button" onClick={() => { setAdding(true); setEditing(null) }} disabled={full} title={full ? `At most ${MAX_ADDED_SERVICE_TYPES} types` : undefined}
              className="btn btn-primary btn-sm flex shrink-0 items-center gap-1.5"><Plus className="h-3.5 w-3.5" /> Add type</button>
          )}
        </div>
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {adding && !disabled && (
            <TypeEditor start={BLANK} others={others()} submit="Add" onCancel={() => setAdding(false)}
              onSubmit={look => { onChange({ ...ops, add: [...ops.add, look] }); setAdding(false) }} />
          )}
          <ul className="divide-y divide-slate-100">
            {rows.map(r => editing === r.ref && !disabled ? (
              <li key={r.ref}><TypeEditor start={r.now} others={others(r.ref)} submit="Done" onCancel={() => setEditing(null)} onSubmit={look => saveEdit(r.ref, look)} /></li>
            ) : (
              <li key={r.ref} className={`flex items-center gap-3 px-3 py-2 ${r.isNew || r.was || r.gone ? 'bg-indigo-50/60' : ''}`}>
                <TypeMark look={r.now} faded={r.gone} />
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-[13px] font-medium ${r.gone ? 'text-slate-400 line-through' : 'text-slate-900'}`} title={r.now.name}>{r.now.name}</p>
                  <p className="truncate text-[11.5px] text-slate-500">
                    {r.gone ? 'Will be removed when you save'
                      : r.isNew ? 'New, not saved yet'
                      : r.was ? (r.was.name !== r.now.name ? `Renamed from ${r.was.name}, not saved yet` : 'New look, not saved yet')
                      : `Added by ${r.by}${r.at ? `, ${new Date(r.at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}`}
                  </p>
                </div>
                {!disabled && (r.gone ? (
                  <button type="button" onClick={() => restore(r.ref)} className="flex items-center gap-1 text-[12px] font-medium text-indigo-700 hover:underline"><Undo2 className="h-3.5 w-3.5" /> Keep</button>
                ) : (
                  <span className="flex shrink-0 gap-1">
                    <button type="button" onClick={() => { setEditing(r.ref); setAdding(false) }} title="Edit" aria-label={`Edit ${r.now.name}`} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-indigo-700"><Pencil className="h-3.5 w-3.5" /></button>
                    <button type="button" onClick={() => remove(r.ref)} title="Remove from the list" aria-label={`Remove ${r.now.name}`} className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                  </span>
                ))}
              </li>
            ))}
          </ul>
          {!rows.length && !adding && <p className="px-4 py-6 text-center text-[12.5px] text-slate-500">Nothing added yet.</p>}
        </div>
        <p className="mt-2 text-[12px] text-slate-500">Agendas already saved keep the name they were saved with. SIC times and other automatic rules only work on built-in types.</p>
      </section>

      <LockedList title="Built-in types" hint="Used by reports and automatic rules, so they cannot be changed." names={BUILT_IN} />
      {view.typedServiceTypes.length > 0 && (
        <LockedList title="Typed on agendas" hint="Typed straight into an agenda line by the team, so they cannot be removed here." names={view.typedServiceTypes} />
      )}
    </div>
  )
}

function TypeMark({ look, faded }: { look: TypeLook; faded?: boolean }) {
  const Icon = TYPE_ICON[look.icon]
  const c = TYPE_LOOK[look.color]
  return <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${c.iconBg} ${c.iconColor} ${faded ? 'opacity-40' : ''}`}><Icon className="h-4 w-4" /></span>
}

function LockedList({ title, hint, names }: { title: string; hint: string; names: string[] }) {
  return (
    <section>
      <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900"><Lock className="h-3.5 w-3.5 text-slate-400" /> {title} ({names.length})</h4>
      <p className="mb-2 text-[12px] text-slate-500">{hint}</p>
      <ul className="flex flex-wrap gap-1.5">
        {names.map(n => <li key={n} className="max-w-full truncate rounded-md border border-slate-200 bg-white px-2 py-1 text-[12px] text-slate-600" title={n}>{n}</li>)}
      </ul>
    </section>
  )
}

function TypeEditor({ start, others, submit, onSubmit, onCancel }: {
  start: TypeLook
  others: string[]
  submit: string
  onSubmit: (look: TypeLook) => void
  onCancel: () => void
}) {
  const [look, setLook] = useState<TypeLook>(start)
  const name = look.name.replace(/\s+/g, ' ').trim()
  const problem = name ? typeNameProblem(name, others) : null
  const Icon = TYPE_ICON[look.icon]
  const c = TYPE_LOOK[look.color]
  return (
    <form className="space-y-3 border-b border-slate-100 bg-slate-50 p-3" onSubmit={e => { e.preventDefault(); if (name && !problem) onSubmit({ ...look, name }) }}>
      <div>
        <input autoFocus value={look.name} maxLength={CUSTOM_SERVICE_TYPE_MAX} onChange={e => setLook(l => ({ ...l, name: e.target.value }))}
          placeholder="Name, e.g. Boat Transfer" aria-label="Service type name" aria-invalid={!!problem}
          className={`h-9 w-full rounded-lg border bg-white px-2.5 text-[13px] focus:outline-none focus:ring-2 focus:ring-indigo-100 ${problem ? 'border-rose-300' : 'border-slate-200 focus:border-indigo-300'}`} />
        {problem && <p role="alert" className="mt-1 text-[12px] text-rose-700">{problem}</p>}
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Icon">
        {TYPE_ICONS.map(i => {
          const I = TYPE_ICON[i]
          return (
            <button key={i} type="button" title={i} aria-label={`Icon: ${i}`} aria-pressed={look.icon === i} onClick={() => setLook(l => ({ ...l, icon: i }))}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border ${look.icon === i ? `border-transparent ${c.iconBg} ${c.iconColor}` : 'border-slate-200 bg-white text-slate-500 hover:text-slate-900'}`}><I className="h-4 w-4" /></button>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Colour">
        {TYPE_COLORS.map(k => (
          <button key={k} type="button" title={k} aria-label={`Colour: ${k}`} aria-pressed={look.color === k} onClick={() => setLook(l => ({ ...l, color: k }))}
            className={`h-6 w-6 rounded-full ${TYPE_LOOK[k].bg} ${look.color === k ? 'ring-2 ring-slate-700 ring-offset-2' : ''}`} />
        ))}
      </div>
      {/* The agenda line as it will look */}
      <div className="flex overflow-hidden rounded-lg border border-slate-200 bg-white" aria-hidden>
        <span className={`flex w-9 shrink-0 items-center justify-center ${c.bg}`}><span className={`flex h-6 w-6 items-center justify-center rounded-full ${c.iconBg} ${c.iconColor}`}><Icon className="h-3.5 w-3.5" /></span></span>
        <div className="min-w-0 flex-1 px-3 py-2">
          <Badge color={look.color} className="max-w-full"><Icon className="h-3 w-3 shrink-0" /><span className="truncate">{name || 'Service type'}</span></Badge>
          <p className="mt-1 text-[11.5px] text-slate-500">How it looks on the agenda</p>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="btn btn-secondary btn-sm">Cancel</button>
        <button type="submit" disabled={!name || !!problem} className="btn btn-primary btn-sm">{submit}</button>
      </div>
    </form>
  )
}
