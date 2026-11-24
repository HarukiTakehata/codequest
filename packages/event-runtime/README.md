# @codequest/event-runtime

`main` 发布线只保留**纯类型契约**：教师事件块（`EventJson` / `EventBlock` /
`Condition` / `Trigger` 等）的数据形状，供学习端 `apps/web/src/contracts/rpgjs-player.ts`
等纯契约文件复用。

## 边界

- 本包不含解释器、校验器、时钟或宿主适配实现，不依赖 RPGJS、DOM 或 Node 专属 API。
- 事件解释器（`runEvent`、`EventHost`、块校验等）随 RPGJS 课程线保留在 `dev` 分支，
  不在 `main` 发布。
- 类型入口是 `src/index.ts`，只做 `export type * from "./types.js"`。

## 使用

```ts
import type { EventJson, EventBlock } from "@codequest/event-runtime";
```

仅限类型导入；运行时不应依赖本包。
