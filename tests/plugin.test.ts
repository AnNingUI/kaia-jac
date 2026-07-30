import { rollup } from 'rollup'
import { describe, expect, test, vi } from 'vitest'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Jsc from '../src/rollup.ts'

const dir = path.dirname(fileURLToPath(import.meta.url))

vi.spyOn(Math, 'random').mockReturnValue(0.5)

async function build(fixture: string) {
  const bundle = await rollup({
    input: path.join(dir, 'fixtures', fixture),
    plugins: [Jsc()],
    onwarn(warning, warn) {
      if (warning.code === 'EMPTY_BUNDLE') return
      if (warning.code === 'UNRESOLVED_IMPORT') return
      warn(warning)
    },
  })
  const result = await bundle.generate({ format: 'es' })
  return result.output.map((o) => ('code' in o ? o.code : '')).join('\n')
}

describe('kaia-jsc plugin', () => {
  test('inlines simple macro values', async () => {
    const out = await build('basic.js')
    expect(out).toContain('0.5')
    expect(out).toMatch(/\b1\b/)
    expect(out).toContain('bar-value')
    expect(out).not.toContain('with { type:')
    expect(out).not.toContain('getRandom')
  })

  test('$once user macro emits real getter via quote+fn only', async () => {
    const out = await build('once.js')
    expect(out).toContain('get')
    expect(out).toContain('value')
    expect(out).toContain('TextEncoder')
    // Must NOT be the broken value-stringify shape
    expect(out).not.toMatch(/"_value"\s*:\s*null/)
    expect(out).not.toMatch(/"value"\s*:\s*\{\s*\}/)
    // no core once helper baked into output names
    expect(out).not.toContain('_kaia_once_v')
    // $add
    expect(out).toContain('3')
    // $quoteDemo
    expect(out).toContain('21')
    expect(out).toContain('*')
    // $callsite → once.js:line:column (loc attached from oxc offsets)
    expect(out).toMatch(/once\.js:\d+:\d+/)
  })

  test('$useEffect auto-collects free vars into deps array', async () => {
    const out = await build('effect.js')
    expect(out).toContain('useEffect')
    // auto deps (order may be sorted)
    expect(out).toMatch(/\[.*count.*\]/)
    expect(out).toMatch(/\[.*user\.id.*\]/)
    expect(out).toMatch(/\[.*url.*\]/)
    expect(out).toMatch(/\[.*setData.*\]/)
    // local must not appear as dep
    expect(out).not.toMatch(/\[\s*local\s*\]/)
    expect(out).not.toMatch(/,\s*local\s*,/)
    // callback body preserved
    expect(out).toContain('const local')
  })
})
