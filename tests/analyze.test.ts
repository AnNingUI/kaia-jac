import { describe, expect, test } from 'vitest'
import { parseSync } from 'oxc-parser'
import { walk } from 'oxc-walker'
import { collectFreeVars, isSafeDepPath } from '../src/core/analyze.ts'

function effectCallback(src: string) {
  const program = parseSync('t.tsx', src, { lang: 'tsx' }).program
  const arrows: any[] = []
  walk(program as any, {
    enter(n) {
      if ((n as any).type === 'ArrowFunctionExpression') arrows.push(n)
    },
  })
  // Prefer the largest block-bodied arrow (the effect callback, not helpers)
  const arrow =
    arrows
      .filter((a) => a.body?.type === 'BlockStatement')
      .sort(
        (a, b) =>
          (b.end ?? 0) - (b.start ?? 0) - ((a.end ?? 0) - (a.start ?? 0)),
      )[0] ?? arrows[0]
  return { arrow, src }
}

describe('collectFreeVars', () => {
  test('collects outer bindings, skips locals and globals', () => {
    const src = `
      function Comp() {
        const count = 1, user = { id: 2 }, url = '/x'
        const setData = (x) => x
        useEffect(() => {
          const local = count + 1
          console.log(user.id, local)
          setData(fetch(url))
          window.addEventListener('resize', () => {})
        })
      }
    `
    const { arrow } = effectCallback(src)
    const { deps } = collectFreeVars(arrow, src)
    expect(deps).toContain('count')
    expect(deps).toContain('user.id')
    expect(deps).toContain('url')
    expect(deps).toContain('setData')
    expect(deps).not.toContain('local')
    expect(deps).not.toContain('console')
    expect(deps).not.toContain('window')
    expect(deps).not.toContain('fetch')
  })

  test('isSafeDepPath', () => {
    expect(isSafeDepPath('user.id')).toBe(true)
    expect(isSafeDepPath('a.b.c')).toBe(true)
    expect(isSafeDepPath('foo')).toBe(true)
    expect(isSafeDepPath('user["id"]')).toBe(false)
    expect(isSafeDepPath('a+b')).toBe(false)
    expect(isSafeDepPath('')).toBe(false)
  })
})
