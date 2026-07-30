import type { FilterPattern } from 'unplugin'
import type { InlineConfig, ViteDevServer } from 'vite'
import type { Transformer } from './types.ts'

export interface Options {
  /**
   * Files to include.
   * @default [/\.[cm]?[jt]sx?$/]
   */
  include?: FilterPattern

  /**
   * Files to exclude.
   * @default [/node_modules/, /\.d\.[cm]?ts$/]
   */
  exclude?: FilterPattern

  /**
   * Vite dev server instance. If omitted and the host is Vite, the current
   * server is reused; otherwise a lightweight server is created for vite-node.
   */
  viteServer?: ViteDevServer | false

  /** Vite config used when creating a built-in server. */
  viteConfig?: InlineConfig

  /**
   * Plugin order (Vite / Webpack).
   * @default 'pre'
   */
  enforce?: 'pre' | 'post' | undefined

  /**
   * Import attribute mapping that marks macro modules.
   * @default { type: 'macro' }
   */
  attrs?: Record<string, string>

  /**
   * Extra AST transformers (unplugin-ast style).
   * Run after macro expansion on the same MagicString buffer.
   */
  transformer?: Transformer | Transformer[]
}

export type OptionsResolved = Omit<
  Required<Options>,
  'enforce' | 'viteServer' | 'transformer'
> & {
  enforce?: Options['enforce']
  viteServer?: Options['viteServer']
  transformer: Transformer[]
}

export function resolveOptions(options: Options = {}): OptionsResolved {
  const transformer = options.transformer
    ? Array.isArray(options.transformer)
      ? options.transformer
      : [options.transformer]
    : []

  return {
    include: options.include || [/\.[cm]?[jt]sx?$/],
    exclude: options.exclude || [/node_modules/, /\.d\.[cm]?ts$/],
    viteServer: options.viteServer,
    viteConfig: options.viteConfig || {},
    enforce: 'enforce' in options ? options.enforce : 'pre',
    attrs: options.attrs || { type: 'macro' },
    transformer,
  }
}
