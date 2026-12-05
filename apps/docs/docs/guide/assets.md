---
title: 素材库
sidebar_position: 11
description: Kenney CC0 素材、media-id、媒体上传与许可登记。
---

# 素材库

CodeQuest 的课程素材直接随应用或课程包提供，运行时不得热链 Kenney 或其他第三方地址。

## 已登记素材

内置素材来自 [Kenney](https://kenney.nl/assets)，许可为 [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/)。素材索引记录包名、来源、许可、SHA-256、尺寸与标签。

classic 课程主要使用两类媒体：

- **图片**：对话头像、背景或题面插图。
- **音频**：音效与课程内音频；背景音乐仍属设计提案，未默认启用。

## 在编辑器中上传

1. 在 classic 编辑器的资源管理器选择上传图片或音频。
2. 填写许可声明：默认「无需声明」（All Rights Reserved），也可选择 CC0、CC-BY/SA/NC/ND 等协议并填写作者、来源与证据。
3. 上传字节以 data URL 保存在本地草稿；发布时再按 sha256 写入 R2。
4. 缺作者、来源或有效许可的素材会被禁用，不能发布。

## media-id 与许可

```json
{
  "mediaId": "kenney/tiny-town/tile-0000"
}
```

media-id 是课程引用键，不是 URL。发布器按索引或草稿解析实际文件，把媒体与许可复制到课程包。每个媒体素材都必须有 `licenses/*.json` 覆盖；缺许可会拒绝校验、构建或发布。

:::note 新增素材

先确认许可允许随课程再分发。CC0 以外的新许可需要先更新项目决策；不要直接把第三方 URL 写进课程配置。

:::
