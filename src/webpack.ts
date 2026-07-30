/**
 * Webpack entry.
 * @module
 */
import unplugin from './index.ts'

const webpack = unplugin.webpack as typeof unplugin.webpack
export default webpack
export { webpack as 'module.exports' }
