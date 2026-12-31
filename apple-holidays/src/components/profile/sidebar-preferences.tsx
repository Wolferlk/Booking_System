'use client'

/**
 * My Profile → Sidebar. Show / hide pages and put sections and pages in the
 * order this person wants. The real sidebar beside it updates at once, so it is
 * the preview. Offers only the pages the person's role already has.
 */
import { useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { Reorder, useDragControls } from 'framer-motion'
import { ChevronDown, ChevronUp, Eye, EyeOff, GripVertical, Info } from 'lucide-react'
import type { UserRole } from '@prisma/client'
import { cn } from '@/lib/utils'
import { DEFAULT_UI_PREFS, orderMenu, type SidebarPrefs } from '@/lib/ui-prefs'
import { changeUiPrefs, useUiPrefs } from '@/lib/ui-prefs-client'
import { GROUP_META, ICON_MAP, defaultNavGroups, navItemsForRole, type NavGroup, type NavItem } from '@/components/layout/sidebar'
import { LoadProblem, SaveNote } from './pref-bits'

const edit = (fn: (s: SidebarPrefs) => SidebarPrefs) => changeUiPrefs(p => ({ ...p, sidebar: fn(p.sidebar) }))

function moved<T>(rows: T[], from: number, by: number): T[] {
  const next = [...rows]
  const [x] = next.splice(from, 1)
  next.splice(from + by, 0, x)
  return next
}

function Arrows({ label, first, last, disabled, onMove }: {
  label: string; first: boolean; last: boolean; disabled: boolean; onMove: (by: number) => void
}) {
  const cls = 'rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-25 disabled:hover:bg-transparent'
  return (
    <span className="flex flex-shrink-0">
      <button type="button" className={cls} disabled={disabled || first} onClick={() => onMove(-1)} aria-label={`Move ${label} up`}><ChevronUp className="h-4 w-4" /></button>
      <button type="button" className={cls} disabled={disabled || last} onClick={() => onMove(1)} aria-label={`Move ${label} down`}><ChevronDown className="h-4 w-4" /></button>
    </span>
  )
}

export default function SidebarPreferences() {
  const { data: session } = useSession()
  const role = session?.user?.role as UserRole | undefined
  const ui = useUiPrefs()
  const sb = ui.prefs.sidebar

  const items = useMemo(() => navItemsForRole(role), [role])
  const groups = useMemo(() => orderMenu<NavItem, NavGroup>(defaultNavGroups(items), sb), [items, sb])
  const hidden = useMemo(() => new Set(sb.hidden), [sb.hidden])
  const [open, setOpen] = useState<Set<string>>(new Set(['quick']))

  const total = groups.reduce((n, g) => n + g.items.length, 0)
  const hiddenHere = groups.reduce((n, g) => n + g.items.filter(i => hidden.has(i.href)).length, 0)
  const changed = sb.hidden.length + sb.groups.length + sb.order.length > 0

  const setGroupOrder = (ids: string[]) => edit(s => ({ ...s, groups: ids }))
  /** Always store the full order, so one section's change never disturbs another. */
  const setItemOrder = (groupId: string, hrefs: string[]) =>
    edit(s => ({ ...s, order: groups.flatMap(g => (g.id === groupId ? hrefs : g.items.map(i => i.href))) }))
  const setHidden = (hrefs: string[], hide: boolean) => edit(s => ({
    ...s, hidden: hide ? [...s.hidden, ...hrefs] : s.hidden.filter(h => !hrefs.includes(h)),
  }))

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">My sidebar</h3>
          <p className="mt-1 text-sm text-slate-500">
            Choose the pages you see and their order. Only for you. The menu on the left changes as you go.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <SaveNote save={ui.save} />
          <button
            type="button" disabled={!ui.loaded || !changed}
            onClick={() => edit(() => DEFAULT_UI_PREFS.sidebar)}
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Back to standard
          </button>
        </div>
      </div>

      {ui.loadFailed && !ui.loaded && <LoadProblem />}

      <p className="mt-4 text-sm font-semibold text-slate-700">
        {total - hiddenHere} of {total} pages shown{hiddenHere > 0 ? ` · ${hiddenHere} hidden` : ''}
      </p>

      <Reorder.Group axis="y" as="ul" values={groups.map(g => g.id)} onReorder={setGroupOrder} className="mt-3 space-y-2">
        {groups.map((g, i) => (
          <GroupRow
            key={g.id} group={g} hidden={hidden} disabled={!ui.loaded}
            first={i === 0} last={i === groups.length - 1}
            open={open.has(g.id)}
            onToggleOpen={() => setOpen(o => { const n = new Set(o); if (!n.delete(g.id)) n.add(g.id); return n })}
            onMove={by => setGroupOrder(moved(groups.map(x => x.id as string), i, by))}
            onItems={hrefs => setItemOrder(g.id, hrefs)}
            onHide={setHidden}
          />
        ))}
      </Reorder.Group>

      <div className="mt-5 flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
        <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
        <p>
          A hidden page is not blocked: “Quick jump” at the top of the menu (Ctrl+K) still finds it, and links to it still work.
          Dashboard always stays first. New pages added to the system show up by themselves.
        </p>
      </div>
    </section>
  )
}

function GroupRow({ group, hidden, disabled, first, last, open, onToggleOpen, onMove, onItems, onHide }: {
  group: NavGroup; hidden: Set<string>; disabled: boolean; first: boolean; last: boolean; open: boolean
  onToggleOpen: () => void; onMove: (by: number) => void
  onItems: (hrefs: string[]) => void; onHide: (hrefs: string[], hide: boolean) => void
}) {
  const drag = useDragControls()
  const meta = GROUP_META[group.id]
  const Icon = meta.icon
  const hrefs = group.items.map(i => i.href)
  const shown = hrefs.filter(h => !hidden.has(h)).length

  return (
    <Reorder.Item as="li" value={group.id} dragListener={false} dragControls={drag} className="rounded-xl border border-slate-200 bg-white">
      <div className="flex items-center gap-2 px-2 py-2">
        <Grip label={meta.label} disabled={disabled} onStart={e => drag.start(e)} />
        <button type="button" onClick={onToggleOpen} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left">
          <Icon className="h-4 w-4 flex-shrink-0 text-slate-500" />
          <span className="truncate text-sm font-bold text-slate-900">{meta.label}</span>
          <span className="flex-shrink-0 text-xs text-slate-500">{shown === hrefs.length ? shown : `${shown} of ${hrefs.length}`}</span>
          <ChevronDown className={cn('h-4 w-4 flex-shrink-0 text-slate-400 transition-transform', !open && '-rotate-90')} />
        </button>
        <button
          type="button" disabled={disabled} onClick={() => onHide(hrefs, shown > 0)}
          className="flex-shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-40"
        >
          {shown > 0 ? 'Hide all' : 'Show all'}
        </button>
        <Arrows label={meta.label} first={first} last={last} disabled={disabled} onMove={onMove} />
      </div>
      {open && (
        <Reorder.Group axis="y" as="ul" values={hrefs} onReorder={onItems} className="border-t border-slate-100 py-1">
          {group.items.map((item, i) => (
            <PageRow
              key={item.href} item={item} isHidden={hidden.has(item.href)} disabled={disabled}
              first={i === 0} last={i === hrefs.length - 1}
              onMove={by => onItems(moved(hrefs, i, by))}
              onHide={hide => onHide([item.href], hide)}
            />
          ))}
        </Reorder.Group>
      )}
    </Reorder.Item>
  )
}

function PageRow({ item, isHidden, disabled, first, last, onMove, onHide }: {
  item: NavItem; isHidden: boolean; disabled: boolean; first: boolean; last: boolean
  onMove: (by: number) => void; onHide: (hide: boolean) => void
}) {
  const drag = useDragControls()
  const Icon = ICON_MAP[item.icon]
  return (
    <Reorder.Item as="li" value={item.href} dragListener={false} dragControls={drag} className="flex items-center gap-2 bg-white px-2 py-0.5 pl-6">
      <Grip label={item.label} disabled={disabled} onStart={e => drag.start(e)} />
      {Icon && <Icon className={cn('h-4 w-4 flex-shrink-0', isHidden ? 'text-slate-300' : 'text-slate-500')} />}
      <span className={cn('min-w-0 flex-1 truncate text-sm', isHidden ? 'text-slate-400 line-through' : 'text-slate-800')}>{item.label}</span>
      <button
        type="button" disabled={disabled} aria-pressed={!isHidden} onClick={() => onHide(!isHidden)}
        aria-label={`${isHidden ? 'Show' : 'Hide'} ${item.label}`}
        className={cn(
          'inline-flex w-[5.25rem] flex-shrink-0 items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-semibold disabled:opacity-40',
          isHidden ? 'bg-slate-100 text-slate-500 hover:bg-slate-200' : 'text-emerald-700 hover:bg-emerald-50',
        )}
      >
        {isHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}{isHidden ? 'Hidden' : 'Shown'}
      </button>
      <Arrows label={item.label} first={first} last={last} disabled={disabled} onMove={onMove} />
    </Reorder.Item>
  )
}

function Grip({ label, disabled, onStart }: { label: string; disabled: boolean; onStart: (e: React.PointerEvent) => void }) {
  return (
    <span
      title={`Drag to move ${label}`} aria-hidden="true"
      onPointerDown={e => { if (!disabled) { e.preventDefault(); onStart(e) } }}
      className={cn('flex-shrink-0 touch-none p-1 text-slate-400', disabled ? 'opacity-30' : 'cursor-grab hover:text-slate-700 active:cursor-grabbing')}
    >
      <GripVertical className="h-4 w-4" />
    </span>
  )
}
