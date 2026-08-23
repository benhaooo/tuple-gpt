# tuple-gpt

## 文件命名约定

| 文件类型     | 约定        |
| ------------ | ----------- |
| `.ts` 模块   | kebab-case  |
| `.vue` 组件  | PascalCase  |
| 组合式 `.ts` | `useXxx.ts` |
| 目录         | kebab-case  |

## TypeScript 目录分层

- `types/` 只放类型声明，不放运行时实现
- `types/` 不 import 本包其他目录
- 会被实现或用作类型标注的类型放 `types/`；只描述单个函数实参的类型放该函数旁
- 引用了 class 的类型放该 class 所在文件

## 对外导出

- 对外导出需显式决定，不随重构扩面
- type-only import 显式写 `import type`
