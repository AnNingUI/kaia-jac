/**
 * Minimal ESTree node builders.
 * Nodes are plain objects matching what oxc-parser produces / esrap accepts.
 */
import type { Node } from 'oxc-parser'

export type EstreeNode = Node | Record<string, any>

const SPAN = { start: 0, end: 0 }

export function identifier(name: string): EstreeNode {
  return {
    type: 'Identifier',
    name,
    decorators: [],
    optional: false,
    typeAnnotation: null,
    ...SPAN,
  }
}

export function literal(
  value: string | number | boolean | null | bigint,
): EstreeNode {
  if (typeof value === 'bigint') {
    return {
      type: 'Literal',
      value,
      raw: `${value}n`,
      bigint: value.toString(),
      ...SPAN,
    }
  }
  if (typeof value === 'string') {
    return {
      type: 'Literal',
      value,
      raw: JSON.stringify(value),
      ...SPAN,
    }
  }
  if (typeof value === 'number') {
    return {
      type: 'Literal',
      value,
      raw: Object.is(value, -0) ? '-0' : String(value),
      ...SPAN,
    }
  }
  if (typeof value === 'boolean') {
    return { type: 'Literal', value, raw: value ? 'true' : 'false', ...SPAN }
  }
  return { type: 'Literal', value: null, raw: 'null', ...SPAN }
}

export function regExpLiteral(pattern: string, flags = ''): EstreeNode {
  return {
    type: 'Literal',
    value: null,
    regex: { pattern, flags },
    raw: `/${pattern}/${flags}`,
    ...SPAN,
  }
}

export function arrayExpression(elements: Array<EstreeNode | null>): EstreeNode {
  return { type: 'ArrayExpression', elements, ...SPAN }
}

export function objectExpression(properties: EstreeNode[]): EstreeNode {
  return { type: 'ObjectExpression', properties, ...SPAN }
}

export function property(
  key: EstreeNode,
  value: EstreeNode,
  opts: {
    kind?: 'init' | 'get' | 'set'
    method?: boolean
    shorthand?: boolean
    computed?: boolean
  } = {},
): EstreeNode {
  return {
    type: 'Property',
    key,
    value,
    kind: opts.kind ?? 'init',
    method: opts.method ?? false,
    shorthand: opts.shorthand ?? false,
    computed: opts.computed ?? false,
    optional: false,
    ...SPAN,
  }
}

export function callExpression(
  callee: EstreeNode,
  args: EstreeNode[],
  optional = false,
): EstreeNode {
  return {
    type: 'CallExpression',
    callee,
    arguments: args,
    optional,
    typeArguments: null,
    ...SPAN,
  }
}

export function memberExpression(
  object: EstreeNode,
  property: EstreeNode,
  computed = false,
  optional = false,
): EstreeNode {
  return {
    type: 'MemberExpression',
    object,
    property,
    computed,
    optional,
    ...SPAN,
  }
}

export function arrowFunctionExpression(
  params: EstreeNode[],
  body: EstreeNode,
  async = false,
): EstreeNode {
  const expression = body.type !== 'BlockStatement'
  return {
    type: 'ArrowFunctionExpression',
    params,
    body,
    expression,
    async,
    typeParameters: null,
    returnType: null,
    ...SPAN,
  }
}

export function functionExpression(
  params: EstreeNode[],
  body: EstreeNode,
  opts: { id?: EstreeNode | null; async?: boolean; generator?: boolean } = {},
): EstreeNode {
  return {
    type: 'FunctionExpression',
    id: opts.id ?? null,
    params,
    body: body.type === 'BlockStatement' ? body : blockStatement([returnStatement(body)]),
    generator: opts.generator ?? false,
    async: opts.async ?? false,
    expression: false,
    declare: false,
    typeParameters: null,
    returnType: null,
    ...SPAN,
  }
}

export function blockStatement(body: EstreeNode[]): EstreeNode {
  return { type: 'BlockStatement', body, ...SPAN }
}

export function returnStatement(argument: EstreeNode | null = null): EstreeNode {
  return { type: 'ReturnStatement', argument, ...SPAN }
}

export function expressionStatement(expression: EstreeNode): EstreeNode {
  return { type: 'ExpressionStatement', expression, ...SPAN }
}

export function variableDeclaration(
  kind: 'const' | 'let' | 'var',
  declarations: EstreeNode[],
): EstreeNode {
  return { type: 'VariableDeclaration', kind, declarations, ...SPAN }
}

export function variableDeclarator(
  id: EstreeNode,
  init: EstreeNode | null = null,
): EstreeNode {
  return { type: 'VariableDeclarator', id, init, ...SPAN }
}

export function newExpression(callee: EstreeNode, args: EstreeNode[]): EstreeNode {
  return {
    type: 'NewExpression',
    callee,
    arguments: args,
    typeArguments: null,
    ...SPAN,
  }
}

export function unaryExpression(
  operator: string,
  argument: EstreeNode,
  prefix = true,
): EstreeNode {
  return { type: 'UnaryExpression', operator, argument, prefix, ...SPAN }
}

export function binaryExpression(
  operator: string,
  left: EstreeNode,
  right: EstreeNode,
): EstreeNode {
  return { type: 'BinaryExpression', operator, left, right, ...SPAN }
}

export function logicalExpression(
  operator: string,
  left: EstreeNode,
  right: EstreeNode,
): EstreeNode {
  return { type: 'LogicalExpression', operator, left, right, ...SPAN }
}

export function assignmentExpression(
  operator: string,
  left: EstreeNode,
  right: EstreeNode,
): EstreeNode {
  return { type: 'AssignmentExpression', operator, left, right, ...SPAN }
}

export function awaitExpression(argument: EstreeNode): EstreeNode {
  return { type: 'AwaitExpression', argument, ...SPAN }
}

export function conditionalExpression(
  test: EstreeNode,
  consequent: EstreeNode,
  alternate: EstreeNode,
): EstreeNode {
  return { type: 'ConditionalExpression', test, consequent, alternate, ...SPAN }
}

export function templateLiteral(
  quasis: EstreeNode[],
  expressions: EstreeNode[],
): EstreeNode {
  return { type: 'TemplateLiteral', quasis, expressions, ...SPAN }
}

export function templateElement(
  cooked: string,
  raw: string,
  tail: boolean,
): EstreeNode {
  return {
    type: 'TemplateElement',
    value: { cooked, raw },
    tail,
    ...SPAN,
  }
}

export function parenthesizedExpression(expression: EstreeNode): EstreeNode {
  return { type: 'ParenthesizedExpression', expression, ...SPAN }
}

export function sequenceExpression(expressions: EstreeNode[]): EstreeNode {
  return { type: 'SequenceExpression', expressions, ...SPAN }
}

export function isValidIdentifier(name: string): boolean {
  return /^[A-Za-z_$][\w$]*$/.test(name) && !RESERVED.has(name)
}

const RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally',
  'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'null',
  'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof',
  'var', 'void', 'while', 'with', 'yield', 'let', 'static', 'implements',
  'interface', 'package', 'private', 'protected', 'public', 'await',
])

export function isExpression(node: EstreeNode | null | undefined): boolean {
  if (!node || typeof node.type !== 'string') return false
  // ParenthesizedExpression is an expression wrapper — treat as expression
  // so callers can decide to unwrap; most paths unwrap first.
  return (
    node.type.endsWith('Expression') ||
    node.type === 'Identifier' ||
    node.type === 'Literal' ||
    node.type === 'Super' ||
    node.type === 'MetaProperty' ||
    node.type === 'TemplateLiteral' ||
    node.type === 'TaggedTemplateExpression' ||
    node.type === 'JSXElement' ||
    node.type === 'JSXFragment' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'ClassExpression' ||
    node.type === 'ParenthesizedExpression'
  )
}
