import {
  code,
  collectFreeVars,
  isSafeDepPath,
  type MacroContext,
} from '../../../src/api.ts'

export function $useEffect(this: MacroContext, _fn: () => void) {
  const call = this.ast.call as any
  const callbackNode = call.arguments?.[0]
  if (!callbackNode) throw new Error('missing callback')
  const cbSrc = this.source.slice(callbackNode.start, callbackNode.end)
  const { deps } = collectFreeVars(callbackNode, this.source, {
    globals: ['useEffect'],
  })
  const list = deps.filter(isSafeDepPath)
  return code.trusted(`useEffect(${cbSrc}, [${list.join(', ')}])`)
}
