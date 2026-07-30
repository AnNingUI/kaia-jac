/**
 * Rollup entry.
 * @module
 */
import unplugin from './index.ts'

const rollup = unplugin.rollup as typeof unplugin.rollup
export default rollup
export { rollup as 'module.exports' }
