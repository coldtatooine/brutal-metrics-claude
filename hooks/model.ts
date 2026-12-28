import type { Agent, Figures, Period, Scope, Session, Snapshot } from '../types'

export const money = (usd: number, isEstimated = false): string =>
  (isEstimated ? '~' : '') +
  (usd >= 100 ? `$${Math.round(usd)}` : usd > 0 && usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`)

export const count = (n: number): string =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`

export const age = (ms: number): string => {
  const m = Math.floor(ms / 60_000)
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
}

export const modelName = (id: string | null): string =>
  (id ?? '—').replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/-(\d+)-(\d+)/, ' $1.$2').replace(/-(\d+)$/, ' $1').toUpperCase()

export const sum = (list: readonly Figures[]): Figures =>
  list.reduce(
    (a, b) => ({
      usd: a.usd + b.usd,
      isEstimated: a.isEstimated || b.isEstimated,
      in: a.in + b.in,
      out: a.out + b.out,
      cacheRead: a.cacheRead + b.cacheRead,
      cacheWrite: a.cacheWrite + b.cacheWrite,
    }),
    { usd: 0, isEstimated: false, in: 0, out: 0, cacheRead: 0, cacheWrite: 0 },
  )

/** Input, output and cache writes: cache reads are the same tokens again. */
export const tokens = (f: Figures): number => f.in + f.out + f.cacheWrite

export const cacheRate = (f: Figures): number => {
  const all = f.in + f.cacheRead + f.cacheWrite
  return all ? Math.round((f.cacheRead / all) * 100) : 0
}

/** The session, its subagents and its side calls (compaction, recaps). */
export const whole = (s: Session, period: Period): Figures =>
  sum([s[period], s.extra[period], ...s.subagents.map(a => a[period])])

export const inScope = (snap: Snapshot, scope: Scope): Session[] =>
  snap.sessions
    .filter(s => (scope === 'all' ? true : scope === 'project' ? s.cwd === snap.cwd : s.id === snap.selfId))
    .sort((a, b) => Number(b.id === snap.selfId) - Number(a.id === snap.selfId) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))

export type Branch = { agent: Agent; depth: number }

/** Subagents under the one that started them; running branches first, then the most expensive. */
export const tree = (agents: readonly Agent[], period: Period): Branch[] => {
  const ids = new Set(agents.map(a => a.id))
  const under = (parent: string | null, depth: number): Branch[] =>
    agents
      .filter(a => (a.parentId !== null && ids.has(a.parentId) ? a.parentId : null) === parent)
      .sort(
        (a, b) =>
          Number(b.status === 'running') - Number(a.status === 'running') || b[period].usd - a[period].usd,
      )
      .flatMap(agent => [{ agent, depth }, ...under(agent.id, depth + 1)])
  return under(null, 0)
}
