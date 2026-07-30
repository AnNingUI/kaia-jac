/**
 * Rspack entry.
 * @module
 */
import unplugin from './index.ts'

const rspack = unplugin.rspack as typeof unplugin.rspack
export default rspack
export { rspack as 'module.exports' }
