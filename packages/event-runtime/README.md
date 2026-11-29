# @codequest/event-runtime

教师事件块（可信内容）的**纯 TypeScript 解释器**。输入是编辑器导出的 `events/*.json` 块树，
输出是有序、可断言的 effect 记录；所有副作用通过注入的 `EventHost` 完成，本包不 import RPGJS、
不访问 DOM、不使用 Node 专属 API，可在 Cloudflare Worker / Durable Object 与 Vitest 中运行。

> 学生源码**不在此执行**。学生场景脚本只走 `@rpgjs/script` 浏览器 Worker；判题通过后的 effect
> 才由适配层提交给权威房间（设计书 §4.2.2）。

## 用法

```ts
import { runEvent, immediateClock, type EventJson, type EventHost } from "@codequest/event-runtime";

const result = await runEvent(event as EventJson, host, {
  signal: abortController.signal,
  clock: immediateClock,          // 测试可注入 { sleep: async () => {} }
  limits: { maxSteps: 200 },      // 可选，未给出的字段用默认值
});
// result: { status, executed, effects, error?, blockedBy?, skipped?, waitedMs? }
```

`runEvent` 永不抛出裸异常：校验失败、宿主拒绝、超出预算都返回 `status: "failed"` 与结构化
`error: { code, message, blockId?, path? }`。AbortSignal 触发后不再调用 host，也不再记 effect。

## 20 类块 → host 方法

| 块 | 字段要点 | host 调用 | 嵌套执行 |
|---|---|---|---|
| `dialog` | `text/speaker/position/typewriter` | `showText(text, {...})` | — |
| `choice` | `prompt/options[].then/cancel` | `showChoices(prompt, [{id,text}], {cancellable})` | `then` 或 `cancel` |
| `branch` | `cond/then/else` | `getVariable`（求值，不记 effect） | 只走命中支 |
| `gate` | `cond/denyDialog` | `getVariable`；不满足时 `showText(denyDialog)` | 不满足则中止后续，`result.blockedBy` |
| `wait` | `ms` | `clock.sleep(ms)` | — |
| `variable` | `key/op:value` | `getVariable`（add/sub）+ `setVariable` | — |
| `quest` | `questId/op/step?` | `setVariable("quest:<id>", step)`、`…:completed` | — |
| `move` | `target/route/speed?` | `movePlayer` 或 `moveEvent` | — |
| `teleport` | `x/y/direction?` | `teleport({x,y,direction})` | — |
| `changeMap` | `mapId/spawn` | `changeMap(mapId, spawn)` | — |
| `battle` | `enemyId/onWin/onLose` | `startBattle(enemyId)` | `onWin` 或 `onLose` |
| `item` | `op/itemId/quantity?` | `giveItem`/`takeItem`/`equipItem?` | — |
| `skill` | `op/skillId` | `learnSkill`/`forgetSkill?` | — |
| `bgm` | `mediaId?/volume?/loop?` | 有 id `playBgm`，无 id `stopBgm` | — |
| `sfx` | `mediaId/volume?` | `playSfx` | — |
| `weather` | `effect/durationMs?/transitionMs?` | `setWeather({effect,…})`；`clear` 由适配器转 `clearWeather()` | — |
| `cinematic` | `mode/to?/ms?` | `lockInput`/`unlockInput`/`panCamera` | — |
| `challenge` | `challengeId` | `openChallenge(challengeId)` | — |
| `token` | `challengeId/onSuccess/onFail` | `showInput` + `verifyToken(challengeId, input)` | 成功/失败支 |
| `complete` | `goal?/message?` | `complete({goal,message})` | — |

选项的规范字段是 `options[].then`（与 `src/lib/course-format.ts` 一致）；为兼容早期草稿，
`options[].blocks` 会被规范化为 `then`，其余未知字段一律 `INVALID_FIELD`。

`effects` 每项形如 `{ blockId, type, op, path, args, result? }`，按发生顺序排列；`branch`、
`gate`、`quest`、`battle-outcome`、`token-outcome` 会额外记录决策结果，便于回放断言。

## 触发与条件约定

- `trigger.on`: `action` → RPGJS `onAction`；`touch` → `onPlayerTouch`；`enterZone` → 区域 hitbox +
  `onPlayerTouch`；`autorun` → `onInit`。可用 `triggerHookName(trigger)` 取得 hook 名。
- `once` 去重按 `RunContext` 对象隔离，键为 `<trigger>:<eventId>`；复用同一 ctx 才会命中，
  `clearRunOnceState(ctx)` 可重置。
- 条件 `var` 用 `getVariable(key)`；`hasItem` 优先 `getItemQuantity?(itemId)`，否则读
  `item:<itemId>`；`questIs` 优先 `getQuestStep?(questId)`，否则读 `quest:<questId>`。
- 数字比较允许有限数字字符串；`eq/ne` 是严格相等。复合条件 `all/any/not` 深度上限 8。
- `item.equip` / `skill.forget` 需要可选的 `equipItem` / `forgetSkill`；缺失时返回
  `HOST_CAPABILITY_MISSING`，绝不静默丢弃教师内容。

## 接 RPGJS server 适配器（公开 API，不 fork）

适配器只实现 `EventHost`，把每个方法转成现有公开调用；解释器本身不依赖 `@rpgjs/server`。
已核对当前依赖版本的真实名称（`node_modules/@rpgjs/server`、`@rpgjs/common` 的 `.d.ts`）：

| host 方法 | RPGJS server 公开 API | 备注 |
|---|---|---|
| `showText` | `player.showText(text, { position, typewriterEffect, speaker })` | `typewriter` → `typewriterEffect` |
| `showChoices` | `player.showChoices(text, options.map(o => ({ text: o.text, value: o.id })))` | 返回 `{value}` 映射回 `{id}`；`null` 走 cancel |
| `showInput` | `player.showInput(prompt, options)` | 取消返回 `null` |
| `getVariable` / `setVariable` | `player.getVariable(key)` / `player.setVariable(key, value)` | 房间状态由 Durable Object 持久化 |
| `giveItem` / `takeItem` | `player.addItem(itemId, n)` / `player.removeItem(itemId, n)` | 返回值为 Item，host 转成 void |
| `equipItem` | `player.equip(itemId, true)` | 物品须先入包，或传 `"auto"` |
| `learnSkill` / `forgetSkill` | `player.learnSkill(id)` / `player.forgetSkill(id)` | 均接受 id 字符串 |
| `movePlayer` / `moveEvent` | `entity.moveRoutes(route.map(s => Move[s.dir](s.steps)))` | `speed` 映射到 `entity.speed` 或策略选项 |
| `teleport` | `player.teleport({ x, y })` + `player.changeDirection(dir)` | v5 `teleport` 不接受 direction 字段 |
| `changeMap` | `player.changeMap(mapId, spawn)` | `spawn` 可为 `{x,y}` 或 `"entrance"` 字符串 |
| `startBattle` | 项目战斗流程适配器 | 返回 `{win}`；解释器不实现战斗 GUI |
| `playBgm` / `stopBgm` | `player.playSound(id, { volume, loop })` / `player.stopSound(id)` | v5 无 `playBgm`；适配器记录当前 bgm id |
| `playSfx` | `player.playSound(id, { volume })` | 短音效不循环 |
| `setWeather` | `map.setWeather({effect, durationMs, transitionMs})`；`clear` → `map.clearWeather()` | 天气是地图级状态 |
| `lockInput` / `unlockInput` | `player.canMove = false / true` | 也可用 `directionFixed` 固定朝向 |
| `panCamera` | `player.cameraFollow(target, {smoothMove:true})` 或客户端自定义镜头组件 | 任意坐标平移需项目组件支持 |
| `openChallenge` | CodeQuest 挑战 GUI 组件 | 返回通过结果；不把学生源码交给 server |
| `verifyToken` | 服务端密封 judge / 令牌表 | 明文令牌只存在 `sealed/`，事件 JSON 只有引用 |
| `complete` | Durable Object 幂等完成信号 | goal 账本留在宿主侧 |

注册方式：按 `triggerHookName(event.trigger)` 在 EventDefinition 的 hook 里调用
`runEvent(event, host, ctx)`；`enterZone` 额外用矩形 hitbox 判断进入；`autorun` 绑 `onInit`。
ctx 的 `signal` 来自玩家断线/房间关闭；`clock.sleep` 在 Worker 中用真实定时器，测试用 0 延迟。

## 预算与不做的部分

默认预算：`maxSteps 200`、`maxDepth 8`、`maxStringLength 4000`、`maxWaitMs 60_000`、
`maxBlocks 200`（对齐 `EDITOR_LIMITS`）；`ctx.limits` 可收紧任一字段。整棵树先校验后执行，
未知块、未知字段、非法枚举/范围、循环引用、超长字符串都在任何 host 调用前失败。

不做：持久化与网络请求、学生代码执行、`eval`/动态 import、战斗/挑战 GUI 实现、路径规划、
RPGJS 类生成或 fork、WebGAL/Terre 兼容、跨 `RunContext` 的 once 去重。验证用
`npx vitest run packages/event-runtime` 与 `npx tsc -p tsconfig.json --noEmit`。
