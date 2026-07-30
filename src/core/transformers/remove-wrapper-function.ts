import type { Transformer } from '../types.ts'
import type { EstreeNode } from '../estree.ts'

function toArray<T>(v: T | T[]): T[] {
  return Array.isArray(v) ? v : [v]
}

function calleeName(node: EstreeNode): string | null {
  const n = node as any
  if (n.type === 'CallExpression') {
    if (n.callee?.type === 'Identifier') return n.callee.name
    return null
  }
  if (n.type === 'TaggedTemplateExpression') {
    if (n.tag?.type === 'Identifier') return n.tag.name
    return null
  }
  return null
}

/**
 * Removes wrapper calls / tagged templates, keeping the inner argument / quasi.
 * e.g. `defineConfig(config)` → `config`
 */
export function RemoveWrapperFunction(
  functionNames: string | string[],
): Transformer {
  const names = new Set(toArray(functionNames))
  return {
    onNode: (node) => {
      const name = calleeName(node)
      return !!name && names.has(name)
    },
    transform(node) {
      const n = node as any
      if (n.type === 'TaggedTemplateExpression') return n.quasi
      if (n.type === 'CallExpression') {
        if (n.arguments?.length === 1) return n.arguments[0]
        // multi-arg: keep as sequence? safer to keep first only when single.
        return n.arguments?.[0] ?? false
      }
      return false
    },
  }
}
