import type { EstreeNode } from './estree.ts'
import type { UnpluginBuildContext, UnpluginContext } from 'unplugin'
import type { MagicStringAST } from 'magic-string-ast'
import type { CodeValue } from './code.ts'

/**
 * AST handles for a macro invocation.
 */
export interface MacroAst {
  /**
   * The call expression AST node.
   * For `await fn()` this is the inner CallExpression.
   * For tagged templates this is a synthetic CallExpression-like view.
   *
   * Always has `start` / `end` (oxc). kaia-jsc also attaches a Babel-compatible
   * `loc: { start: { line, column }, end: { line, column } }` before invoking
   * the macro, so `$callsite`-style macros work without manual offset math.
   */
  call: EstreeNode
  /**
   * Parent AST node of the call expression.
   *
   * Useful for inspecting the left-hand side of an assignment:
   * ```ts
   * const foo = $macro()   // parent = VariableDeclarator, parent.id.name === "foo"
   * bar = $macro()         // parent = AssignmentExpression, parent.left.name === "bar"
   * $macro()               // parent = ExpressionStatement
   * ```
   *
   * `null` when the macro is used as an identifier reference (non-call).
   */
  parent: EstreeNode | null
  /** Program AST of the file being transformed. */
  program: EstreeNode
}

/**
 * Context passed as `this` to every macro.
 *
 * Read AST freely. Prefer returning `code.*` values over mutating source.
 * `replaceWith` is available when you must emit directly — it still goes
 * through the same Code pipeline if you pass a CodeValue.
 */
export interface MacroContext {
  /** Absolute path of the file being transformed. */
  id: string
  /** Full source text of the file. */
  source: string
  /** AST handles for this invocation. */
  ast: MacroAst
  /** Emit additional bundle assets. */
  emitFile: UnpluginBuildContext['emitFile']
  /**
   * Replace this macro call with structured code or a pre-validated source
   * fragment produced by `code.emit`. Prefer returning values normally.
   */
  replaceWith: (replacement: CodeValue | string) => void
  /**
   * Experimental host plugin context.
   */
  unpluginContext: UnpluginBuildContext & UnpluginContext
  /**
   * MagicString buffer — advanced. Prefer `replaceWith` / return values.
   * @internal
   */
  s?: MagicStringAST
}

export interface MacroBase {
  node: EstreeNode
  id: string[]
  isAwait: boolean
  parent?: EstreeNode | null
}

export interface CallMacro extends MacroBase {
  type: 'call'
  args: EstreeNode[]
  /** True when the original node was a TaggedTemplateExpression. */
  isTaggedTemplate?: boolean
  /** Original tagged template node when applicable. */
  taggedTemplate?: EstreeNode
}

export interface IdentifierMacro extends MacroBase {
  type: 'identifier'
}

export type Macro = CallMacro | IdentifierMacro

export interface ImportBinding {
  local: string
  imported: string
  source: string
}
