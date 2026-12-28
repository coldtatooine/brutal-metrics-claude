export type Figures = {
  usd: number
  /** A model here has no list price in the table: its family's price is used. */
  isEstimated: boolean
  in: number
  out: number
  cacheRead: number
  cacheWrite: number
}
export type Period = 'total' | 'turn'
export type Scope = 'session' | 'project' | 'all'
export type Agent = Record<Period, Figures> & {
  id: string
  type: string
  description: string
  model: string | null
  status: 'running' | 'done' | 'stopped'
  startedAt: string | null
  updatedAt: number
  tool: string | null
  ctx: number
  parentId: string | null
}
export type Session = Record<Period, Figures> & {
  id: string
  name: string
  cwd: string
  status: 'busy' | 'waiting' | 'idle'
  model: string | null
  ctx: number
  /** The context of the first request: system prompt, tools, rules, MCP. */
  base: number
  window: number
  tool: string | null
  calls: number
  tools: number
  startedAt: number | null
  updatedAt: number | null
  extra: Record<Period, Figures>
  subagents: Agent[]
}
export type Snapshot = {
  now: number
  sessions: Session[]
  /** This session's id and folder, for the scope. */
  selfId: string
  cwd: string
  error: string | null
}
export type View = { scope: Scope; period: Period; expanded: string[] }

declare module 'claude-code' {
  interface PluginState {
    'brutal-metrics': { snapshot: Shaped<Snapshot | null>; view: Shaped<View> }
  }
}
