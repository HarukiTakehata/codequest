---
title: Asset library
sidebar_position: 11
description: Kenney CC0 media, media IDs, uploads, and license registration.
---

# Asset library

Course media ships with the app or course pack. Runtime code never hot-links Kenney or other third-party addresses.

## Registered media

Built-in assets come from [Kenney](https://kenney.nl/assets) under [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/). The index records pack, source, license, SHA-256, dimensions, and tags.

Classic courses mainly use two media types:

- **Images**: dialogue portraits, backgrounds, or prompt illustrations.
- **Audio**: sound effects and in-course audio; background music remains a design proposal and is not enabled by default.

## Uploading in the editor

1. Choose image or audio upload in the classic editor's asset explorer.
2. Fill in the license declaration: default “no declaration” (All Rights Reserved), or CC0, CC-BY/SA/NC/ND with author, source, and evidence.
3. Uploaded bytes are stored as data URLs in the local draft; publishing writes them to R2 by sha256.
4. Assets without author, source, or a usable license stay disabled and cannot be published.

## Media IDs and licenses

```json
{
  "mediaId": "kenney/tiny-town/tile-0000"
}
```

A media ID is a course reference, not a URL. The publisher resolves the actual file and copies media and licenses into the pack. Every media asset needs `licenses/*.json` coverage; missing licenses reject validation, build, or publication.

:::note Adding media

Confirm that the license permits redistribution with courses. Licenses other than CC0 require a project decision first. Never put third-party URLs directly into course configuration.

:::
