import { getRandom, foo, bar } from './macros/basic.ts' with { type: 'macro' }

export const r = getRandom()
export const f = foo
export const b = bar
