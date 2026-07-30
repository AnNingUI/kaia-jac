/**
 * AST analysis helpers for macros that rewrite callbacks
 * (e.g. auto dependency lists for effects).
 *
 * Walk a single callback node with its own ScopeTracker: bindings declared
 * inside the callback are local; everything else referenced is "free" and a
 * candidate dependency.
 */
import { walk, ScopeTracker } from 'oxc-walker'
import type { EstreeNode } from './estree.ts'

/** Well-known globals that should never become reactive deps. */
export const DEFAULT_GLOBALS: ReadonlySet<string> = new Set([
  'undefined',
  'NaN',
  'Infinity',
  'globalThis',
  'global',
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'console',
  'Math',
  'JSON',
  'Object',
  'Array',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Promise',
  'Symbol',
  'Proxy',
  'Reflect',
  'Date',
  'Error',
  'TypeError',
  'RangeError',
  'RegExp',
  'Number',
  'String',
  'Boolean',
  'BigInt',
  'Intl',
  'parseInt',
  'parseFloat',
  'isNaN',
  'isFinite',
  'encodeURI',
  'decodeURI',
  'encodeURIComponent',
  'decodeURIComponent',
  'fetch',
  'URL',
  'URLSearchParams',
  'TextEncoder',
  'TextDecoder',
  'structuredClone',
  'queueMicrotask',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'atob',
  'btoa',
  'performance',
  'crypto',
  // common React runtime (not reactive inputs)
  'React',
  'jsx',
  'jsxs',
  'Fragment',
])

export interface FreeVarOptions {
  /** Extra names treated as globals (never deps). */
  globals?: Iterable<string>
  /**
   * Prefer full member paths (`user.id`) instead of only the root (`user`).
   * @default true
   */
  memberPaths?: boolean
  /**
   * Include free bare callees (`setData` in `setData(x)`).
   * @default true — matches react-hooks exhaustive-deps spirit
   */
  includeCallees?: boolean
}

export interface FreeVarResult {
  /** Dependency expressions as source text, stable order, de-duplicated. */
  deps: string[]
  /** Root identifier for each dep (user.id → user). */
  roots: string[]
}

function isNode(v: unknown): v is EstreeNode {
  return !!v && typeof v === 'object' && typeof (v as any).type === 'string'
}

function memberRoot(node: EstreeNode): string | null {
  let n: any = node
  while (n && n.type === 'MemberExpression') n = n.object
  return n?.type === 'Identifier' ? n.name : null
}

/**
 * Build source text for a non-computed member chain: `a.b.c`.
 * Returns null if any segment is computed / non-identifier.
 */
function memberPathSource(node: EstreeNode, source: string): string | null {
  const parts: string[] = []
  let n: any = node
  while (n && n.type === 'MemberExpression') {
    if (n.computed) return null
    if (n.property?.type !== 'Identifier') return null
    parts.push(n.property.name)
    n = n.object
  }
  if (n?.type !== 'Identifier') return null
  parts.push(n.name)
  parts.reverse()
  // Prefer reconstructed path (stable) over raw slice (avoids trivia issues)
  void source
  return parts.join('.')
}

function isNonComputedProperty(
  node: EstreeNode,
  parent: EstreeNode | null,
): boolean {
  const p = parent as any
  if (!p) return false
  if (p.type === 'MemberExpression' && p.property === node && !p.computed)
    return true
  if (
    (p.type === 'Property' || p.type === 'ObjectProperty') &&
    p.key === node &&
    !p.computed
  )
    return true
  if (p.type === 'ImportSpecifier' || p.type === 'ExportSpecifier') return true
  return false
}

/**
 * Collect free variables / member paths referenced by `root` (typically a
 * callback AST node: ArrowFunctionExpression | FunctionExpression).
 */
export function collectFreeVars(
  root: EstreeNode,
  source: string,
  options: FreeVarOptions = {},
): FreeVarResult {
  const globals = new Set(DEFAULT_GLOBALS)
  if (options.globals) {
    for (const g of options.globals) globals.add(g)
  }
  const memberPaths = options.memberPaths !== false
  const includeCallees = options.includeCallees !== false

  const scopeTracker = new ScopeTracker()
  const deps = new Set<string>()
  const roots = new Set<string>()

  function isFree(name: string): boolean {
    if (globals.has(name)) return false
    try {
      const decl = (scopeTracker as any).getDeclaration?.(name)
      // No declaration inside the walked subtree → free (outer binding)
      if (!decl) return true
      // Import inside the subtree is still a local binding of this walk —
      // treat as not free (won't happen for a bare callback node).
      return false
    } catch {
      return true
    }
  }

  function addDep(text: string, rootName: string) {
    if (!text || globals.has(rootName)) return
    deps.add(text)
    roots.add(rootName)
  }

  walk(root as any, {
    scopeTracker,
    enter(node, parent) {
      if (!isNode(node)) return

      // Full member chain: user.id / props.user.name
      if ((node as any).type === 'MemberExpression') {
        const p = parent as any
        // Only handle outermost expression of the chain
        if (p?.type === 'MemberExpression' && p.object === node) return

        const rootName = memberRoot(node)
        if (!rootName || !isFree(rootName)) return

        if (memberPaths) {
          const path = memberPathSource(node, source)
          if (path) {
            addDep(path, rootName)
            return
          }
        }
        // computed or optional complex — fall back to root
        addDep(rootName, rootName)
        return
      }

      if ((node as any).type === 'Identifier') {
        const name = (node as any).name as string
        if (isNonComputedProperty(node, parent as any)) return

        // Root of a MemberExpression is handled by the MemberExpression case
        const p = parent as any
        if (p?.type === 'MemberExpression' && p.object === node) return

        // label / break targets etc.
        if (p?.type === 'LabeledStatement' || p?.type === 'BreakStatement')
          return
        if (p?.type === 'ContinueStatement') return
        if (p?.type === 'MetaProperty') return

        // bare callee
        if (p?.type === 'CallExpression' && p.callee === node) {
          if (!includeCallees) return
        }

        // assignment target LHS bare ident still a "use" for reactivity? skip pure LHS
        if (p?.type === 'AssignmentExpression' && p.left === node) return
        if (p?.type === 'UpdateExpression' && p.argument === node) {
          // count++ reads count — include
        }

        if (!isFree(name)) return
        addDep(name, name)
      }
    },
  })

  // Stable order: by source appearance is hard without offsets; sort alpha for determinism
  const depList = [...deps].sort((a, b) => a.localeCompare(b))
  const rootList = [...roots].sort((a, b) => a.localeCompare(b))
  return { deps: depList, roots: rootList }
}

/**
 * Validate a dep path is a safe identifier chain (no code injection when splicing).
 */
export function isSafeDepPath(path: string): boolean {
  return /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(path)
}

/** Brand for arguments that could not be eval'd (e.g. callbacks with free vars). */
export const AST_REF: unique symbol = Symbol.for('kaia-jsc/ast-ref')

export interface AstRef {
  readonly [AST_REF]: true
  /** Original argument AST node. */
  readonly node: EstreeNode
  /** Source text of the argument span (after nested macro expansion). */
  readonly source: string
}

export function isAstRef(value: unknown): value is AstRef {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as AstRef)[AST_REF] === true
  )
}

export function makeAstRef(node: EstreeNode, source: string): AstRef {
  return { [AST_REF]: true, node, source }
}
