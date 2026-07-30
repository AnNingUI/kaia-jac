/**
 * Source position helpers.
 *
 * oxc-parser exposes `start` / `end` offsets on nodes, not Babel-style `loc`.
 * These utilities map offsets back to line/column for callsite macros.
 */

export interface SourcePosition {
  /** 1-based line number (Babel / most editor convention). */
  line: number
  /** 0-based column (Babel convention). */
  column: number
  /** 0-based character offset into the full source. */
  offset: number
}

/**
 * Convert a 0-based character offset into line/column.
 * Uses `\n` as line break (same as typical JS source indexing).
 */
export function positionAt(source: string, offset: number): SourcePosition {
  const len = source.length
  const off = Math.max(0, Math.min(offset | 0, len))

  let line = 1
  let lineStart = 0
  for (let i = 0; i < off; i++) {
    if (source.charCodeAt(i) === 10 /* \n */) {
      line++
      lineStart = i + 1
    }
  }
  return {
    line,
    column: off - lineStart,
    offset: off,
  }
}

/**
 * Attach Babel-compatible `loc` onto a node that only has `start`/`end`.
 * Mutates the node in place and returns it.
 */
export function ensureNodeLoc<T extends { start?: number; end?: number; loc?: any }>(
  node: T,
  source: string,
): T {
  if (node.loc?.start && node.loc?.end) return node
  const start = typeof node.start === 'number' ? node.start : 0
  const end = typeof node.end === 'number' ? node.end : start
  const startPos = positionAt(source, start)
  const endPos = positionAt(source, end)
  node.loc = {
    start: { line: startPos.line, column: startPos.column, index: start },
    end: { line: endPos.line, column: endPos.column, index: end },
  }
  return node
}

/**
 * Format a compact callsite string: `file:line:column`.
 */
export function formatCallsite(
  file: string,
  source: string,
  offset: number,
  basename = true,
): string {
  const pos = positionAt(source, offset)
  let name = file
  if (basename) {
    const parts = file.split(/[/\\]/)
    name = parts[parts.length - 1] || file
  }
  return `${name}:${pos.line}:${pos.column}`
}
