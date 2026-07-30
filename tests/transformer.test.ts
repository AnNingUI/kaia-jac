import { rollup } from 'rollup'
import { describe, expect, test } from 'vitest'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFileSync, mkdirSync } from 'node:fs'
import Jsc from '../src/rollup.ts'
import { RemoveWrapperFunction } from '../src/transformers.ts'

const dir = path.dirname(fileURLToPath(import.meta.url))
const tmp = path.join(dir, 'fixtures', '_tmp_wrap.js')

describe('AST transformers', () => {
  test('RemoveWrapperFunction strips defineConfig', async () => {
    mkdirSync(path.dirname(tmp), { recursive: true })
    writeFileSync(
      tmp,
      `const defineConfig = (x) => x\nexport default defineConfig({ a: 1 })\n`,
    )

    const bundle = await rollup({
      input: tmp,
      plugins: [
        Jsc({
          // no macros in this file; transformers still run
          transformer: [RemoveWrapperFunction('defineConfig')],
        }),
      ],
      onwarn() {},
    })
    const result = await bundle.generate({ format: 'es' })
    const code = result.output.map((o) => ('code' in o ? o.code : '')).join('\n')
    expect(code).not.toContain('defineConfig({')
    expect(code).toContain('a')
    expect(code).toContain('1')
  })
})
