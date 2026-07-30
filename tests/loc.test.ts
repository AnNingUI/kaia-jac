import { describe, expect, test } from 'vitest'
import { positionAt, ensureNodeLoc, formatCallsite } from '../src/core/loc.ts'

describe('loc helpers', () => {
  test('positionAt maps offset to 1-based line / 0-based column', () => {
    const src = 'aaa\nbbb\nccc'
    //          0123 4567 890
    expect(positionAt(src, 0)).toEqual({ line: 1, column: 0, offset: 0 })
    expect(positionAt(src, 3)).toEqual({ line: 1, column: 3, offset: 3 }) // at \n
    expect(positionAt(src, 4)).toEqual({ line: 2, column: 0, offset: 4 }) // 'b'
    expect(positionAt(src, 8)).toEqual({ line: 3, column: 0, offset: 8 }) // 'c'
    expect(positionAt(src, 10)).toEqual({ line: 3, column: 2, offset: 10 })
  })

  test('ensureNodeLoc attaches Babel-compatible loc', () => {
    const src = 'const x = foo()\n'
    //          012345678901234
    const node: any = { type: 'CallExpression', start: 10, end: 15 }
    ensureNodeLoc(node, src)
    expect(node.loc.start).toEqual({ line: 1, column: 10, index: 10 })
    expect(node.loc.end).toEqual({ line: 1, column: 15, index: 15 })
  })

  test('formatCallsite', () => {
    const src = 'a\n$callsite()'
    // offset of $ is 2
    expect(formatCallsite('/abs/path/main.ts', src, 2)).toBe('main.ts:2:0')
  })
})
