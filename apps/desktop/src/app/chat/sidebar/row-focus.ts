import type { KeyboardEvent } from 'react'

import { scrollParent } from './windowed-rows'

const ROW_STEP: Record<string, (index: number, count: number) => number> = {
  ArrowDown: (index, count) => Math.min(index + 1, count - 1),
  ArrowUp: index => Math.max(index - 1, 0),
  Home: () => 0,
  End: (_, count) => count - 1
}

const EDGE: Record<string, 'end' | 'start'> = { End: 'end', Home: 'start' }
const EDGE_WAIT_FRAMES = 10

function rowButtons(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('[data-slot="row-button"]')].filter(
    row => !row.closest('[hidden]')
  )
}

/** Arrow keys walk the visible rows (sections, machines, agents, chats); Tab still reaches row actions. */
export function moveRowFocus(event: KeyboardEvent<HTMLElement>) {
  const step = ROW_STEP[event.key]
  const target = event.target as HTMLElement

  if (!step || target.dataset.slot !== 'row-button') {
    return
  }

  const container = event.currentTarget
  const rows = rowButtons(container)
  const next = rows[step(rows.indexOf(target), rows.length)]
  // A long list mounts only the rows near the viewport: Home or End landing in one that stops
  // short of that edge scrolls there first, then focuses the edge row once it mounts.
  const edge = EDGE[event.key]
  const windowed = edge ? next?.closest<HTMLElement>(`[data-slot="windowed-rows"][data-clipped-${edge}]`) : null
  const scroller = windowed ? scrollParent(windowed) : null

  if (windowed && scroller) {
    event.preventDefault()
    scroller.scrollTop = edge === 'end' ? scroller.scrollHeight : 0
    // The window follows the scroll over the next frames: wait (a few frames at most) until it
    // reaches that edge, then focus the edge row. Focus moving anywhere first (a click, Tab,
    // another key) cancels it.
    const doc = container.ownerDocument
    let moved = false

    const onFocus = () => {
      moved = true
    }

    const focusEdge = (frames: number) =>
      requestAnimationFrame(() => {
        if (!moved && windowed.hasAttribute(`data-clipped-${edge}`) && frames > 0) {
          focusEdge(frames - 1)

          return
        }

        doc.removeEventListener('focusin', onFocus)

        if (!moved) {
          const settled = rowButtons(container)

          settled[edge === 'end' ? settled.length - 1 : 0]?.focus()
        }
      })

    doc.addEventListener('focusin', onFocus)
    focusEdge(EDGE_WAIT_FRAMES)

    return
  }

  if (next && next !== target) {
    event.preventDefault()
    next.focus()
  }
}
