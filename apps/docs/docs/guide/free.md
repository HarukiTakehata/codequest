---
title: 自由模式
sidebar_position: 8
description: 选择语言、运行代码、自定义测试点与保存草稿。
---

# 自由模式

自由模式与剧情解耦：任选语言写代码、自定义测试点并运行或判题，草稿按语言保存在账号下。

## 使用流程

1. **语言切换**：面板中可选 JavaScript、Python、Java、C/C++ 与 Shell。
2. **运行与提交**：运行查看 stdout、stderr 与诊断；提交会逐条测试点执行判题。
3. **测试点**：每条用例填 stdin、expected 与比较模式：`eol`（忽略行尾空白与末尾换行）、`exact`、`ws`、`regex-line` 或 `numeric-tol`。
4. **草稿保存**：代码、stdin 与测试点按语言保存，切换语言不会互相覆盖。
5. **Shell 模式**：Shell 标签使用常驻容器会话，运行与测试点复用同一会话；重置会关闭并新建会话。

## 测试点示例

```text
stdin: 2 3
expected: 5
mode: eol
```

Shell 探索与自动化判题共享 [Container Shell](./container.md) 的真实容器运行时。首次加载需要对应工件，容器默认禁网。
