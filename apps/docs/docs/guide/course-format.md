---
title: 课程包格式
sidebar_position: 5
description: RPGJS 与 classic 课程包的互斥入口和通用挑战判题格式。
---

# 课程包格式

CodeQuest 支持两种互斥的课程类型。一个包同时出现 `project.json` 与 `classic/course.json` 会被拒绝；根目录 `course.json`、`start.txt` 与 WebGAL 剧本语法均已废除。

## RPGJS 地图剧情课程

```text
project.json
maps/*.tmx
tilesets/*.tsx
media/*
sounds/*
events/*.json
database/*.json
challenges/*.json
judges/*
licenses/*
sealed/judges/*
```

- `project.json` 声明标题、版本、起始地图、出生点与初始朝向。
- TMX/TSX 用于地图与瓦片交换；教师事件写入 `events/*.json`。
- 媒体必须由 `licenses/*.json` 按素材或素材包登记；隐藏判题只进入 sealed 存储。
- 挑战可复用五语言运行时与 OI stdio judge，也可使用 RPGJS 场景脚本 judge。

## classic 按关挑战课程

```text
classic/course.json
classic/levels/*.json
classic/dialogues/*.json
challenges/*.json        # 内嵌 testCases，不再绑定 judge
licenses/*
media/*、sounds/*
```

- `classic/course.json` 的 `levelOrder` 是权威关卡顺序，必须与关卡文件集合完全一致。
- 对话图必须无环、所有节点可达、所有路径最终到 `end`。
- classic 复用 `mode: "code"` 的 OI stdio 测试用例和 shell 的 `mode: "term", termMode: "script"`；需要交互式真实终端时在 `classic/course.json` 开启课程级 `c2wMode`。
- 测试用例的 `visibility` 支持 `public`、`title`、`hidden`：全公开显示输入/输出与通过结果，半公开只显示标题和通过情况，非公开只显示通过率。
- classic 包不得混入 `maps/`、`tilesets/`、`events/`、`database/`、`judges/` 或 `sealed/judges/`。

## 通用 challenge 与 judge

```json
{
  "id": "ch_hello",
  "title": "让屏幕说 hello",
  "description": "输出 hello",
  "lang": "javascript",
  "mode": "code",
  "template": "// TODO\n",
  "judge": "j_hello",
  "goals": [
    { "id": "g-log", "text": "使用 console.log", "check": { "kind": "source-regex", "pattern": "console\\.log" } }
  ]
}
```

常用比较模式有 `exact`、`eol`（忽略行尾空白与末尾换行）、`ws`、`regex-line` 与 `numeric-tol`。密封 judge 保护期望、权重与隐藏名称，不向学员下发答案。

发布前先运行 `npm run validate:course -- <课程目录>`。校验失败时按文件路径修复，再通过管理端上传；详见 [classic 学习体验](./classic.md) 与 [素材库](./assets.md)。
