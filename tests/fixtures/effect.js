import { $useEffect } from './macros/effect.ts' with { type: 'macro' }

const count = 1
const user = { id: 2 }
const url = '/api'
const setData = (x) => x

export function demo() {
  $useEffect(() => {
    const local = count + 1
    console.log(user.id, local)
    setData(url)
  })
}
