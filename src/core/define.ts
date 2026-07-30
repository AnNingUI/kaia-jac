import type { MacroContext } from './context.ts'
import type { CodeValue } from './code.ts'

/**
 * Type helper for defining a macro.
 *
 * Return either:
 * - a normal JS value (numbers, strings, plain data, functions) — safely encoded
 * - a structured `Code` value from `code.*` — TokenStream-style emission
 */
export function defineMacro<Args extends any[], Return>(
  fn: (this: MacroContext, ...args: Args) => Return,
): (...args: Args) => Return {
  return fn as (...args: Args) => Return
}

/** Alias emphasizing compile-time intent. */
export function defineComptime<Args extends any[], Return>(
  fn: (this: MacroContext, ...args: Args) => Return,
): (...args: Args) => Return {
  return defineMacro(fn)
}

export type { CodeValue }
