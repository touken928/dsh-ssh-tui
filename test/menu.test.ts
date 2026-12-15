import assert from 'node:assert/strict'
import test from 'node:test'
import { Canvas } from '../src/ui/canvas.ts'
import { MenuBar, type MenuContext } from '../src/ui/menu.ts'

test('MenuBar switches menus, toggles items, and respects disabled entries', () => {
  const events: string[] = []
  let draws = 0
  const menu = new MenuBar(new Canvas(), () => {
    draws++
  })

  const makeContext = (overrides: Partial<MenuContext> = {}): MenuContext => ({
    host: '',
    busy: false,
    loading: false,
    blocked: false,
    sidebar: true,
    termOpen: false,
    connectSsh: () => events.push('connectSsh'),
    openFolder: () => events.push('openFolder'),
    toggleSidebar: () => events.push('toggleSidebar'),
    toggleTerminal: () => events.push('toggleTerminal'),
    clearHistory: () => events.push('clearHistory'),
    quit: () => events.push('quit'),
    ...overrides,
  })

  const disconnected = makeContext()
  menu.open(0)
  assert.equal(menu.active, true)
  menu.handleKey('down', disconnected)
  menu.handleKey('return', disconnected)
  assert.equal(menu.active, true)
  assert.deepEqual(events, [])

  menu.handleKey('right', disconnected)
  menu.handleKey('return', disconnected)
  assert.equal(menu.active, false)
  assert.deepEqual(events, ['toggleSidebar'])

  const connected = makeContext({ host: 'fixture' })
  menu.open(0)
  menu.handleKey('down', connected)
  menu.handleKey('return', connected)
  assert.equal(menu.active, false)
  assert.deepEqual(events, ['toggleSidebar', 'openFolder'])
  assert.ok(draws > 0)
})
