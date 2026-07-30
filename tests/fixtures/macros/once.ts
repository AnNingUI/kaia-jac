import { code, type MacroContext } from '../../../src/api.ts'

/**
 * User-level $once — composed only from generic code.quote / code.fn.
 * Demonstrates that getters need no core special-case helper.
 */
export function $once<T>(this: MacroContext, createFunc: () => T) {
  const factory = code.fn(createFunc)
  return code.quote`(() => {
    let _v;
    return {
      get value() {
        return _v ??= ${factory}();
      }
    };
  })()`
}

export function $add(this: MacroContext, a: number, b: number) {
  return a + b
}

export function $callsite(this: MacroContext) {
  const call = this.ast.call as any
  const loc = call.loc?.start
  const file = this.id.split(/[/\\]/).pop()!
  // kaia-jsc guarantees loc on ast.call (derived from oxc start/end)
  if (loc && typeof loc.line === 'number') {
    return `${file}:${loc.line}:${loc.column}`
  }
  throw new Error('$callsite: ast.call.loc missing — kaia-jsc should attach it')
}

export function $quoteDemo(this: MacroContext, n: number) {
  return code.quote`(${code.lit(n)} * 2)`
}
