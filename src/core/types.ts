import type { EstreeNode } from './estree.ts'
import type { MagicStringAST } from 'magic-string-ast'

export type Awaitable<T> = T | Promise<T>

export interface TransformerParsed {
  transformer: Transformer
  nodes: NodeRef<EstreeNode | undefined>[]
}

export interface NodeRef<T = EstreeNode> {
  value: T
  set: (node: T) => void
}

/**
 * AST transformer (general-purpose rewrite, like unplugin-ast).
 *
 * - return a string → overwrite node source
 * - return an ESTree node → print + overwrite
 * - return `false` → remove node
 * - return null/undefined → no change
 */
export interface Transformer<T extends EstreeNode = EstreeNode> {
  transformInclude?: (id: string) => Awaitable<boolean>
  onNode?:
    | ((
        node: EstreeNode,
        parent: EstreeNode | null | undefined,
        index: number | null | undefined,
      ) => Awaitable<boolean>)
    | ((
        node: EstreeNode,
        parent: EstreeNode | null | undefined,
        index: number | null | undefined,
      ) => node is T)
  transform: (
    node: T,
    code: string,
    context: { id: string },
  ) => Awaitable<string | EstreeNode | false | undefined | null>
  finalize?: (s: MagicStringAST) => Awaitable<void>
}
