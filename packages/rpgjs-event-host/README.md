# @codequest/rpgjs-event-host

把 `@codequest/event-runtime` 的纯 TS 教师事件解释器接到 **RPGJS server 5.4.1 公开 API** 的薄适配层。
只声明结构化 `RpgHostPlayer` / `RpgHostMap`，不继承、不 fork RPGJS 类；学生源码仍只在浏览器 Worker/WASM 执行。

```ts
import { RpgjsEventHost, registerEvent } from "@codequest/rpgjs-event-host";
import { immediateClock } from "@codequest/event-runtime";

const host = new RpgjsEventHost(player, map, {
  challengeBridge,           // open + sealed judge verifyToken
  tokenBridge,               // 可选：按 challengeId 校验令牌
  battleBridge, completionBridge,
  onWarning: (msg) => logger.warn(msg),
});
const definition = registerEvent(eventJson, player, {
  room, map, signal: roomAbort.signal, clock: immediateClock, onResult: saveTrace,
});
map.createDynamicEvent({ x, y, event: definition }); // DO 房间侧决定放置
```

## 块 → 公开 API

| EventHost | RPGJS v5 调用 | 说明 |
|---|---|---|
| `showText` | `player.showText(text, {position,typewriterEffect,speaker})` | `typewriter` → `typewriterEffect` |
| `showChoices` | `player.showChoices(prompt, [{text,value:id}])` | 返回 `{value}` → `{id}`；`null` → `cancel` 支 |
| `showInput` | `player.showInput(prompt)` | 取消返回 `null`，令牌支走 `onFail` |
| `getVariable` / `setVariable` | `player.getVariable/setVariable` | 变量、任务步数都落在玩家变量命名空间 |
| `giveItem` / `takeItem` / `equipItem` | `addItem` / `removeItem` / `equip(id,true)` | 可选能力缺失时解释器报 `HOST_CAPABILITY_MISSING` |
| `learnSkill` / `forgetSkill` | `player.learnSkill/forgetSkill` | 均传 id 字符串 |
| `movePlayer` / `moveEvent` | `entity.moveRoutes(Move[dir](steps))` | `speed` 临时写 `entity.speed` 后恢复；目标解析失败时退化到 player 并 warning |
| `teleport` | `player.teleport({x,y})` + `changeDirection(dir)` | v5 `teleport` 不接受 direction 字段 |
| `changeMap` | `player.changeMap(mapId, {x,y} | "entrance")` | `{entrance}` → 字符串 |
| `playBgm` / `stopBgm` | `playSound(id,{volume,loop:true})` / `stopSound(记住的 id)` | v5 无 `playBgm`；适配器持有当前 BGM id |
| `playSfx` | `playSound(id,{volume})` | loop 省略即默认 false |
| `setWeather` | `map.setWeather({effect,durationMs,transitionMs})`；`clear` → `map.clearWeather()` | 天气是地图级状态 |
| `lockInput` / `unlockInput` | `player.canMove = false / true` | 过场期间锁移动 |
| `panCamera` | `player.cameraFollow(target,{smoothMove:{time:ms}})` | v5 无自由坐标 API，退化为跟随目标并 warning；可传 `cameraTarget` |
| `startBattle` / `openChallenge` / `verifyToken` / `complete` | 注入 bridge | 缺 bridge 抛结构化 `HOST_CAPABILITY_MISSING`，绝不静默跳过 |

`showChoices` 的 `{cancellable}` 不是 v5 `DialogBaseOptions` 字段：适配器不转发，只 warning；
玩家关闭对话框仍返回 `null`，教师 `cancel` 块照常执行。

## Bridge 接口

```ts
interface ChallengeBridge {
  open(challengeId: string): Promise<unknown> | unknown;
  verifyToken(input: string | number): Promise<unknown> | unknown; // 持有 open 设置的挑战上下文
}
interface TokenBridge {
  verifyToken(challengeId: string, input: string | number): Promise<unknown> | unknown;
}
interface BattleBridge { start(enemyId: string): Promise<unknown> | unknown }
interface CompletionBridge { complete(goal?: string): Promise<unknown> | unknown }
```

- `ChallengeBridge.open` 由 DO 房间打开 CodeQuest 挑战 GUI；**学生源码不进入 Cloudflare**。
- `verifyToken` 只查 `challenge/sealed` 与密封 judge 结果，事件 JSON 只有 challengeId 引用；
  返回 `true`、`{ok:true}`、`{success:true}` 或 `"ok"` 均判定通过。
- `BattleBridge.start` 返回 `{win}` / `true` / `"win"` 触发 `onWin`，其余触发 `onLose`。
- `CompletionBridge.complete` 在 DO 账本写幂等完成信号；`message` 留给 GUI 层展示。

## 注册与 once

`registerEvent(eventJson, player, deps)` 用 `triggerHookName()` 生成 `EventDefinition`：
`action → onAction`，`touch → onPlayerTouch`，`enterZone → onPlayerTouch`（需 hitbox），`autorun → onInit`。
`once` 去重是 `WeakMap<room, WeakMap<player, Set<eventId>>>`，由 `room`（缺省用 map/player）限定；
`clearRegisterOnceState(room)` 可重置。`zone:{x,y,width,height,hitbox?}` 作为待办参数挂在
`definition.__codequestZone`，缺参时记录 warning。

## 与真实签名核对后的差异

- `player.cameraFollow` 只接受实体，不接受 `{x,y}`；`panCamera` 只能退化并告警。
- `showChoices` 第三参是 `DialogBaseOptions`，没有 `cancellable`。
- `teleport` 只收 `{x,y}`；朝向要单独 `changeDirection`。
- `WeatherState.effect` 没有内置 `"clear"`；适配器转 `clearWeather()`。
- `moveRoutes` 没有 `speed` 选项；适配器临时改 `speed` 并在结束后恢复。
- 事件运行时包当前通过相对源路径导入（工作区尚未为它建 `node_modules` 链接），包声明仍为依赖。

## 下一步（本包不做）

DO 房间 / `provideMmorpg` / `provideTiledMap`、`map.createShape` 的 enterZone hitbox 检测、
断线 AbortSignal 接线、持久化与重连、战斗与挑战 GUI 本体均由宿主项目实现。

验证：`npx vitest run packages/rpgjs-event-host`、`npx tsc -p packages/rpgjs-event-host/tsconfig.json --noEmit`。
