---
title: Course pack format
sidebar_position: 5
description: Directory layout, entry point, test cases, and validation for classic level courses.
---

# Course pack format

CodeQuest currently publishes **classic level courses only**. A pack must contain `classic/course.json` and must not include maps, events, or RPGJS files. Root `course.json`, `start.txt`, and WebGAL script syntax have been removed.

## Directory layout

```text
classic/course.json
classic/levels/*.json
classic/dialogues/*.json
challenges/*.json        # embedded testCases; no judge binding
licenses/*.json
media/*                  # optional images and other media
sounds/*                 # optional audio
```

- `levelOrder` in `classic/course.json` is authoritative and must exactly match the level files.
- `chapters` groups levels; `speakers` is the course-wide speaker registry.
- Dialogue graphs must be acyclic, fully reachable, and terminate at `end`.
- Classic packs cannot contain `project.json`, `maps/`, `tilesets/`, `events/`, `database/`, `artifact.json`, `judges/`, or `sealed/judges/`.

## Course entry

Key fields in `classic/course.json`:

```json
{
  "schemaVersion": 1,
  "courseKind": "classic",
  "id": "crs_demo",
  "slug": "classic-demo",
  "title": "Classic demo course",
  "summary": "Level challenge example",
  "langs": ["javascript", "python"],
  "difficulty": "beginner",
  "version": "1.0.0",
  "c2wMode": false,
  "speakers": [],
  "chapters": [{ "id": "ch01", "title": "Chapter 1" }],
  "levelOrder": ["l01_hello"],
  "variables": {},
  "createdAt": "2026-12-01T00:00:00.000Z",
  "updatedAt": "2026-12-01T00:00:00.000Z"
}
```

- `c2wMode` is a course-wide switch: when enabled, the learner code editor is replaced by a real container terminal.
- Course id and slug stay stable after publishing; uploading the same slug creates a new version.

## Levels and dialogue

- A level declares its title, objective, chapter, time estimate, reward, unlock rule, intro/outro dialogue, and optional challenge.
- Narrative-only levels omit `challenge` and complete through dialogue. Levels with a challenge require server-side judging and the outro.
- Unlocking supports `sequential` (previous level completed) and `condition` (only `levelPassed`, course variables, and `all/any/not`).
- Dialogue supports lines, choices, branches, variable writes, jumps, and end. The server replays the trace; clients cannot submit `variables`, `points`, or `passed`.

## Test cases

Challenges embed `testCases`, each with `stdin`, `expected`, comparison mode, and visibility.

```json
{
  "id": "tc_hello",
  "name": "Print hello",
  "stdin": "",
  "expected": "hello\n",
  "mode": "eol",
  "weight": 1,
  "visibility": "public"
}
```

- Comparison modes: `exact`, `eol` (ignore trailing whitespace and final newline), `ws`, `regex-line`, and `numeric-tol`.
- `visibility` supports `public`, `title`, and `hidden`: public shows input/output and results, semi-public shows only title and pass status, private shows only the group pass rate.
- The server always holds the complete expected output and uses the same pure TypeScript judge. Sealed answers never reach learners.
- Use `c2wMode` when a real interactive terminal is needed. A challenge can define the per-test-case argv in `c2w.command` and file/port/process conditions in `c2w.runtimeChecks`; both stdio and runtime checks must pass.

## Validation and upload

Run this before publishing:

```bash
npm run validate:course
```

Validation targets `courses/classic-demo`; other directories can use `node scripts/validate-course.mjs <directory>`. Fix reported paths, then upload through the admin panel. Encoded packs must stay under 1.5 MB.

Continue with [classic learning](./classic.md) and [assets](./assets.md).
