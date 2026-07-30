/**
 * Structured compile-time code values (TokenStream-style).
 *
 * Macros never return free-form injectable strings or use `new Function`.
 * They return branded `Code` objects built from ESTree nodes.
 * Only the transformer emits source text (via esrap).
 *
 * Stack: oxc-parser (parse) · oxc-walker (traverse) · esrap (print)
 */
import { parseSync } from 'oxc-parser'
import { walk } from 'oxc-walker'
import { print } from 'esrap'
import ts from 'esrap/languages/ts'
import * as e from './estree.ts'
import type { EstreeNode } from './estree.ts'

/** Brand for structured code values produced by kaia-jsc. */
export const CODE_BRAND: unique symbol = Symbol.for('kaia-jsc/code')

export type CodeKind =
  | 'literal'
  | 'ident'
  | 'expr'
  | 'stmt'
  | 'node'
  | 'quote'
  | 'list'

export interface CodeValue {
  readonly [CODE_BRAND]: true
  readonly kind: CodeKind
  /** ESTree node(s) used for emission. */
  readonly nodes: EstreeNode[]
}

export type CodeInput =
  | CodeValue
  | string
  | number
  | boolean
  | null
  | undefined
  | bigint
  | EstreeNode
  | CodeInput[]
  | { readonly [key: string]: CodeInput }

const HOLE_RE = /^__kaia_jsc_hole_(\d+)__$/

function isEstreeNode(value: unknown): value is EstreeNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as any).type === 'string' &&
    !(CODE_BRAND in (value as object))
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === '[object Object]' &&
    !(CODE_BRAND in value) &&
    !isEstreeNode(value)
  )
}

/** Type guard for structured code values. */
export function isCode(value: unknown): value is CodeValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as CodeValue)[CODE_BRAND] === true
  )
}

function brand(kind: CodeKind, nodes: EstreeNode[]): CodeValue {
  return { [CODE_BRAND]: true, kind, nodes }
}

/** Build a code value from an ESTree node. */
export function fromNode(node: EstreeNode): CodeValue {
  return brand('node', [node])
}

/** Identifier reference. Rejects invalid identifier names. */
export function ident(name: string): CodeValue {
  if (!e.isValidIdentifier(name)) {
    throw new SyntaxError(
      `Invalid identifier for code.ident(): ${JSON.stringify(name)}`,
    )
  }
  return brand('ident', [e.identifier(name)])
}

/** Primitive literal expression. */
export function lit(
  value: string | number | boolean | null | undefined | bigint,
): CodeValue {
  if (value === undefined) {
    return brand('literal', [e.identifier('undefined')])
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return brand('literal', [e.identifier('NaN')])
    if (!Number.isFinite(value)) {
      const inf = e.identifier('Infinity')
      return brand(
        'literal',
        [value > 0 ? inf : e.unaryExpression('-', inf)],
      )
    }
    if (Object.is(value, -0)) {
      return brand('literal', [e.unaryExpression('-', e.literal(0))])
    }
  }
  return brand('literal', [e.literal(value as any)])
}

/**
 * Escape a runtime JS value into a structured expression.
 * Functions are re-parsed via oxc (never eval'd).
 * Accessors on plain objects are NOT preserved — use `code.object` / `code.quote`.
 */
export function value(input: unknown): CodeValue {
  if (isCode(input)) return input
  if (isEstreeNode(input)) return fromNode(input)

  const ty = typeof input
  if (
    input === null ||
    input === undefined ||
    ty === 'string' ||
    ty === 'number' ||
    ty === 'boolean' ||
    ty === 'bigint'
  ) {
    return lit(input as any)
  }

  if (ty === 'symbol') {
    throw new SyntaxError('Cannot encode Symbol as compile-time code')
  }

  if (ty === 'function') {
    return fn(input as (...args: any[]) => any)
  }

  if (Array.isArray(input)) {
    return brand('expr', [
      e.arrayExpression(input.map((item) => toExpression(value(item)))),
    ])
  }

  const tag = Object.prototype.toString.call(input)
  if (tag === '[object Date]') {
    return brand('expr', [
      e.newExpression(e.identifier('Date'), [
        e.literal((input as Date).getTime()),
      ]),
    ])
  }
  if (tag === '[object RegExp]') {
    const re = input as RegExp
    return brand('expr', [e.regExpLiteral(re.source, re.flags)])
  }
  if (tag === '[object Promise]') {
    throw new SyntaxError('Cannot encode a Promise as compile-time code')
  }

  if (isPlainObject(input)) {
    const props = Object.entries(input).map(([k, v]) => {
      const computed = !e.isValidIdentifier(k)
      const key = computed ? e.literal(k) : e.identifier(k)
      return e.property(key, toExpression(value(v)), { computed })
    })
    return brand('expr', [e.objectExpression(props)])
  }

  throw new SyntaxError(
    `Cannot encode value of type ${tag} as compile-time code`,
  )
}

/**
 * Capture a real function as code by re-parsing its source with oxc.
 * Never uses `new Function` / eval — source is parsed into an AST expression.
 */
export function fn(fnValue: (...args: any[]) => any): CodeValue {
  const src = Function.prototype.toString.call(fnValue)
  // Strip TS-only / native / bound forms early.
  if (src.includes('[native code]')) {
    throw new SyntaxError('Cannot encode native function as code')
  }
  const expr = parseExpression(src)
  return brand('expr', [expr])
}

function parseFile(source: string, filename = 'kaia-jsc.virtual.ts') {
  const result = parseSync(filename, source, {
    lang: 'ts',
    sourceType: 'module',
  })
  if (result.errors?.length) {
    const msg = result.errors.map((err: any) => err.message).join('; ')
    throw new SyntaxError(`oxc parse error: ${msg}`)
  }
  return result.program
}

function parseExpression(source: string): EstreeNode {
  const unwrap = (node: EstreeNode): EstreeNode => {
    let n = node
    while (n && (n as any).type === 'ParenthesizedExpression') n = (n as any).expression
    return n
  }
  // Wrap in parens so object literals / function keywords parse as expressions.
  try {
    const program = parseFile(`(${source})`)
    const first = program.body[0] as any
    if (first?.type === 'ExpressionStatement') return unwrap(first.expression)
  } catch {
    // fall through
  }
  const program = parseFile(source)
  const first = program.body[0] as any
  if (first?.type === 'ExpressionStatement') return unwrap(first.expression)
  if (first?.type === 'FunctionDeclaration') {
    return e.functionExpression(first.params, first.body, {
      id: first.id,
      async: first.async,
      generator: first.generator,
    })
  }
  if (first?.type === 'ClassDeclaration') {
    return { ...first, type: 'ClassExpression' }
  }
  throw new SyntaxError(`Expected expression, got ${first?.type ?? 'empty'}`)
}

/** Unwrap ParenthesizedExpression layers produced by `(source)` parse trick. */
function unwrapParens(node: EstreeNode): EstreeNode {
  let n = node
  while (n && (n as any).type === 'ParenthesizedExpression') {
    n = (n as any).expression
  }
  return n
}

/** Convert a CodeValue into a single Expression node. */
export function toExpression(code: CodeValue): EstreeNode {
  if (code.nodes.length === 0) return e.identifier('undefined')
  if (code.nodes.length === 1) {
    let n = unwrapParens(code.nodes[0]!)
    if (n.type === 'ExpressionStatement') n = unwrapParens((n as any).expression)
    if (e.isExpression(n)) return n
    if (n.type === 'FunctionDeclaration') {
      return e.functionExpression((n as any).params, (n as any).body, {
        id: (n as any).id,
        async: (n as any).async,
        generator: (n as any).generator,
      })
    }
    throw new SyntaxError(
      `Code value of kind "${code.kind}" (${n.type}) is not an expression; use code.quote`,
    )
  }
  throw new SyntaxError('Multi-node code value is not a single expression')
}

/**
 * Hygienic quote — primary way to build arbitrary code safely.
 *
 * Static text is parsed by oxc into AST. Interpolations are spliced as
 * already-built AST nodes (never string-concatenated into source before parse
 * of user-controlled content — holes are placeholder identifiers).
 *
 * @example
 * ```ts
 * code.quote`(() => {
 *   let _v;
 *   return {
 *     get value() { return _v ??= ${factory}(); }
 *   };
 * })()`
 * ```
 */
export function quote(
  strings: TemplateStringsArray,
  ...holes: CodeInput[]
): CodeValue {
  const placeholder = (i: number) => `__kaia_jsc_hole_${i}__`
  let source = ''
  strings.forEach((part, i) => {
    source += part
    if (i < holes.length) source += placeholder(i)
  })

  const holeCodes = holes.map((h) => coerce(h))
  let program: EstreeNode
  try {
    program = parseFile(`(${source})`)
  } catch {
    program = parseFile(source)
  }

  spliceHoles(program, holeCodes)

  const body = (program as any).body as EstreeNode[]
  if (body.length === 1 && body[0]!.type === 'ExpressionStatement') {
    return brand('quote', [(body[0] as any).expression])
  }
  if (body.length === 1) return brand('quote', [body[0]!])
  return brand('quote', [...body])
}

function spliceHoles(root: EstreeNode, holes: CodeValue[]): void {
  walk(root as any, {
    enter(node) {
      if (node.type === 'Identifier' && HOLE_RE.test((node as any).name)) {
        const idx = Number((node as any).name.match(HOLE_RE)[1])
        const hole = holes[idx]
        if (!hole) throw new SyntaxError(`Missing quote hole #${idx}`)
        this.replace(toExpression(hole) as any)
        this.skip()
      } else if (
        node.type === 'Literal' &&
        typeof (node as any).value === 'string' &&
        HOLE_RE.test((node as any).value)
      ) {
        const idx = Number((node as any).value.match(HOLE_RE)[1])
        const hole = holes[idx]
        if (!hole) throw new SyntaxError(`Missing quote hole #${idx}`)
        this.replace(toExpression(hole) as any)
        this.skip()
      }
    },
  })
}

/** Coerce a CodeInput into a CodeValue. */
export function coerce(input: CodeInput): CodeValue {
  if (isCode(input)) return input
  if (isEstreeNode(input)) return fromNode(input)
  if (Array.isArray(input)) {
    return brand(
      'list',
      input.map((item) => toExpression(coerce(item as CodeInput))),
    )
  }
  return value(input)
}

/** Object expression builder — supports getters/setters/methods. */
export interface ObjectProp {
  key: string | CodeValue
  value?: CodeInput
  kind?: 'init' | 'get' | 'set' | 'method'
  computed?: boolean
  /** Function body for get/set/method. */
  method?: CodeInput
}

export function object(props: ObjectProp[]): CodeValue {
  const properties: EstreeNode[] = []
  for (const p of props) {
    let keyNode: EstreeNode
    let computed = p.computed ?? false
    if (typeof p.key === 'string') {
      if (e.isValidIdentifier(p.key) && !computed) {
        keyNode = e.identifier(p.key)
      } else {
        keyNode = e.literal(p.key)
        computed = true
      }
    } else {
      keyNode = toExpression(coerce(p.key))
      computed = true
    }

    const kind = p.kind ?? 'init'
    if (kind === 'get' || kind === 'set' || kind === 'method') {
      const fnCode = coerce(p.method ?? p.value ?? lit(undefined))
      const fnNode = unwrapParens(toExpression(fnCode))
      let params: EstreeNode[] = []
      let body: EstreeNode
      let async = false
      let generator = false
      if (
        fnNode.type === 'FunctionExpression' ||
        fnNode.type === 'ArrowFunctionExpression'
      ) {
        params = (fnNode as any).params
        async = !!(fnNode as any).async
        generator = !!(fnNode as any).generator
        if ((fnNode as any).body?.type === 'BlockStatement') {
          body = (fnNode as any).body
        } else {
          body = e.blockStatement([e.returnStatement((fnNode as any).body)])
        }
      } else {
        throw new SyntaxError(
          `object ${kind} expects a function expression, got ${fnNode.type}`,
        )
      }
      const fnExpr = e.functionExpression(params, body, { async, generator })
      properties.push(
        e.property(keyNode, fnExpr, {
          kind: kind === 'method' ? 'init' : kind,
          method: kind === 'method',
          computed,
        }),
      )
    } else {
      properties.push(
        e.property(keyNode, toExpression(coerce(p.value ?? lit(undefined))), {
          computed,
        }),
      )
    }
  }
  return brand('expr', [e.objectExpression(properties)])
}

/** Call expression. */
export function call(callee: CodeInput, args: CodeInput[] = []): CodeValue {
  return brand('expr', [
    e.callExpression(
      toExpression(coerce(callee)),
      args.map((a) => toExpression(coerce(a))),
    ),
  ])
}

/** Member expression: obj.prop or obj[prop]. */
export function member(
  obj: CodeInput,
  prop: CodeInput | string,
  computed = false,
): CodeValue {
  let propNode: EstreeNode
  let isComputed = computed
  if (typeof prop === 'string') {
    if (computed || !e.isValidIdentifier(prop)) {
      propNode = e.literal(prop)
      isComputed = true
    } else {
      propNode = e.identifier(prop)
    }
  } else {
    propNode = toExpression(coerce(prop))
    isComputed = true
  }
  return brand('expr', [
    e.memberExpression(toExpression(coerce(obj)), propNode, isComputed),
  ])
}

/**
 * Parse a source fragment into Code via oxc (validated AST).
 * Prefer `quote` / builders. Use only when binding names are dynamic
 * but already validated (e.g. TS property keys from the type AST).
 */
export function trusted(source: string): CodeValue {
  if (typeof source !== 'string') {
    throw new TypeError('code.trusted() expects a string')
  }
  try {
    const expr = parseExpression(source)
    return brand('expr', [expr])
  } catch {
    const program = parseFile(source)
    const body = (program as any).body as EstreeNode[]
    if (body.length === 1) return brand('node', [body[0]!])
    return brand('quote', [...body])
  }
}

/** IIFE wrapping an expression or block. */
export function iife(body: CodeInput, async = false): CodeValue {
  const inner = coerce(body)
  let fnBody: EstreeNode
  if (inner.nodes.length === 1 && e.isExpression(inner.nodes[0]!)) {
    fnBody = e.blockStatement([e.returnStatement(inner.nodes[0]!)])
  } else if (inner.nodes.length === 1 && inner.nodes[0]!.type === 'BlockStatement') {
    fnBody = inner.nodes[0]!
  } else {
    fnBody = e.blockStatement(inner.nodes as any)
  }
  const arrow = e.arrowFunctionExpression([], fnBody, async)
  return brand('expr', [e.callExpression(arrow, [])])
}

/** Emit CodeValue as source text (transformer-only concern). */
export function emit(code: CodeValue): string {
  if (code.nodes.length === 0) return 'undefined'
  if (code.nodes.length === 1) {
    return printNode(code.nodes[0]!)
  }
  return code.nodes.map((n) => printNode(n)).join('\n')
}

/** Emit for expression position (parens around object/function/class). */
export function emitExpression(code: CodeValue): string {
  const expr = toExpression(code)
  let out = printNode(expr)
  if (
    expr.type === 'ObjectExpression' ||
    expr.type === 'FunctionExpression' ||
    expr.type === 'ClassExpression' ||
    expr.type === 'AssignmentExpression' ||
    expr.type === 'SequenceExpression' ||
    expr.type === 'ArrowFunctionExpression'
  ) {
    out = `(${out})`
  }
  return out
}

function printNode(node: EstreeNode): string {
  const { code: out } = print(node as any, ts())
  return out
}

/** Public namespace. */
export const code = {
  lit,
  ident,
  value,
  quote,
  object,
  call,
  member,
  fn,
  trusted,
  iife,
  fromNode,
  isCode,
  coerce,
  emit,
  emitExpression,
  toExpression,
} as const

export type CodeApi = typeof code
