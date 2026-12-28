import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Agent, Period, Scope, Session, Snapshot, View } from '../types'
import { BROWN, COAL, CREAM, DONE, HOT_FILL, INK, MIST, MUTED, OLIVE, RUST, SAGE, SAND, WORKING, avatar, center, frame, headline, rainbow, runs } from './brutal'
import type { Cell } from './brutal'
import { age, cacheRate, count, inScope, modelName, money, sum, tokens, tree, whole } from './model'

const PANE = 'brutal-metrics'
const COMMAND = 'metrics'
const REFRESH_MS = 5000
const SHOWN = 4

/** A step of the rainbow, the poses and the blinks; only while an agent is active. */
const TICK_MS = 1000

const snapshot = atom({ plugin: 'brutal-metrics', key: 'snapshot' } as const, null, { shape: 'snapshot-2' })
const view = atom({ plugin: 'brutal-metrics', key: 'view' } as const, { scope: 'project', period: 'total', expanded: [] }, {
  shape: 'view-1',
})

const SCOPES: readonly [Scope, string][] = [
  ['session', 'SESSION'],
  ['project', 'PROJECT'],
  ['all', 'ALL'],
]
const PERIODS: readonly [Period, string][] = [
  ['total', 'TOTAL'],
  ['turn', 'LAST TURN'],
]

let isReading = false
// The pane of another mod that is holding this session for an answer.
let holding: { pane: string; isPlaced: boolean } | null = null

const selfOf = async ($: EngineInterface): Promise<string> =>
  (await $.session.info()).transcriptPath.split('/').pop()?.replace(/\.jsonl$/, '') ?? ''

// A mod that stops a tool call to ask (blast-radius) leaves the session "busy": nothing else tells.
// The store is shared by every session, so their sidebars see it too.
const release = async ($: EngineInterface): Promise<void> => {
  if (!holding) return
  holding = null
  $.ui.status(undefined)
  await $.store.delete(`hold:${await selfOf($)}`)
}
// What the last drawing showed, for the timer; a reload starts it over.
let tick = 0
let isActive = false

const refresh = async ($: EngineInterface): Promise<void> => {
  if (isReading) return
  isReading = true
  try {
    const selfId = await selfOf($)
    const ran = await $.process.run(['python3', '-I', `${$.plugin.root}/collector/collect.py`], { timeoutMs: 20_000 })
    if (ran.exitCode !== 0) throw new Error(ran.stderr.trim().split('\n').pop() || `exit ${ran.exitCode}`)
    const { now, sessions } = JSON.parse(ran.stdout) as Pick<Snapshot, 'now' | 'sessions'>
    const cwd = sessions.find(s => s.id === selfId)?.cwd ?? ''
    const held = new Set(await $.store.keys())
    const marked = sessions.map(s => (held.has(`hold:${s.id}`) ? { ...s, status: 'waiting' as const } : s))
    await update($, snapshot, () => ({ now, sessions: marked, selfId, cwd, error: null }))
  } catch (error) {
    // The last figures stay on screen, marked stale.
    const why = error instanceof Error ? error.message : String(error)
    await update($, snapshot, old => ({ ...(old ?? { now: 0, sessions: [], selfId: '', cwd: '' }), error: why }))
  } finally {
    isReading = false
  }
}

const isOpen = async ($: EngineInterface) => (await $.ui.panes()).some(p => p.id === PANE)
const open = ($: EngineInterface) => $.ui.open({ id: PANE, title: 'Metrics', columns: 46 })

const choose = async ($: EngineInterface, change: Partial<View>) => {
  await update($, view, old => ({ ...old, ...change }))
  const { scope, period } = await read($, view)
  await $.store.set('view', { scope, period })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    if (e.isInteractive) {
      await $.store.delete(`hold:${await selfOf($)}`)
      await $.command.register({ name: COMMAND, description: 'Show or hide the agents, subagents and cost sidebar' })
      const kept = (await $.store.get('view')) as Pick<View, 'scope' | 'period'> | undefined
      if (kept) await update($, view, old => ({ ...old, ...kept }))
      if ((await $.store.get('isHidden')) !== true) void open($)
      void refresh($)
      $.clock.every(REFRESH_MS, () => {
        void isOpen($).then(shown => (shown ? refresh($) : undefined))
      })
      $.clock.every(TICK_MS, () => {
        if (!isActive) return
        tick += 1
        $.ui.invalidate('ui.render')
      })
    }
    return next(e)
  })

  on('ui.open', async ($, e, next) => {
    const opened = await next(e)
    const asker = next.origin.plugin
    // Asking for the keyboard while a turn runs means an answer is wanted.
    if (e.focus && asker !== $.plugin.name && (await $.session.info()).state?.status !== 'idle') {
      holding = { pane: e.id, isPlaced: opened.value?.isPlaced === true }
      await $.store.set(`hold:${await selfOf($)}`, asker)
      $.ui.status(`NEEDS YOU · ${asker}`)
      void $.ui.notify(`${asker} is waiting for your answer`, { title: 'Claude Code' })
      void refresh($)
    }
    return opened
  })

  // A pane that was never drawn (the question shows above the prompt) sends no close.
  on('tool.call', async ($, e, next) => {
    if (holding && !holding.isPlaced) await release($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) await release($)
    return next(e)
  })

  on('ui.close', async ($, e, next) => {
    const closed = await next(e)
    if (holding && e.id === holding.pane) await release($)
    return closed
  })

  on('command.run', { command: COMMAND }, async $ => {
    const pane = (await $.ui.panes()).find(p => p.id === PANE)
    if (pane?.isShown) {
      await $.store.set('isHidden', true)
      await $.ui.close({ id: PANE })
      return { text: 'Metrics hidden. /metrics shows it again.' }
    }
    await $.store.set('isHidden', false)
    void refresh($)
    // Behind another plugin's tab: opened anew, it comes to the front.
    if (pane) await $.ui.close({ id: PANE })
    await open($)
    return { text: 'Metrics opened.' }
  })

  // Closed by hand: the next sessions start without it, until /metrics.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (e.origin.kind === 'person') await $.store.set('isHidden', true)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    const { scope, period, expanded } = await read($, view)
    const width = Math.min(64, Math.max(26, e.props.bodyColumns))
    const isNarrow = width < 42
    const isLit = tick % 2 === 0 // the blink of what needs the person

    const Line = (cells: readonly Cell[]) => (
      <Text wrap="truncate-end">
        {runs(cells).map(r => (
          <Text color={r.fg} backgroundColor={r.bg}>{r.text}</Text>
        ))}
      </Text>
    )

    // A box of exact size in a hard frame; every row inside is cut to one line, so the sides fit.
    const Framed = (w: number, tall: number, colorAt: (at: number) => string, fill: string, body: JSX.Element) => {
      const edge = frame(w - 2, tall, colorAt)
      return (
        <Box flexDirection="column" width={w} flexShrink={0} backgroundColor={fill}>
          {Line(edge.top)}
          <Box height={tall}>
            <Box flexDirection="column" width={1} flexShrink={0}>{edge.left.map(c => Line([c]))}</Box>
            <Box flexDirection="column" width={w - 2} height={tall} flexShrink={0} overflow="hidden">{body}</Box>
            <Box flexDirection="column" width={1} flexShrink={0}>{edge.right.map(c => Line([c]))}</Box>
          </Box>
          {Line(edge.bottom)}
        </Box>
      )
    }

    const Split = (left: JSX.Element, right: JSX.Element) => (
      <Box justifyContent="space-between" columnGap={1}>
        <Box flexShrink={1} overflow="hidden">{left}</Box>
        <Box flexShrink={0}>{right}</Box>
      </Box>
    )

    // Solid for what is going on, outlined for what is over.
    const Stamp = (label: string, color: string, isSolid: boolean) =>
      isSolid ? (
        <Text bold color={INK} backgroundColor={color}>{` ${label} `}</Text>
      ) : (
        <Text bold color={color}>{`[${label}]`}</Text>
      )

    if (!snap) return <Text bold color={SAND}>READING…</Text>

    const list = inScope(snap, scope)
    const agents = list.flatMap(s => s.subagents)
    const all = sum(list.map(s => whole(s, period)))
    const working = list.filter(s => s.status === 'busy').length
    const running = agents.filter(a => a.status === 'running').length
    const waiting = list.filter(s => s.status === 'waiting').length
    const fullest = Math.max(0, ...list.map(s => Math.round((s.ctx / s.window) * 100)))
    isActive = working + running + waiting > 0

    const fill = waiting ? RUST : SAGE
    const inner = width - 2

    const Tab = (key: string, label: string, w: number, isOn: boolean, change: Partial<View>) => (
      <Button key={key} plain onPress={() => choose($, change)}>
        <Text bold color={isOn ? fill : INK} backgroundColor={isOn ? INK : fill}>
          {isOn || label.length > w - 2 ? center(label, w) : `[${center(label, w - 2)}]`}
        </Text>
      </Button>
    )

    const thirds = [Math.floor((inner - 2) / 3), Math.floor((inner - 2) / 3), inner - 2 - 2 * Math.floor((inner - 2) / 3)]
    const rule = (joint: string) => (
      <Text bold color={INK}>{thirds.map(w => '━'.repeat(w)).join(joint)}</Text>
    )
    const Grid = (cells: readonly [string, string, boolean?][]) => [
      <Text bold color={INK}>
        {cells.map(([value, , isHigh], i) => (
          <Text color={isHigh ? BROWN : INK}>{center(value, thirds[i] ?? 0) + (i < 2 ? '┃' : '')}</Text>
        ))}
      </Text>,
      <Text color={INK}>{cells.map(([, label], i) => center(label, thirds[i] ?? 0)).join('┃')}</Text>,
    ]

    const half = Math.floor((inner - 3) / 2)
    const third = Math.floor((inner - 4) / 3)
    const figure = headline(money(all.usd, all.isEstimated), INK)
    const summary = Framed(
      width,
      14,
      () => (waiting ? SAND : MIST),
      fill,
      <Box flexDirection="column">
        <Box paddingX={1} flexDirection="column">
          {Split(
            <Text bold wrap="truncate-end" color={INK}>
              {working + running ? `${working + running} WORKING` : list.length ? 'ALL IDLE' : 'NO AGENTS'}
            </Text>,
            waiting ? Stamp(`${waiting} NEEDS YOU`, isLit ? SAND : RUST, true) : <Text> </Text>,
          )}
          <Box justifyContent="space-between">
            {PERIODS.map(([id, label]) => Tab(`period-${id}`, label, half, period === id, { period: id }))}
          </Box>
        </Box>
        <Box flexDirection="column" alignItems="center" width="100%">
          {figure.map(Line)}
          <Text color={INK}>EST. COST</Text>
        </Box>
        {rule('┳')}
        {Grid([[`${list.length}`, 'AGENTS'], [`${agents.length}`, inner < 34 ? 'SUBS' : 'SUBAGENTS'], [`${running}`, 'RUNNING']])}
        {rule('╋')}
        {Grid([[count(tokens(all)), 'TOKENS'], [`${cacheRate(all)}%`, 'CACHE'], [`${fullest}%`, 'CTX MAX', fullest >= 80]])}
        {rule('┻')}
        <Box paddingX={1} justifyContent="space-between">
          {SCOPES.map(([id, label]) => Tab(`scope-${id}`, label, third, scope === id, { scope: id }))}
        </Box>
      </Box>,
    )

    const Portrait = (id: string, rows: readonly Cell[][]) => (
      <Box flexDirection="row" flexShrink={0} width={9}>
        <Box key={`portrait-${id}`} flexDirection="column" width={8} backgroundColor={INK}>{rows.map(Line)}</Box>
        <Box flexDirection="column" width={1}>{rows.map(() => Line([{ ch: '┃', fg: OLIVE }]))}</Box>
      </Box>
    )

    const subagent = (a: Agent, depth: number) => {
      const isRunning = a.status === 'running'
      const indent = Math.min(depth + 1, 3)
      const w = width - indent
      return (
        <Box paddingLeft={indent}>
          {Framed(
            w,
            3,
            isRunning ? rainbow(tick) : () => OLIVE,
            COAL,
            <Box height={3}>
              {Portrait(a.id, avatar(a.id, isRunning ? tick % 3 : 0).slice(isRunning ? 0 : 1, isRunning ? 3 : 4))}
              <Box flexDirection="column" width={w - 11} paddingX={1}>
                {Split(
                  <Text bold wrap="truncate-end" color={isRunning ? CREAM : MIST}>{a.type.toUpperCase()}</Text>,
                  isRunning
                    ? Stamp(isNarrow ? '▶' : 'WORKING', WORKING, true)
                    : a.status === 'done'
                      ? Stamp(isNarrow ? '✓' : 'DONE', DONE, false)
                      : Stamp(isNarrow ? '■' : 'STOPPED', RUST, false),
                )}
                <Text wrap="truncate-end" color={MUTED}>{isRunning && a.tool ? `▸ ${a.tool}` : a.description || '—'}</Text>
                {Split(
                  <Text wrap="truncate-end" color={MUTED}>
                    {`${modelName(a.model)}${isNarrow ? '' : ` ${count(tokens(a[period]))} ${age(snap.now - a.updatedAt)}`}`}
                  </Text>,
                  <Text bold color={CREAM}>{money(a[period].usd, a[period].isEstimated)}</Text>,
                )}
              </Box>
            </Box>,
          )}
        </Box>
      )
    }

    const card = (s: Session) => {
      const used = Math.min(1, s.ctx / s.window)
      const total = whole(s, period)
      const branches = tree(s.subagents, period)
      const isExpanded = expanded.includes(s.id)
      // Running agents always show, whatever their place.
      const shown = branches.filter((b, i) => isExpanded || i < SHOWN || b.agent.status === 'running')
      const rest = branches.filter(b => !shown.includes(b))
      const isBusy = s.status === 'busy'
      const isHot = s.status === 'waiting'
      const isLive = isBusy || s.subagents.some(a => a.status === 'running')
      const room = width - 13
      const segments = Math.min(24, room)
      const segment = (i: number) =>
        i < Math.round((s.base / s.window) * segments)
          ? SAGE
          : i < Math.max(s.ctx ? 1 : 0, Math.round(used * segments))
            ? used >= 0.8 ? RUST : SAND
            : OLIVE
      const subs = sum(s.subagents.map(a => a[period]))
      const extra = s.extra[period]
      return (
        <Box flexDirection="column" marginTop={1}>
          {Framed(
            width,
            5,
            isHot ? () => RUST : isLive ? rainbow(tick) : () => OLIVE,
            isHot ? HOT_FILL : COAL,
            <Box height={5}>
              {Portrait(s.id, avatar(s.id, isLive || isHot ? tick % 3 : 0))}
              <Box flexDirection="column" width={width - 11} paddingX={1}>
                {Split(
                  <Text bold wrap="truncate-end" color={s.id === snap.selfId ? DONE : CREAM}>{s.name.toUpperCase()}</Text>,
                  isHot
                    ? Stamp(isNarrow ? '!' : 'NEEDS YOU', isLit ? SAND : HOT_FILL, true)
                    : isBusy
                      ? Stamp(isNarrow ? '▶' : 'WORKING', WORKING, true)
                      : Stamp(isNarrow ? '–' : 'IDLE', DONE, false),
                )}
                {Line(Array.from({ length: segments }, (_, i) => ({ ch: '▬', fg: segment(i) })))}
                {Split(
                  <Text wrap="truncate-end" color={MUTED}>
                    <Text bold color={used >= 0.8 ? RUST : CREAM}>{`${count(s.ctx)}/${count(s.window)}`}</Text>
                    {isNarrow ? '' : ` ⚡${cacheRate(s[period])}% ${s.updatedAt ? age(snap.now - s.updatedAt) : ''}`}
                  </Text>,
                  <Text bold color={CREAM}>{money(total.usd, total.isEstimated)}</Text>,
                )}
                <Text wrap="truncate-end" color={MUTED}>
                  {`${modelName(s.model)}${isBusy && s.tool ? ` ▸ ${s.tool}` : ` ${s.cwd.split('/').pop() ?? ''}`}`}
                </Text>
                <Text wrap="truncate-end" color={SAND}>
                  {isNarrow && s.subagents.length ? `${s.subagents.length} SUB ${money(subs.usd)}` : `MAIN ${money(s[period].usd)}${s.subagents.length ? ` SUB ${money(subs.usd)}` : ''}${extra.usd > 0 ? ` SIDE ${money(extra.usd)}` : ''}`}
                </Text>
              </Box>
            </Box>,
          )}
          {shown.map(b => subagent(b.agent, b.depth))}
          {(rest.length > 0 || (isExpanded && branches.length > SHOWN)) && (
            <Box paddingLeft={1}>
              <Button
                key={`more-${s.id}`}
                plain
                onPress={() =>
                  choose($, { expanded: isExpanded ? expanded.filter(id => id !== s.id) : [...expanded, s.id] })
                }
              >
                <Text bold color={SAND}>
                  {rest.length ? `[+${rest.length} MORE ${money(sum(rest.map(b => b.agent[period])).usd)}]` : '[SHOW LESS]'}
                </Text>
              </Button>
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" width={width}>
        {snap.error !== null && (
          <Box width={width} backgroundColor={RUST} paddingX={1} justifyContent="space-between" columnGap={1}>
            <Text bold wrap="truncate-end" color={CREAM}>{`STALE · ${snap.error}`}</Text>
            <Button key="retry" plain onPress={() => refresh($)}>
              <Text bold color={RUST} backgroundColor={INK}>{' RETRY '}</Text>
            </Button>
          </Box>
        )}
        {summary}
        {list.map(card)}
      </Box>
    )
  })
}
