import { describe, expect, test } from 'vitest'
import { code, isCode, CODE_BRAND } from '../src/core/code.ts'

describe('code primitives', () => {
  test('lit encodes primitives', () => {
    expect(code.emitExpression(code.lit(1))).toBe('1')
    expect(code.emitExpression(code.lit('hi'))).toBe('"hi"')
    expect(code.emitExpression(code.lit(true))).toBe('true')
    expect(code.emitExpression(code.lit(null))).toBe('null')
    expect(code.emitExpression(code.lit(undefined))).toBe('undefined')
    expect(code.emitExpression(code.lit(10n))).toContain('10')
  })

  test('ident rejects invalid names', () => {
    expect(() => code.ident('1abc')).toThrow(/Invalid identifier/)
    expect(code.emitExpression(code.ident('foo'))).toBe('foo')
  })

  test('value encodes plain data', () => {
    const c = code.value({ a: 1, b: [true, null] })
    expect(isCode(c)).toBe(true)
    expect(c[CODE_BRAND]).toBe(true)
    const src = code.emitExpression(c)
    expect(src).toContain('a')
    expect(src).toContain('1')
  })

  test('value encodes Date and RegExp', () => {
    expect(code.emitExpression(code.value(new Date(0)))).toContain('Date')
    expect(code.emitExpression(code.value(/ab+c/g))).toMatch(/ab\+c/)
  })

  test('value rejects Promise and Symbol', () => {
    expect(() => code.value(Promise.resolve(1))).toThrow(/Promise/)
    expect(() => code.value(Symbol('x'))).toThrow(/Symbol/)
  })

  test('fn re-parses function source via oxc (no new Function)', () => {
    const c = code.fn(() => 42)
    const src = code.emitExpression(c)
    expect(src).toContain('42')
    expect(src).toMatch(/=>|function/)
  })

  test('object supports getters', () => {
    const c = code.object([
      {
        key: 'value',
        kind: 'get',
        method: code.fn(function () {
          return 1
        }),
      },
    ])
    const src = code.emitExpression(c)
    expect(src).toContain('get')
    expect(src).toContain('value')
  })

  test('quote splices holes as AST, not string concat', () => {
    const inner = code.lit(3)
    const c = code.quote`(() => ${inner} + 1)()`
    const src = code.emitExpression(c)
    expect(src).toContain('3')
    expect(src).not.toContain('__kaia_jsc_hole_')
  })

  test('quote + fn compose a lazy getter without a once helper', () => {
    const factory = code.fn(() => 1)
    const c = code.quote`(() => {
      let _v;
      return {
        get value() {
          return _v ??= ${factory}();
        }
      };
    })()`
    const src = code.emitExpression(c)
    expect(src).toContain('get')
    expect(src).toContain('value')
    expect(src).toContain('_v')
  })

  test('returned string stays a string literal (not injectable code)', () => {
    const c = code.value('foo.bar()')
    const src = code.emitExpression(c)
    expect(src).toBe('"foo.bar()"')
  })

  test('trusted parses source to AST (validated, not raw inject)', () => {
    const c = code.trusted('({ get x() { return 1 } })')
    const src = code.emitExpression(c)
    expect(src).toContain('get')
    expect(src).toContain('x')
    expect(isCode(c)).toBe(true)
  })
})
