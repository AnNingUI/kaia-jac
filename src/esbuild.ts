/**
 * esbuild entry (esbuild >= 0.15).
 * @module
 */
import unplugin from './index.ts'

const esbuild = unplugin.esbuild as typeof unplugin.esbuild
export default esbuild
export { esbuild as 'module.exports' }
