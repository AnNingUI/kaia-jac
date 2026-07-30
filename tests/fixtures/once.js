import { $once, $add, $quoteDemo, $callsite } from './macros/once.ts' with { type: 'macro' }

export const te = $once(() => new TextEncoder())
export const sum = $add(1, 2)
export const doubled = $quoteDemo(21)
export const site = $callsite()
