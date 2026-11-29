---
title: 素材库
sidebar_position: 11
description: Kenney CC0 素材、media-id 与许可登记的使用说明。
---

# 素材库

CodeQuest 的课程素材直接随应用或课程包提供，运行时不得热链 Kenney 或其他第三方地址。

## 已登记素材

内置素材来自 [Kenney](https://kenney.nl/assets)，许可为 [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/)。素材索引记录包名、来源、许可、SHA-256、尺寸、图块切片坐标与标签。

- `tile`：可直接用于地图的图块。
- `tilesheet`：带 atlas 坐标的整表切片集合，不能当作单张图块直接铺放。
- `ui`、`audio`、`font`：界面、音频与字体素材。

## 在编辑器中使用

1. 打开素材面板，按素材包或类型搜索筛选。
2. 把图块拖到画布，或按 Enter 选中；图块表会按索引切片导入调色板。
3. 音频可拖入 BGM/SFX 字段。
4. Kenney CC0 素材可自动登记；缺作者、来源或有效许可的素材会被禁用。
5. 素材索引不可用时回退内置占位图块，不发起第三方请求。

## media-id 与许可

```json
{
  "mediaId": "kenney/tiny-town/tile-0000"
}
```

media-id 是编辑器引用键，不是 URL。发布时由发布器按索引解析仓库路径，把文件与许可复制到课程包的 `media/` 等目录。每个媒体素材都必须有 `licenses/*.json` 覆盖；缺许可会拒绝校验、构建或发布。

:::note 新增素材

先确认许可允许随课程再分发。CC0 以外的新许可需要先更新项目决策；不要直接把第三方 URL 写进地图或事件配置。

:::
