# kaia-jsc

**Kaia JS Compile-time** — 为 JS/TS 打包器提供安全的编译时宏（macro）与 AST 转换能力。

> 像值宏一样易用，像 AST 重写一样通用，像 TokenStream 一样结构化。

`kaia-jsc` 是一个独立项目。其设计灵感来自社区中的值宏插件和 AST 转换插件等工具

## 为什么需要 kaia-jsc？

| 方案                   | 简单值 | 任意代码（getter、IIFE） | 安全输出                        |
| ---------------------- | ------ | ------------------------ | ------------------------------- |
| 纯值宏（序列化返回值） | ✅      | ❌ getter 变成 `{}`       | ⚠️ 若启用 raw 则有字符串注入风险 |
| 纯 AST 转换            | ❌ 繁琐 | ✅                        | ✅                               |
| **kaia-jsc**           | ✅      | ✅ 通过 `code.*`          | ✅ 仅 ESTree 输出                |

### 设计原则

1. **宏返回值或结构化 `Code`** — 默认路径绝不执行自由形式的源码注入。
2. **`code.quote` / `code.object` / …** — TokenStream 风格构建器。
3. **OXC 技术栈** — `oxc-parser` · `oxc-walker` · `esrap`。
4. **宏输出不使用 `new Function`** — 函数会被重新解析为 ESTree，再打印输出。
5. **返回的字符串就是字符串字面量** — `"foo()"` 永远是字符串，不是可执行代码。
6. **可选的 AST 转换器** — 同一插件体系，宏展开后执行通用重写。

## 安装

```bash
pnpm add -D kaia-jsc
```

## 配置

```ts
// tsdown.config.ts / rolldown.config.ts
import { defineConfig } from 'tsdown'
import Jsc from 'kaia-jsc/rolldown'

export default defineConfig({
  plugins: [Jsc()],
})
```

其他打包器入口：`kaia-jsc/vite`（Vite）、`kaia-jsc/rollup`（Rollup）、`kaia-jsc/webpack`（Webpack）、`kaia-jsc/rspack`（Rspack）、`kaia-jsc/esbuild`（esbuild）。

## 宏（简易路径）

```ts
// macros.ts
export function getRandom() {
  return Math.random()
}
export const buildTime = Date.now()
```

```ts
// main.ts
import { getRandom, buildTime } from './macros.ts' with { type: 'macro' }

getRandom() // → 0.42（编译时内联）
buildTime   // → 1710000000000
```

## 结构化 `Code`（安全代码生成）

当需要生成 **语法结构**（getter、类、语句）时，返回 `code.*`，而非手写对象。

```ts
import { code, type MacroContext } from 'kaia-jsc/api'

// $once 是 *用户* 宏 — 核心层没有对 once() 做特殊处理
export function $once<T>(this: MacroContext, create: () => T) {
  const factory = code.fn(create)
  return code.quote`(() => {
    let _v;
    return {
      get value() { return _v ??= ${factory}(); }
    };
  })()`
}

export function $double(this: MacroContext, n: number) {
  return code.quote`(${code.lit(n)} * 2)`
}
```

```ts
import { $once } from './macros.ts' with { type: 'macro' }

const te = $once(() => new TextEncoder())
te.value.encode('Hello')
```

### `code` API（TokenStream 风格）

| 辅助方法                    | 用途                                |
| --------------------------- | ----------------------------------- |
| `code.lit(x)`               | 基本类型字面量                      |
| `code.ident(name)`          | 标识符（经过校验）                  |
| `code.value(x)`             | JSON 兼容数据 → 表达式              |
| `code.fn(fn)`               | 将真实函数重新解析为 AST            |
| `code.quote\`…\${hole}\``   | 卫生模板；插槽以 AST 方式拼接       |
| `code.object([...])`        | 对象字面量，支持 **get/set/method** |
| `code.call` / `code.member` | 调用 / 成员表达式                   |
| `code.iife(body)`           | IIFE 包装器                         |
| `code.fromNode(node)`       | 包装 ESTree 节点                    |

## AST 转换器（通用路径）

```ts
import Jsc from 'kaia-jsc/rolldown'
import { RemoveWrapperFunction } from 'kaia-jsc/transformers'

export default {
  plugins: [
    Jsc({
      transformer: [RemoveWrapperFunction(['defineConfig'])],
    }),
  ],
}
```

自定义转换器：

```ts
import type { Transformer } from 'kaia-jsc/api'

const StripDebug: Transformer = {
  onNode: (node) =>
    node.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    node.callee.name === 'debug',
  transform: () => false, // 移除该节点
}
```

## MacroContext

```ts
import type { MacroContext } from 'kaia-jsc/api'
import path from 'node:path'

export function $callsite(this: MacroContext) {
  // oxc 只提供 start/end；kaia-jsc 在调用宏之前会附加 loc 信息
  const { line, column } = this.ast.call.loc!.start
  return `${path.basename(this.id)}:${line}:${column}`
}
```

| 字段                        | 含义                                                            |
| --------------------------- | --------------------------------------------------------------- |
| `id`                        | 文件路径                                                        |
| `source`                    | 完整源码                                                        |
| `ast.call`                  | 调用表达式节点                                                  |
| `ast.parent`                | 父 AST 节点（例如 `const x = macro()` 时是 VariableDeclarator） |
| `ast.program`               | 程序节点                                                        |
| `replaceWith(code\|string)` | 显式输出的逃逸口                                                |
| `emitFile`                  | 输出静态资源                                                    |

## 安全模型

```
宏执行 ──► 返回值 | Code
                │
                ▼
     Code  →  ESTree  →  esrap  →  源码文本
     值    →  code.value/fn  →  同一管道

❌ 默认路径永不将返回的字符串视为源码
❌ 正常路径不提供原始字符串注入 API
✅ quote 插槽是占位标识符，在 AST 中替换
```

对于非字面量参数，参数求值仍需要隔离表达式求值（与其他编译时宏系统的实际限制相同：无法访问外层自由变量）。输出发射 **不** 使用该求值路径。

## 许可

MIT
