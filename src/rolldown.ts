/**
 * Rolldown / tsdown entry.
 * @module
 */
import unplugin from './index.ts'

/**
 * @example
 * ```ts
 * import Jsc from 'kaia-jsc/rolldown'
 * export default { plugins: [Jsc()] }
 * ```
 */
const rolldown = unplugin.rolldown as typeof unplugin.rolldown
export default rolldown
export { rolldown as 'module.exports' }
