import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/api.ts',
    'src/esbuild.ts',
    'src/rolldown.ts',
    'src/rollup.ts',
    'src/rspack.ts',
    'src/vite.ts',
    'src/webpack.ts',
    'src/transformers.ts',
  ],
  dts: true,
  fixedExtension: true,
  clean: true,
})
