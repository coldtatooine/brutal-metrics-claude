import { expect, test } from 'claude-code/testing'

import { avatar } from '../hooks/brutal'
import { modelName, money } from '../hooks/model'

const figures = (usd: number) => ({ usd, isEstimated: false, in: 1000, out: 500, cacheRead: 9000, cacheWrite: 0 })
const both = (usd: number) => ({ total: figures(usd), turn: figures(usd / 10) })
const agent = (id: string, usd: number, status: 'running' | 'done', parentId: string | null = null) => ({
  id, type: `type-${id}`, description: 'work', model: 'claude-sonnet-5-6', status, startedAt: null, updatedAt: 0,
  tool: null, ctx: 0, parentId, ...both(usd),
})
const session = (id: string, cwd: string, usd: number, subagents: unknown[] = []) => ({
  id, name: `name-${id}`, cwd, status: 'busy', model: 'claude-opus-5-6', ctx: 200_000, base: 30_000, window: 1_000_000, tool: null,
  calls: 1, tools: 1, startedAt: 0, updatedAt: 0, extra: both(0), subagents, ...both(usd),
})
const snap = {
  now: 0, selfId: 'me', cwd: '/a', error: null,
  sessions: [
    session('me', '/a', 1, [agent('x', 2, 'done'), agent('y', 0.5, 'running', 'x')]),
    session('other', '/b', 10),
  ],
}
const PANE = {
  plugin: 'brutal-metrics', component: 'Pane', requestId: 'brutal-metrics',
  props: { title: 'Metrics', isFocused: false, bodyColumns: 46, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('cost is main plus subagents, and ALL adds the other projects', async ($, on) => {
  let view: unknown = { scope: 'project', period: 'total', expanded: [] }
  on('store.set', () => ({ value: undefined }))
  on('state.get', (_, e) =>
    ({ value: { value: { shape: `${e.key}-${e.key === 'view' ? 1 : 2}`, value: e.key === 'view' ? view : snap }, version: 1 } }) as never)
  on('state.set', (_, e) => {
    view = (e.value as { value: unknown }).value
    return { value: { isSet: true, version: 2 } } as never
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^\$3\.50$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /TYPE-Y/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /NAME-OTHER/ })).toBeUndefined()

  await ui.press({ key: 'scope-all' })
  expect(view).toMatchObject({ scope: 'all', period: 'total' })
  await ui.unmount()

  const wide = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await wide.find({ type: 'Text', text: /NAME-OTHER/ })).toBeDefined()
  expect(await wide.find({ type: 'Text', text: /^\$10\.00$/ })).toBeDefined()
  await wide.unmount()
})

test('formatting', () => {
  expect(money(0.004)).toBe('<$0.01')
  expect(money(12.345, true)).toBe('~$12.35')
  expect(modelName('claude-opus-5-6')).toBe('OPUS 5.6')
  expect(modelName('claude-haiku-4-5-20251001')).toBe('HAIKU 4.5')
  expect(avatar('a', 0)).toEqual(avatar('a', 0))
})
