/**
 * Vite entry.
 * @module
 */
import unplugin from './index.ts'

const vite = unplugin.vite as typeof unplugin.vite
export default vite
export { vite as 'module.exports' }
