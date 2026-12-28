// The look of https://github.com/coldtatooine/brutal-metrics in terminal cells: its ten swatches,
// its mirrored 8x8 sprites and its low-poly rainbow. Two pixels stack in one cell as half blocks.

export const PALETTE = ['#0a1312', '#1d1e19', '#3d3f34', '#7a8076', '#95a7a7', '#adc1cc', '#b09270', '#95553a', '#522d1b', '#26150d'] as const
export const [INK, COAL, OLIVE, SAGE, MIST, SKY, SAND, RUST, BROWN] = PALETTE
export const CREAM = '#e8e4d8'
export const MUTED = '#8b9296'
export const WORKING = '#e5c07b'
export const DONE = '#61afef'
/** Rust at 15% over coal: the fill of a card that needs the person. */
export const HOT_FILL = '#2f261e'

export type Cell = { ch: string; fg?: string; bg?: string }
export type Run = { text: string; fg?: string; bg?: string }

/** Neighbouring cells of the same colors as one run. */
export const runs = (cells: readonly Cell[]): Run[] => {
  const out: Run[] = []
  for (const { ch, fg, bg } of cells) {
    const last = out[out.length - 1]
    if (last && last.fg === fg && last.bg === bg) last.text += ch
    else out.push({ text: ch, fg, bg })
  }
  return out
}

/** Rows of pixels (a color, or null for empty) as rows of half blocks. */
export const halfBlocks = (pixels: readonly (readonly (string | null)[])[]): Cell[][] => {
  const rows: Cell[][] = []
  for (let y = 0; y < pixels.length; y += 2) {
    rows.push(
      (pixels[y] ?? []).map((top, x) => {
        const low = pixels[y + 1]?.[x] ?? null
        if (top && low) return top === low ? { ch: '█', fg: top } : { ch: '▀', fg: top, bg: low }
        return top ? { ch: '▀', fg: top } : low ? { ch: '▄', fg: low } : { ch: ' ' }
      }),
    )
  }
  return rows
}

// ---- rainbow -----------------------------------------------------------------------------------
const RAINBOW = ['#ff4d4d', '#ff9f43', '#ffd93d', '#4ade80', '#38bdf8', '#818cf8', '#c084fc']
const shade = (hex: string) =>
  `#${[1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.72).toString(16).padStart(2, '0')).join('')}`
// Seven colors twice, so that lit and shaded facets alternate all the way round.
const FACETS = [...RAINBOW, ...RAINBOW].map((c, i) => (i % 2 ? shade(c) : c))
const FACET = 4

export const rainbow =
  (tick: number) =>
  (at: number): string =>
    FACETS[(Math.floor(at / FACET) + tick) % FACETS.length] ?? RUST

export type Edge = { top: Cell[]; left: Cell[]; right: Cell[]; bottom: Cell[] }

/** A hard frame around `width` x `height` cells, colored by the distance along it, clockwise. */
export const frame = (width: number, height: number, colorAt: (at: number) => string): Edge => {
  const w = width + 2
  const line = (from: string, to: string, at: (x: number) => number): Cell[] =>
    Array.from({ length: w }, (_, x) => ({ ch: x === 0 ? from : x === w - 1 ? to : '━', fg: colorAt(at(x)) }))
  const side = (at: (y: number) => number): Cell[] =>
    Array.from({ length: height }, (_, y) => ({ ch: '┃', fg: colorAt(at(y)) }))
  return {
    top: line('┏', '┓', x => x),
    right: side(y => w + y),
    bottom: line('┗', '┛', x => w + height + (w - 1 - x)),
    left: side(y => 2 * w + height + (height - 1 - y)),
  }
}

// ---- avatars -----------------------------------------------------------------------------------
const SHADE: Record<number, number> = { 3: 2, 4: 3, 5: 4, 6: 7, 7: 8, 8: 9 }

const hash = (text: string): number => {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

const random = (seed: number) => {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The sprite of an id: 8 columns by 10 pixels. Poses: 0 stand, 1 hop, 2 blink and step. */
export const avatar = (id: string, pose: number): Cell[][] => {
  const seed = hash(id)
  const r = random(seed)
  const color = 3 + (seed % 6)
  const body = PALETTE[color] ?? SAND
  const dark = PALETTE[SHADE[color] ?? 2] ?? OLIVE
  const grid: (string | null)[][] = Array.from({ length: 8 }, () => Array<string | null>(8).fill(null))
  for (let y = 1; y <= 6; y++) {
    for (let x = 0; x < 4; x++) {
      const isCore = x >= 2 && y >= 2 && y <= 5
      if (isCore || r() < (y === 1 || y === 6 ? 0.45 : 0.62)) {
        const row = grid[y]!
        row[x] = row[7 - x] = y === 6 ? dark : body
      }
    }
  }
  if (pose !== 2) grid[3]![2] = grid[3]![5] = null // the eyes, shut in the blink
  const feet = pose === 1 ? -1 : pose === 2 ? 1 : 0
  const canvas: (string | null)[][] = Array.from({ length: 10 }, () => Array<string | null>(8).fill(null))
  grid.forEach((row, y) =>
    row.forEach((c, x) => {
      const nx = y >= 6 ? x + feet : x
      if (c && nx >= 0 && nx < 8) canvas[y + (pose === 1 ? 0 : 1)]![nx] = c
    }),
  )
  return halfBlocks(canvas)
}

// ---- headline digits ---------------------------------------------------------------------------
const FONT: Record<string, string> = {
  '0': '### #.# #.# #.# ###', '1': '##. .#. .#. .#. ###', '2': '### ..# ### #.. ###', '3': '### ..# ### ..# ###',
  '4': '#.# #.# ### ..# ..#', '5': '### #.. ### ..# ###', '6': '### #.. ### #.# ###', '7': '### ..# ..# ..# ..#',
  '8': '### #.# ### #.# ###', '9': '### #.# ### ..# ###', $: '.#### #.#.. .###. ..#.# ####.', '.': '. . . . #',
  '~': '.... .#.# #.#. .... ....', '<': '..# .#. #.. .#. ..#',
}

/** Text in a 5-pixel face, three rows tall. */
export const headline = (text: string, color: string): Cell[][] => {
  const rows: (string | null)[][] = Array.from({ length: 6 }, () => [])
  ;[...text].forEach((ch, i) => {
    const glyph = (FONT[ch] ?? '...').split(' ')
    rows.forEach((row, y) => {
      if (i) row.push(null)
      row.push(...[...(glyph[y - 1] ?? '.'.repeat(glyph[0]!.length))].map(p => (p === '#' ? color : null)))
    })
  })
  return halfBlocks(rows)
}

export const center = (text: string, width: number): string => {
  const cut = text.slice(0, width)
  const left = Math.floor((width - cut.length) / 2)
  return ' '.repeat(left) + cut + ' '.repeat(width - cut.length - left)
}
