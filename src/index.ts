/**
 * kaia-jsc — safe compile-time macros & AST transforms for JS/TS bundlers.
 *
 * @module
 */
import { withMagicString } from 'rolldown-string'
import { createUnplugin, type UnpluginInstance } from 'unplugin'
import { ViteNodeRunner } from 'vite-node/client'
import { ViteNodeServer } from 'vite-node/server'
import { installSourcemapsSupport } from 'vite-node/source-map'
import { transformJsc } from './core/transform.ts'
import {
  resolveOptions,
  type Options,
  type OptionsResolved,
} from './core/options.ts'
import type { ModuleNode, ViteDevServer } from 'vite'

export type {
  MacroContext,
  MacroAst,
  Options,
  Transformer,
  CodeValue,
  CodeInput,
  CodeKind,
} from './core/index.ts'
export { code, isCode, defineMacro, defineComptime, CODE_BRAND } from './core/index.ts'

async function initServer(options: OptionsResolved) {
  const { createServer } = await import('vite')
  const server = await createServer({
    ...options.viteConfig,
    optimizeDeps: {
      include: [],
      noDiscovery: true,
    },
  })
  await server.pluginContainer.buildStart({})
  return server
}

const plugin: UnpluginInstance<Options | undefined, false> = createUnplugin<
  Options | undefined,
  false
>((rawOptions = {}) => {
  const options = resolveOptions(rawOptions)
  const { include, exclude } = options

  let isBuiltinServer = false
  let server: ViteDevServer
  let node: ViteNodeServer
  let runner: ViteNodeRunner | undefined

  const deps: Map<string, Set<string>> = new Map()

  let initPromise: Promise<void> | undefined
  function init() {
    if (initPromise) return initPromise
    return (initPromise = (async () => {
      isBuiltinServer = !options.viteServer
      server = options.viteServer || (await initServer(options))
      initRunner()
    })())
  }

  function initRunner() {
    node = new ViteNodeServer(server)
    installSourcemapsSupport({
      getSourceMap: (source) => node.getSourceMap(source),
    })
    runner = new ViteNodeRunner({
      root: server.config.root,
      base: server.config.base,
      fetchModule(id) {
        return node.fetchModule(id)
      },
      resolveId(id, importer) {
        return node.resolveId(id, importer)
      },
    })
  }

  async function getRunner() {
    await init()
    return runner!
  }

  return {
    name: 'kaia-jsc',
    enforce: options.enforce,

    buildEnd() {
      if (isBuiltinServer && server) {
        return server.close()
      }
    },

    transform: {
      filter: { id: { include, exclude } },
      handler: withMagicString(function (s, id) {
        return transformJsc({
          s,
          id,
          getRunner,
          deps,
          attrs: options.attrs,
          transformers: options.transformer,
          unpluginContext: this,
        })
      }),
    },

    vite: {
      configureServer(server) {
        if (options.viteServer === undefined) {
          options.viteServer = server
        }
      },

      handleHotUpdate({ file, server, modules }) {
        if (!runner) return
        const cache = runner.moduleCache
        const mod = cache.get(file)
        if (!mod) return

        node.fetchCache.delete(file)
        cache.invalidateModule(mod)

        const affected = new Set<ModuleNode>()
        for (const [id, macrosIds] of deps.entries()) {
          if (!macrosIds.has(file)) continue
          server.moduleGraph
            .getModulesByFile(id)
            ?.forEach((m) => affected.add(m))
        }
        return [...affected, ...modules]
      },
    },
  }
})

export default plugin
