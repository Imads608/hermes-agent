import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { $apiRequestScope } from '@/api/client'
import { StableNavigateProvider } from '@/app/stable-navigate'
import { RootTooltipProvider } from '@/components/ui/tooltip'
import type { SessionInfo } from '@/hermes'
import { setInterfaceMode } from '@/store/interface-mode'
import { $activeGatewayProfile } from '@/store/profile'
import { $sessions } from '@/store/session'
import { makeCwdSession } from '@/test/session-info'

import { moveRowFocus } from './row-focus'
import { sessionRowKey } from './simplified-session-identity'
import { SimplifiedSessionList } from './simplified-session-list'
import { RevealRowContext } from './windowed-rows'

// Long chat lists in the Portal sidebar (an open project, a search) mount only the rows near the
// sidebar's viewport (HADESK-347).

const noop = () => {}

function mount(sessions: SessionInfo[], options?: Parameters<typeof render>[1]) {
  return render(
    <MemoryRouter>
      <StableNavigateProvider>
        <RootTooltipProvider>
          <SimplifiedSessionList
            activeSessionId={null}
            ambiguousIds={new Set()}
            onArchiveSession={noop}
            onBranchSession={noop}
            onDeleteSession={noop}
            onResumeSession={noop}
            onUpdate={noop}
            pinnedIds={new Set()}
            sessions={sessions}
          />
        </RootTooltipProvider>
      </StableNavigateProvider>
    </MemoryRouter>,
    options
  )
}

beforeEach(() => {
  setInterfaceMode('simple')
  $apiRequestScope.set({ connectionId: 'local', profile: 'default' })
  $activeGatewayProfile.set('default')
  $sessions.set([])
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  $sessions.set([])
  $apiRequestScope.set({ connectionId: null, profile: null })
})

const rowKeys = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('[data-session-key]')].map(row => row.dataset.sessionKey)

const longList = () => Array.from({ length: 500 }, (_, i) => makeCwdSession('/w/big', { last_active: 10_000 - i }))

/** jsdom has no layout: give every measured row a real chat row's height and the sidebar's own
 *  scroller (which the list windows against) a 400px viewport with a settable scroll position. */
function layOut(listTop: () => number = () => 0) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.dataset.slot === 'windowed-rows' ? new DOMRect(0, listTop(), 240, 40) : new DOMRect(0, 0, 240, 40)
  })
  const scroller = window.document.body.appendChild(window.document.createElement('div'))
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this === scroller ? 400 : 40
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(240)
  let scrollTop = 0
  scroller.style.overflowY = 'auto'
  Object.defineProperty(scroller, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value
    }
  })
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 500 * 40 })
  const host = scroller.appendChild(window.document.createElement('div'))

  return { host, scroller }
}

it('mounts only the rows near the viewport of a long list, starting from its first chat', () => {
  const { host } = layOut()
  const sessions = longList()
  const { container } = mount(sessions, { container: host })
  const keys = rowKeys(container)

  expect(keys.length).toBeGreaterThan(0)
  expect(keys.length).toBeLessThan(100)
  expect(keys[0]).toBe(sessionRowKey(sessions[0]))
})

it('still mounts every row of a short list', () => {
  const sessions = Array.from({ length: 40 }, () => makeCwdSession('/w/small'))
  const { container } = mount(sessions)

  expect(rowKeys(container)).toHaveLength(40)
})

it('End from the top of a long list focuses its last chat, not the last one mounted', async () => {
  const { host, scroller } = layOut(() => -scroller.scrollTop)
  scroller.addEventListener('keydown', event => moveRowFocus(event as unknown as ReactKeyboardEvent<HTMLElement>))
  const sessions = longList()
  const { container } = mount(sessions, { container: host })
  const first = container.querySelector<HTMLElement>('[data-slot="row-button"]')!

  first.focus()
  fireEvent.keyDown(first, { key: 'End' })
  // The browser fires scroll after scrollTop moves; jsdom does not.
  act(() => {
    fireEvent.scroll(scroller)
  })

  await waitFor(() =>
    expect(window.document.activeElement?.closest<HTMLElement>('[data-session-key]')?.dataset.sessionKey).toBe(
      sessionRowKey(sessions[499])
    )
  )
})

it('re-reads where the list starts when a section moves above it', async () => {
  let spacerAbove = false
  const { host, scroller } = layOut(() => (spacerAbove ? 4000 : 0) - scroller.scrollTop)
  const spacer = scroller.appendChild(window.document.createElement('div'))
  const sessions = longList()
  const { container } = mount(sessions, { container: host })

  // Scrolled 100 rows into the list...
  scroller.scrollTop = 4000
  act(() => {
    fireEvent.scroll(scroller)
  })
  await waitFor(() => expect(rowKeys(container)).not.toContain(sessionRowKey(sessions[0])))

  // ...then a 4,000px section moves in above it: the list's top is back at the viewport's top.
  spacerAbove = true
  await act(async () => {
    scroller.insertBefore(spacer, host)
  })

  await waitFor(() => expect(rowKeys(container)[0]).toBe(sessionRowKey(sessions[0])))
})

it('a pending End gives way when focus moves on before the list reaches its end', async () => {
  const { host, scroller } = layOut(() => -scroller.scrollTop)
  scroller.addEventListener('keydown', event => moveRowFocus(event as unknown as ReactKeyboardEvent<HTMLElement>))
  const sessions = longList()
  const { container } = mount(sessions, { container: host })
  const first = container.querySelector<HTMLElement>('[data-slot="row-button"]')!
  const elsewhere = window.document.body.appendChild(window.document.createElement('button'))

  first.focus()
  fireEvent.keyDown(first, { key: 'End' })
  elsewhere.focus()
  act(() => {
    fireEvent.scroll(scroller)
  })

  // The window reaches the list's end, and focus stays where the user put it.
  await waitFor(() => expect(rowKeys(container)).toContain(sessionRowKey(sessions[499])))
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 100))
  })
  expect(window.document.activeElement).toBe(elsewhere)
})

it('a pending End gives way to a later Home that moves nothing', async () => {
  const { host, scroller } = layOut(() => -scroller.scrollTop)
  scroller.addEventListener('keydown', event => moveRowFocus(event as unknown as ReactKeyboardEvent<HTMLElement>))
  const sessions = longList()
  const { container } = mount(sessions, { container: host })
  const first = container.querySelector<HTMLElement>('[data-slot="row-button"]')!

  first.focus()
  fireEvent.keyDown(first, { key: 'End' })
  // Home on the first row: focus is already there, so no focus event says the user moved on.
  fireEvent.keyDown(first, { key: 'Home' })
  act(() => {
    fireEvent.scroll(scroller)
  })

  await waitFor(() => expect(rowKeys(container)).toContain(sessionRowKey(sessions[499])))
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 100))
  })
  // Row 1 unmounted with the scroll; what matters is that End did not take focus to the end.
  expect(window.document.activeElement?.closest<HTMLElement>('[data-session-key]')?.dataset.sessionKey).not.toBe(
    sessionRowKey(sessions[499])
  )
})

it('re-reads where the list starts when a section above it changes height', async () => {
  const resized: Array<(entries: ResizeObserverEntry[]) => void> = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: (entries: ResizeObserverEntry[]) => void) {
        resized.push(callback)
      }
      disconnect() {}
      observe() {}
      unobserve() {}
    }
  )
  let sectionAbove = 0
  const { host, scroller } = layOut(() => sectionAbove - scroller.scrollTop)
  const sessions = longList()
  const { container } = mount(sessions, { container: host })

  scroller.scrollTop = 4000
  act(() => {
    fireEvent.scroll(scroller)
  })
  await waitFor(() => expect(rowKeys(container)).not.toContain(sessionRowKey(sessions[0])))

  // A section above grows by 4,000px in place: no DOM changes, only a resize.
  sectionAbove = 4000
  act(() => resized.forEach(notify => notify([])))

  await waitFor(() => expect(rowKeys(container)[0]).toBe(sessionRowKey(sessions[0])))
})

it('scrolls a chat the sidebar asks to reveal into the window of a long list', async () => {
  const { host, scroller } = layOut(() => -scroller.scrollTop)
  scroller.scrollTo = ((options: ScrollToOptions) => {
    scroller.scrollTop = options.top ?? 0
    scroller.dispatchEvent(new Event('scroll'))
  }) as typeof scroller.scrollTo
  const sessions = longList()
  const target = sessionRowKey(sessions[400])

  const { container } = mount(sessions, {
    container: host,
    wrapper: ({ children }) => <RevealRowContext.Provider value={target}>{children}</RevealRowContext.Provider>
  })

  await waitFor(() => expect(rowKeys(container)).toContain(target))
})
