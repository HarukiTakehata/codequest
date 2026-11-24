---
title: 课程包格式
sidebar_position: 5
description: classic 按关课程的目录结构、入口、测试用例与校验规则。
---

# 课程包格式

CodeQuest 当前只发布 **classic 按关课程**。一个包必须包含 `classic/course.json`，不能混入地图、事件或 RPGJS 文件；根目录 `course.json`、`start.txt` 与 WebGAL 剧本语法均已废除。

## 目录结构

```text
classic/course.json
classic/levels/*.json
classic/dialogues/*.json
challenges/*.json        # 内嵌 testCases，不再绑定 judge 文件
licenses/*.json
media/*                  # 可选图片等媒体
sounds/*                 # 可选音频
```

- `classic/course.json` 的 `levelOrder` 是权威关卡顺序，必须与关卡文件集合完全一致。
- 章节 `chapters` 用于分组；`speakers` 是课程级说话人登记表。
- 对话图必须无环、所有节点可达、所有路径最终到 `end`。
- classic 包不得包含 `project.json`、`maps/`、`tilesets/`、`events/`、`database/`、`artifact.json`、`judges/` 或 `sealed/judges/`。

## 课程入口

`classic/course.json` 的关键字段：

```json
{
  "schemaVersion": 1,
  "courseKind": "classic",
  "id": "crs_demo",
  "slug": "classic-demo",
  "title": "classic 演示课程",
  "summary": "按关挑战示例",
  "langs": ["javascript", "python"],
  "difficulty": "beginner",
  "version": "1.0.0",
  "c2wMode": false,
  "speakers": [],
  "chapters": [{ "id": "ch01", "title": "第一章" }],
  "levelOrder": ["l01_hello"],
  "variables": {},
  "createdAt": "2026-12-01T00:00:00.000Z",
  "updatedAt": "2026-12-01T00:00:00.000Z"
}
```

- `c2wMode` 为课程级开关：开启后学员端代码编辑器替换为真实容器终端，适用于需要交互式 Shell 的课程。
- 课程 id 与 slug 发布后保持稳定；同 slug 上传会创建新版本。

## 关卡与对话

- 关卡声明标题、目标、所属章节、预计时间、奖励、解锁方式、入场/出场对话与可选挑战。
- 纯剧情关省略 `challenge`，完成对话即可通关；含挑战的关卡必须通过服务端判题并完成出场对话。
- 解锁支持 `sequential`（紧邻前一关完成）与 `condition`（只能引用 `levelPassed`、课程变量与 `all/any/not`）。
- 对话节点支持台词、选项、条件分支、变量写入、跳转与结束；变量由服务端按轨迹重放校验，客户端不能直接提交 `variables`、`points` 或 `passed`。

## 测试用例

挑战内嵌 `testCases`，每个用例包含 `stdin`、`expected`、比较模式与可见性。

```json
{
  "id": "tc_hello",
  "name": "输出 hello",
  "stdin": "",
  "expected": "hello\n",
  "mode": "eol",
  "weight": 1,
  "visibility": "public"
}
```

- 比较模式：`exact`、`eol`（忽略行尾空白与末尾换行）、`ws`、`regex-line`、`numeric-tol`。
- `visibility` 支持 `public`、`title`、`hidden`：全公开显示输入/输出与结果，半公开只显示标题和通过情况，非公开只显示整组通过率。
- 服务端始终持有完整 expected，并用同一纯 TS 判题器判定；学员包不下发密封答案。
- 需要交互式真实终端时使用 `c2wMode`；挑战可用 `c2w.command` 指定每个测试用例执行的 argv，用 `c2w.runtimeChecks` 声明文件、端口或进程条件，stdio 与运行时检查全部通过才过关。

## 校验与上传

发布前先运行：

```bash
npm run validate:course
```

校验固定针对 `courses/classic-demo`；其他课程目录可用 `node scripts/validate-course.mjs <目录>`。校验失败时按文件路径修复，再通过管理端上传。上传包编码后不能超过 1.5 MB。

课程作者请继续阅读 [classic 学习体验](./classic.md) 与 [素材库](./assets.md)。
