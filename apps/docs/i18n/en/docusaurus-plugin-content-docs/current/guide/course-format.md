---
title: Course pack format
sidebar_position: 5
description: Mutually exclusive RPGJS and classic pack entries and shared challenge formats.
---

# Course pack format

CodeQuest supports two mutually exclusive course types. A pack containing both `project.json` and `classic/course.json` is rejected. Root `course.json`, `start.txt`, and WebGAL script syntax have been removed.

## RPGJS map story courses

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

- `project.json` declares metadata, start map, spawn, and facing direction.
- TMX/TSX exchanges maps and tilesets; teacher events live in `events/*.json`.
- Media requires `licenses/*.json` coverage, and hidden judges stay in sealed storage.
- Challenges can reuse the five runtimes and OI stdio judge or an RPGJS scene-script judge.

## classic level-challenge courses

```text
classic/course.json
classic/levels/*.json
classic/dialogues/*.json
challenges/*.json
judges/*
sealed/judges/*
licenses/*
media/*、sounds/*
```

- `levelOrder` is authoritative and must exactly match the level files.
- Dialogue graphs must be acyclic, fully reachable, and terminate at `end`.
- The first classic release accepts OI stdio judges for `mode: "code"` or `mode: "term", termMode: "script"`.
- Classic packs cannot contain `maps/`, `tilesets/`, `events/`, or `database/`.

## Shared challenge and judge

```json
{
  "id": "ch_hello",
  "title": "Print hello",
  "description": "Print hello",
  "lang": "javascript",
  "mode": "code",
  "template": "// TODO\n",
  "judge": "j_hello",
  "goals": [
    { "id": "g-log", "text": "Use console.log", "check": { "kind": "source-regex", "pattern": "console\\.log" } }
  ]
}
```

Comparison modes include `exact`, `eol`, `ws`, `regex-line`, and `numeric-tol`. Sealed judges keep expected output, weights, and hidden names away from learners.

Run `npm run validate:course -- <directory>` before upload. Fix reported paths, upload through the admin panel, then review [classic learning](./classic.md) and [assets](./assets.md).
