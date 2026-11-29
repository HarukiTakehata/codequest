---
title: Asset library
sidebar_position: 11
description: Kenney CC0 media, media IDs, and license registration.
---

# Asset library

Course media ships with the app or course pack. Runtime code never hot-links Kenney or other third-party addresses.

## Registered media

Built-in assets come from [Kenney](https://kenney.nl/assets) under [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/). The index records pack, source, license, SHA-256, dimensions, atlas coordinates, and tags.

- `tile`: a directly usable map tile.
- `tilesheet`: an atlas-backed sheet collection, not one placeable image.
- `ui`, `audio`, and `font`: interface, sound, and font media.

## Editor usage

1. Open the asset panel and search or filter by pack and type.
2. Drag a tile onto the canvas or press Enter to select it; sheets import indexed slices into the palette.
3. Drop audio into BGM/SFX fields.
4. Kenney CC0 media can register automatically; assets without author, source, or a usable license stay disabled.
5. An unavailable index falls back to built-in placeholders without third-party requests.

## Media IDs and licenses

```json
{
  "mediaId": "kenney/tiny-town/tile-0000"
}
```

A media ID is an editor reference, not a URL. Publishing resolves it through the index and copies the actual file and license into the course pack. Every media asset needs `licenses/*.json` coverage; missing licenses reject validation, build, or publication.

:::note Adding media

Confirm that the license permits redistribution with courses. Licenses other than CC0 require a project decision first. Never put third-party URLs directly into map or event configuration.

:::
