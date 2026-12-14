import { Pressable } from './ui/pressable'
import { useState, type ReactNode } from 'react'
import type { CanvasMeta } from '../../shared/types'
import { taskAgentKey } from '../../shared/agentIdentity'
import { useT } from '../lib/i18n'
import { AgentTile } from './AgentIcon'
import { GridIcon, ChevronDownIcon } from './ui/icons'

function workingAgents(canvas: CanvasMeta) {
  const tasks = (canvas.activeTasks ?? []).filter((task) => task.agentName).sort((a, b) => b.startedAt - a.startedAt)
  const seen = new Set<string>()
  return tasks.filter((task) => {
    const key = taskAgentKey(task)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function CanvasActivity({
  canvases,
  pins,
  children,
  open,
}: {
  canvases: CanvasMeta[]
  children?: ReactNode
  pins: string[]
  open: (canvas: CanvasMeta) => void
}) {
  const t = useT()
  const [collapsed, setCollapsed] = useState(false)
  const [expanded, setExpanded] = useState<string>()
  const [more, setMore] = useState(false)
  const byId = new Map(canvases.map((c) => [c.id, c]))
  const pinned = pins.flatMap((id) => byId.get(id) ?? [])
  const visible = new Set(collapsed ? [] : pins)
  const editing = canvases.filter((c) => !visible.has(c.id) && c.activeTasks?.some((task) => task.agentName))

  function row(c: CanvasMeta, pin: boolean) {
    const agents = workingAgents(c)
    const show = expanded === c.id && agents.length > 0
    return (
      <div key={c.id}>
        <div className="flex min-h-10 items-center rounded-row hover:bg-paper-deep">
          <Pressable
            layout="inline"

            className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left text-body"
            title={c.name}
            onClick={() => open(c)}
          >
            {pin && <GridIcon size="rail" className="shrink-0 text-ink-soft" />}
            <span className="truncate">{c.name}</span>
          </Pressable>
          {agents.length > 0 && (
            <Pressable
              layout="inline"

              aria-label={t('rail.activityFor', { name: c.name, count: agents.length })}
              aria-expanded={show}
              onClick={() => setExpanded(show ? undefined : c.id)}
              className="relative flex shrink-0 items-center -space-x-1 rounded-row p-2 hover:bg-paper"
            >
              {agents.slice(0, 2).map((a) => (
                <span
                  key={taskAgentKey(a)}
                  className="grid size-6 place-items-center rounded-full bg-paper shadow-ring"
                >
                  <AgentTile name={a.agentName} size={16} />
                </span>
              ))}
              {agents.length > 2 && (
                <span className="grid h-6 min-w-6 place-items-center rounded-full bg-paper-deep px-1 text-caption font-medium">
                  +{agents.length - 2}
                </span>
              )}
              <span className="absolute right-1.5 bottom-1.5 size-2 rounded-full bg-success ring-2 ring-sub" />
            </Pressable>
          )}
        </div>
        {show && (
          <ul className="space-y-1 px-2.5 pb-2 text-caption">
            {agents.map((a) => (
              <li key={taskAgentKey(a)} className="flex items-start gap-2 py-1">
                <AgentTile name={a.agentName} size={15} />
                <span className="max-w-[42%] truncate" title={a.agentName}>
                  {a.agentName}
                </span>
                <span className="ml-auto min-w-0 flex-1 text-right wrap-anywhere text-ink-soft">{a.status}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }
  return (
    <>
      {pinned.length > 0 && (
        <section className="mt-5">
          <Pressable
            layout="inline"

            className="flex w-full items-center justify-between px-2.5 py-1 text-caption text-ink-soft"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            {t('rail.pinned')}
            <ChevronDownIcon width={14} height={14} className={collapsed ? '-rotate-90' : ''} />
          </Pressable>
          {!collapsed && pinned.map((c) => row(c, true))}
        </section>
      )}
      {children}
      <div className="mt-auto" />
      {editing.length > 0 && (
        <section className="pt-6">
          <h3 className="px-2.5 py-1 text-caption font-normal text-ink-soft">{t('rail.editing')}</h3>
          {editing.slice(0, more ? undefined : 3).map((c) => row(c, false))}
          {editing.length > 3 && (
            <Pressable
              layout="inline"

              aria-expanded={more}
              className="px-2.5 py-2 text-caption text-ink-soft hover:text-ink"
              onClick={() => setMore(!more)}
            >
              {more ? t('rail.less') : t('rail.more', { count: editing.length - 3 })}
            </Pressable>
          )}
        </section>
      )}
    </>
  )
}
