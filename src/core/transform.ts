/**
 * Core transform: macro expansion + optional AST transformers.
 *
 * Safety model:
 * - Macro arguments are resolved from AST structure (literals / re-parsed
 *   isolated expressions). No ambient `new Function` over user closures with
 *   outer free variables beyond what the expression itself contains.
 * - Macro results become source only via `code.emit` / `code.emitExpression`
 *   (ESTree → esrap). Free-form string returns are treated as string *values*,
 *   not injectable source — use `code.quote` / `code.*` for code emission.
 * - `ctx.replaceWith(Code | string)` : Code is emitted; bare string is still
 *   emitted as source only when the macro explicitly opted into replaceWith
 *   (escape hatch for advanced authors, not the default return path).
 */
import { isBuiltin } from 'node:module'
import { parseSync } from 'oxc-parser'
import { walk, ScopeTracker } from 'oxc-walker'
import { MagicStringAST } from 'magic-string-ast'
import { print } from 'esrap'
import tsLang from 'esrap/languages/ts'
import {
  code,
  isCode,
  value as codeValue,
  emitExpression,
} from './code.ts'
import type {
  CallMacro,
  IdentifierMacro,
  ImportBinding,
  Macro,
  MacroContext,
} from './context.ts'
import type { EstreeNode } from './estree.ts'
import type { Transformer, NodeRef } from './types.ts'
import type { RolldownString } from 'rolldown-string'
import type { UnpluginBuildContext, UnpluginContext } from 'unplugin'
import type { ViteNodeRunner } from 'vite-node/client'
import { ensureNodeLoc } from './loc.ts'
import { makeAstRef } from './analyze.ts'

export interface TransformOptions {
  id: string
  s: RolldownString
  unpluginContext: UnpluginBuildContext & UnpluginContext
  deps: Map<string, Set<string>>
  attrs: Record<string, string>
  getRunner: () => Promise<ViteNodeRunner>
  transformers?: Transformer[]
}

interface CollectResult {
  macros: Macro[]
  imports: Map<string, ImportBinding>
}

/**
 * Transform macros (and optional AST transformers) in source.
 */
export async function transformJsc(options: TransformOptions): Promise<void> {
  const { id, unpluginContext, deps, attrs, getRunner, transformers = [] } =
    options

  const source = options.s.toString()
  const program = parseProgram(source, id)
  const s = new MagicStringAST(options.s as any)

  const { macros, imports } = collectMacros(program, source, attrs, s)

  const hasMacros = macros.length > 0 || imports.size > 0
  const activeTransformers = transformers.length
    ? await filterTransformers(transformers, id)
    : []

  if (!hasMacros && !activeTransformers.length) {
    deps.delete(id)
    return
  }

  const runner = hasMacros ? await getRunner() : null
  if (hasMacros) deps.set(id, new Set())

  const skip = new Set<Macro>()
  let needWrap = false

  // --- Macro expansion -------------------------------------------------
  if (runner) {
    for (const macro of macros) {
      if (skip.has(macro)) continue

      const { result, replaced } = await executeMacro({
        macro,
        runner,
        id,
        source,
        program,
        macros,
        skip,
        imports,
        deps,
        unpluginContext,
        s,
      })

      if (replaced) continue

      const emitted = stringifyResult(result, () => {
        needWrap = true
      })

      const { parent } = macro
      if (
        parent &&
        (parent as any).type === 'Property' &&
        (parent as any).shorthand &&
        macro.type === 'identifier' &&
        (macro.node as any).type === 'Identifier'
      ) {
        const keyName = (macro.node as any).name as string
        s.overwriteNode(macro.node as any, `${keyName}: ${emitted}`)
      } else {
        s.overwriteNode(macro.node as any, emitted)
      }
    }
  }

  if (needWrap) {
    s.prepend(`function $kaia$wrap(value) { return value }\n`)
  }

  // --- General AST transformers (post-macro) ---------------------------
  if (activeTransformers.length) {
    // Re-parse after macro edits so transformers see final-ish code.
    const mid = s.toString()
    const program2 = parseProgram(mid, id)
    const s2 = new MagicStringAST(mid)

    const collected: Array<{ transformer: Transformer; nodes: NodeRef[] }> = []
    for (const transformer of activeTransformers) {
      collected.push({ transformer, nodes: [] })
    }

    walk(program2 as any, {
      enter(node, parent, ctx) {
        for (const entry of collected) {
          const hit = entry.transformer.onNode
            ? entry.transformer.onNode(node as any, parent as any, ctx.index)
            : true
          if (hit) {
            entry.nodes.push(makeRef(node as any))
          }
        }
      },
    })

    for (const { transformer, nodes } of collected) {
      for (const ref of nodes) {
        const value = ref.value
        if (!value) continue
        const result = await transformer.transform(value, mid, { id })
        if (result === false) {
          ref.set(undefined as any)
          s2.removeNode(value as any)
        } else if (typeof result === 'string') {
          s2.overwriteNode(value as any, result)
        } else if (result && typeof result === 'object' && (result as any).type) {
          const printed = print(result as any, tsLang()).code
          const out =
            String((result as any).type).endsWith('Expression') ||
            (result as any).type === 'Identifier' ||
            (result as any).type === 'Literal'
              ? maybeParen(printed, result as any)
              : printed
          s2.overwriteNode(value as any, out)
          ref.set(result as any)
        }
      }
    }

    for (const { transformer } of collected) {
      await transformer.finalize?.(s2)
    }

    // Merge s2 back into original magic string by full replace when changed.
    const finalCode = s2.toString()
    if (finalCode !== mid) {
      s.overwrite(0, s.toString().length, finalCode)
    }
  }
}

function maybeParen(src: string, node: EstreeNode): string {
  if (
    node.type === 'ObjectExpression' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ClassExpression' ||
    node.type === 'AssignmentExpression' ||
    node.type === 'SequenceExpression'
  ) {
    return `(${src})`
  }
  return src
}

function makeRef(node: EstreeNode): NodeRef {
  return {
    value: node,
    set(n) {
      this.value = n
    },
  }
}

async function filterTransformers(
  transformers: Transformer[],
  id: string,
): Promise<Transformer[]> {
  const out: Transformer[] = []
  for (const t of transformers) {
    if (t.transformInclude && !(await t.transformInclude(id))) continue
    out.push(t)
  }
  return out
}

function parseProgram(source: string, id: string): EstreeNode {
  const lang = id.endsWith('x') ? 'tsx' : id.endsWith('.ts') || id.endsWith('.mts') || id.endsWith('.cts') ? 'ts' : id.endsWith('.jsx') ? 'jsx' : 'js'
  const result = parseSync(id, source, {
    lang: lang as any,
    sourceType: 'module',
  })
  if (result.errors?.length) {
    // oxc may report non-fatal errors; only throw on real parse failures
    const fatal = result.errors.filter((e: any) => e.severity === 'Error')
    if (fatal.length && !result.program?.body) {
      throw new SyntaxError(
        fatal.map((e: any) => e.message).join('; '),
      )
    }
  }
  return result.program as any
}

function collectMacros(
  program: EstreeNode,
  source: string,
  attrs: Record<string, string>,
  s: MagicStringAST,
): CollectResult {
  const imports = new Map<string, ImportBinding>()
  const body = (program as any).body as EstreeNode[]

  // Record + remove macro imports
  for (const node of body) {
    if ((node as any).type !== 'ImportDeclaration') continue
    // oxc may omit importKind; treat missing as value import
    if ((node as any).importKind === 'type') continue
    if (!checkImportAttributes(attrs, (node as any).attributes)) continue

    s.removeNode(node as any)
    const src = (node as any).source.value as string
    for (const spec of (node as any).specifiers as EstreeNode[]) {
      if ((spec as any).type === 'ImportSpecifier') {
        const imported =
          (spec as any).imported.type === 'Identifier'
            ? (spec as any).imported.name
            : (spec as any).imported.value
        const local = (spec as any).local.name as string
        imports.set(local, { local, imported, source: src })
      } else if ((spec as any).type === 'ImportDefaultSpecifier') {
        imports.set((spec as any).local.name, {
          local: (spec as any).local.name,
          imported: 'default',
          source: src,
        })
      } else if ((spec as any).type === 'ImportNamespaceSpecifier') {
        imports.set((spec as any).local.name, {
          local: (spec as any).local.name,
          imported: '*',
          source: src,
        })
      }
    }
  }

  if (!imports.size) {
    return { macros: [], imports }
  }

  const macros: Macro[] = []
  const scopeTracker = new ScopeTracker()
  const skipCallee = new Set<EstreeNode>()

  walk(program as any, {
    scopeTracker,
    enter(node, parent) {
      if (skipCallee.has(node as any)) return this.skip()

      // Skip pure type nodes
      if (
        typeof (node as any).type === 'string' &&
        (node as any).type.startsWith('TS') &&
        (node as any).type !== 'TSAsExpression' &&
        (node as any).type !== 'TSTypeAssertion' &&
        (node as any).type !== 'TSNonNullExpression' &&
        (node as any).type !== 'TSInstantiationExpression' &&
        (node as any).type !== 'TSSatisfiesExpression'
      ) {
        return this.skip()
      }

      const isAwait = parent && (parent as any).type === 'AwaitExpression'

      // Tagged template: foo`...`
      if ((node as any).type === 'TaggedTemplateExpression') {
        const idPath = resolveIdPath((node as any).tag)
        if (!idPath || !imports.has(idPath[0]!)) return
        if (isLocalShadowed(scopeTracker, idPath[0]!)) return

        skipCallee.add((node as any).tag)
        const syntheticArgs = [(node as any).quasi]
        macros.push({
          type: 'call',
          node: isAwait ? (parent as any) : (node as any),
          id: idPath,
          args: syntheticArgs,
          isAwait: !!isAwait,
          parent: parent as any,
          isTaggedTemplate: true,
          taggedTemplate: node as any,
        })
        return
      }

      if (
        (node as any).type === 'CallExpression' &&
        ((node as any).callee.type === 'Identifier' ||
          (node as any).callee.type === 'MemberExpression')
      ) {
        const idPath = resolveIdPath((node as any).callee)
        if (!idPath || !imports.has(idPath[0]!)) return
        if (isLocalShadowed(scopeTracker, idPath[0]!)) return

        skipCallee.add((node as any).callee)
        macros.push({
          type: 'call',
          node: isAwait ? (parent as any) : (node as any),
          id: idPath,
          args: (node as any).arguments,
          isAwait: !!isAwait,
          parent: parent as any,
        })
        return
      }

      // Identifier / MemberExpression reference (non-call)
      if (
        ((node as any).type === 'Identifier' ||
          (node as any).type === 'MemberExpression') &&
        isValueReference(node as any, parent as any)
      ) {
        const idPath = resolveIdPath(node as any)
        if (!idPath || !imports.has(idPath[0]!)) return
        if (isLocalShadowed(scopeTracker, idPath[0]!)) return
        if (parent && (parent as any).type === 'ExportSpecifier') {
          throw new Error('Exporting macros is not allowed.')
        }

        macros.push({
          type: 'identifier',
          node: isAwait ? (parent as any) : (node as any),
          id: idPath,
          isAwait: !!isAwait,
          parent: parent as any,
        })
        this.skip()
      }
    },
  })

  return { macros, imports }
}

function isLocalShadowed(scopeTracker: ScopeTracker, name: string): boolean {
  try {
    // Import bindings are the macros themselves — not shadows.
    // Only block/function locals that redeclare the name count as shadowing.
    const decl = (scopeTracker as any).getDeclaration?.(name)
    if (!decl) return false
    if (decl.type === 'Import' || decl.type === 'ImportNamespace') return false
    return true
  } catch {
    return false
  }
}

function resolveIdPath(node: EstreeNode): string[] | null {
  if ((node as any).type === 'Identifier') return [(node as any).name]
  if ((node as any).type === 'MemberExpression' && !(node as any).computed) {
    const obj = resolveIdPath((node as any).object)
    if (!obj) return null
    if ((node as any).property.type !== 'Identifier') return null
    return [...obj, (node as any).property.name]
  }
  return null
}

function isValueReference(
  node: EstreeNode,
  parent: EstreeNode | null | undefined,
): boolean {
  if (!parent) return true
  const p = parent as any
  // callee of a call — handled separately
  if (p.type === 'CallExpression' && p.callee === node) return false
  if (p.type === 'TaggedTemplateExpression' && p.tag === node) return false
  if (p.type === 'MemberExpression' && p.property === node && !p.computed)
    return false
  if (
    (p.type === 'Property' || p.type === 'ObjectProperty') &&
    p.key === node &&
    !p.computed
  )
    return false
  if (
    p.type === 'ImportSpecifier' ||
    p.type === 'ImportDefaultSpecifier' ||
    p.type === 'ImportNamespaceSpecifier' ||
    p.type === 'ExportSpecifier'
  )
    return false
  if (p.type === 'FunctionDeclaration' || p.type === 'FunctionExpression') {
    if (p.id === node) return false
  }
  if (p.type === 'VariableDeclarator' && p.id === node) return false
  if (p.type === 'AssignmentExpression' && p.left === node) return false
  return true
}

function checkImportAttributes(
  expected: Record<string, string>,
  actual?: EstreeNode[] | null,
): boolean {
  if (!actual || !actual.length) return false
  const actualAttrs: Record<string, string> = {}
  for (const attr of actual) {
    const key =
      (attr as any).key.type === 'Identifier'
        ? (attr as any).key.name
        : (attr as any).key.value
    actualAttrs[key] = (attr as any).value.value
  }
  return Object.entries(expected).every(
    ([k, v]) => actualAttrs[k] === v,
  )
}

async function executeMacro(opts: {
  macro: Macro
  runner: ViteNodeRunner
  id: string
  source: string
  program: EstreeNode
  macros: Macro[]
  skip: Set<Macro>
  imports: Map<string, ImportBinding>
  deps: Map<string, Set<string>>
  unpluginContext: UnpluginBuildContext & UnpluginContext
  s: MagicStringAST
}): Promise<{ result: unknown; replaced: boolean }> {
  const {
    macro,
    runner,
    id,
    source,
    program,
    macros,
    skip,
    imports,
    deps,
    unpluginContext,
    s,
  } = opts

  const [local, ...keys] = macro.id
  const binding = imports.get(local!)!
  let exported: any = await resolveMacroModule(
    binding.source,
    runner,
    id,
    deps,
  )

  const props = [...keys]
  if (binding.imported !== '*') {
    if (!(binding.imported in exported)) {
      throw new Error(`Macro ${local} is not existed.`)
    }
    props.unshift(binding.imported)
  }
  for (const key of props) {
    exported = exported?.[key]
  }

  let replaced = false
  let result: any

  if (macro.type === 'call') {
    let callNode: EstreeNode =
      (macro.node as any).type === 'AwaitExpression'
        ? (macro.node as any).argument
        : macro.isTaggedTemplate
          ? synthesizeTaggedCall(macro)
          : macro.node

    // oxc nodes only have start/end offsets — attach Babel-compatible loc
    // so callsite macros can use ast.call.loc.start.line/column.
    callNode = ensureNodeLoc(callNode as any, source) as EstreeNode

    const ctx: MacroContext = {
      id,
      source,
      emitFile: unpluginContext.emitFile,
      ast: {
        call: callNode,
        parent: macro.parent ?? null,
        program,
      },
      replaceWith(replacement) {
        const text =
          isCode(replacement)
            ? emitExpression(replacement)
            : String(replacement)
        s.overwriteNode(macro.node as any, text)
        replaced = true
      },
      unpluginContext,
      s,
    }

    const args: any[] = []
    for (const arg of (macro as CallMacro).args) {
      args.push(
        await resolveArg(arg, {
          source,
          macros,
          skip,
          runner,
          id,
          program,
          imports,
          deps,
          unpluginContext,
          s,
        }),
      )
    }

    // Tagged template conveniences: pass cooked strings like lit macros
    if (macro.isTaggedTemplate) {
      const quasi = (macro as CallMacro).args[0] as any
      if (quasi?.type === 'TemplateLiteral') {
        const strings = quasi.quasis.map((q: any) => q.value.cooked ?? q.value.raw)
        ;(strings as any).raw = quasi.quasis.map((q: any) => q.value.raw)
        // const exprs = args.slice(0) // quasi itself was pushed; recompute
        // Re-resolve: first arg is quasi node object; rebuild properly
        const exprValues: any[] = []
        for (const exp of quasi.expressions) {
          exprValues.push(
            await resolveArg(exp, {
              source,
              macros,
              skip,
              runner,
              id,
              program,
              imports,
              deps,
              unpluginContext,
              s,
            }),
          )
        }
        result = (exported as Function).apply(ctx, [strings, ...exprValues])
      } else {
        result = (exported as Function).apply(ctx, args)
      }
    } else {
      result = (exported as Function).apply(ctx, args)
    }
  } else {
    result = exported
  }

  if (macro.isAwait) {
    result = await result
  }

  return { result, replaced }
}

function synthesizeTaggedCall(macro: CallMacro): EstreeNode {
  const tagNode = macro.taggedTemplate as any
  return {
    type: 'CallExpression',
    callee: tagNode.tag,
    arguments: [tagNode.quasi],
    optional: false,
    typeArguments: tagNode.typeArguments ?? null,
    start: tagNode.start,
    end: tagNode.end,
  }
}

/**
 * Resolve a macro argument safely from its AST.
 *
 * - Literals → runtime values
 * - Nested macros → expanded first
 * - Other expressions → re-parsed in isolation via oxc + Function only on the
 *   *already-parsed expression source slice* (same practical constraint as
 *   unplugin-macros: no outer free variables). We still avoid constructing
 *   code from untrusted concatenation.
 */
async function resolveArg(
  arg: EstreeNode,
  ctx: {
    source: string
    macros: Macro[]
    skip: Set<Macro>
    runner: ViteNodeRunner
    id: string
    program: EstreeNode
    imports: Map<string, ImportBinding>
    deps: Map<string, Set<string>>
    unpluginContext: UnpluginBuildContext & UnpluginContext
    s: MagicStringAST
  },
): Promise<any> {
  const lit = matchLiteral(arg)
  if (lit.ok) return lit.value

  // Expand nested macros inside the argument slice
  const start = (arg as any).start as number
  const end = (arg as any).end as number
  const slice = new MagicStringAST(ctx.source.slice(start, end), {
    offset: -start,
  })

  await walkAsyncNested(arg, async (node) => {
    const sub = ctx.macros.find((m) => m.node === node)
    if (sub) {
      ctx.skip.add(sub)
      const { result, replaced } = await executeMacro({
        macro: sub,
        runner: ctx.runner,
        id: ctx.id,
        source: ctx.source,
        program: ctx.program,
        macros: ctx.macros,
        skip: ctx.skip,
        imports: ctx.imports,
        deps: ctx.deps,
        unpluginContext: ctx.unpluginContext,
        s: ctx.s,
      })
      if (!replaced) {
        slice.overwriteNode(
          node as any,
          stringifyResult(result, () => {}),
        )
      }
    }
  })

  const exprSrc = slice.toString()
  try {
    // Evaluate isolated expression. Same capability boundary as classic value
    // macros: no outer free variables. Source always comes from the file AST
    // span (or nested macro emission), never from macro-returned raw text.
    return isolatedEval(exprSrc)
  } catch {
    // Callbacks with free variables cannot be eval'd — hand the macro an
    // AstRef so it can analyze / re-emit from the original AST + source.
    if (isFunctionLike(arg)) {
      return makeAstRef(arg, exprSrc)
    }
    throw new Error(
      `Macro arguments cannot be resolved (unsupported expression): ${exprSrc}`,
    )
  }
}

function isFunctionLike(node: EstreeNode): boolean {
  const t = (node as any).type
  return t === 'ArrowFunctionExpression' || t === 'FunctionExpression'
}

function matchLiteral(node: EstreeNode): { ok: true; value: any } | { ok: false } {
  const n = node as any
  if (n.type === 'Literal') {
    if (n.regex) {
      return { ok: true, value: new RegExp(n.regex.pattern, n.regex.flags) }
    }
    return { ok: true, value: n.value }
  }
  if (n.type === 'TemplateLiteral' && n.expressions.length === 0) {
    return { ok: true, value: n.quasis[0]?.value?.cooked ?? '' }
  }
  if (n.type === 'UnaryExpression' && n.operator === 'void') {
    return { ok: true, value: undefined }
  }
  if (
    n.type === 'UnaryExpression' &&
    n.operator === '-' &&
    n.argument?.type === 'Literal' &&
    typeof n.argument.value === 'number'
  ) {
    return { ok: true, value: -n.argument.value }
  }
  if (n.type === 'Identifier' && n.name === 'undefined') {
    return { ok: true, value: undefined }
  }
  if (n.type === 'ArrayExpression') {
    const values: any[] = []
    for (const el of n.elements) {
      if (el == null) {
        values.push(undefined) // hole
        continue
      }
      const inner = matchLiteral(el)
      if (!inner.ok) return { ok: false }
      values.push(inner.value)
    }
    return { ok: true, value: values }
  }
  if (n.type === 'ObjectExpression') {
    const obj: Record<string, any> = {}
    for (const prop of n.properties) {
      if (prop.type !== 'Property' || prop.kind !== 'init' || prop.method)
        return { ok: false }
      let key: string
      if (!prop.computed && prop.key.type === 'Identifier') key = prop.key.name
      else if (prop.key.type === 'Literal') key = String(prop.key.value)
      else return { ok: false }
      const val = matchLiteral(prop.value)
      if (!val.ok) return { ok: false }
      obj[key] = val.value
    }
    return { ok: true, value: obj }
  }
  return { ok: false }
}

/**
 * Evaluate an expression in total isolation (no local scope closure).
 * Uses indirect eval only — never `new Function` constructor with generated
 * bodies from macro authors. The source must already be a complete expression.
 */
function isolatedEval(exprSrc: string): any {
  // Indirect eval: (0, eval)(...) runs in global scope.
  // Wrap as a parenthesized expression statement value.
  const body = `(${exprSrc})`
  // eslint-disable-next-line no-eval
  return (0, eval)(body)
}

async function walkAsyncNested(
  root: EstreeNode,
  onNode: (node: EstreeNode) => Promise<void>,
): Promise<void> {
  const queue: EstreeNode[] = []
  walk(root as any, {
    enter(node) {
      queue.push(node as any)
    },
  })
  // Deepest-first so nested macros expand before parents
  for (let i = queue.length - 1; i >= 0; i--) {
    await onNode(queue[i]!)
  }
}

async function resolveMacroModule(
  source: string,
  runner: ViteNodeRunner,
  id: string,
  deps: Map<string, Set<string>>,
): Promise<Record<string, unknown>> {
  const [, resolved] = await runner.resolveUrl(source, id)
  deps.get(id)!.add(resolved)
  const mod = isBuiltin(resolved)
    ? await import(/* @vite-ignore */ resolved)
    : await runner.executeFile(resolved)
  return mod as Record<string, unknown>
}

/**
 * Convert a macro return value into source text.
 *
 * Priority:
 * 1. `Code` structured value → esrap emission (safe code gen)
 * 2. function → re-parse via code.fn, emit with wrap helper
 * 3. other runtime values → code.value → emit (data, never raw source)
 */
function stringifyResult(result: unknown, onFn: () => void): string {
  if (isCode(result)) {
    return emitExpression(result)
  }

  if (typeof result === 'function') {
    onFn()
    const c = code.fn(result as any)
    return `$kaia$wrap(${code.emit(c)})`
  }

  // Everything else is a *value*, including strings.
  // A returned string "foo.bar()" becomes the string literal "foo.bar()",
  // NOT executable code. This is the key safety fix vs raw-string macros.
  try {
    const c = codeValue(result)
    return emitExpression(c)
  } catch (err) {
    throw new SyntaxError(
      `Cannot stringify macro result: ${(err as Error).message}`,
    )
  }
}

export type { MacroContext, Macro, CallMacro, IdentifierMacro }
