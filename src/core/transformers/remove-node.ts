import type { Transformer } from '../types.ts'
import type { Awaitable } from '../types.ts'
import type { EstreeNode } from '../estree.ts'

/**
 * Removes arbitrary nodes matched by `onNode`.
 */
export function RemoveNode(
  onNode: (
    node: EstreeNode,
    parent: EstreeNode | null | undefined,
    index: number | null | undefined,
  ) => Awaitable<boolean>,
): Transformer {
  return {
    onNode,
    transform: () => false,
  }
}
