---
title: Teachers and the editor
sidebar_position: 4
description: RPGJS map editor overview and nine task guides.
---

# Teachers and the editor

`/editor/` is the in-browser RPGJS map editor. It requires no client install, and drafts are saved in the current browser by default. It authors map story courses, not classic level-challenge courses.

## Workflow

1. **New-course wizard**: set title, summary, language, and difficulty; choose a blank, town, or code-challenge template and media packs. The result is an ordinary editable project.
2. **Maps and layers**: manage maps, spawn, and events on the left; edit ground, decoration, collision, and event layers on the canvas; use the Inspector for the current selection. TMX/TSX is the exchange format and JSON is the authoring source.
3. **Tools**: V select, B brush, E eraser, R rectangle, F fill, C collision, N event, Z zone; Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z redo, Ctrl/Cmd+S save.
4. **Collision and zones**: paint blocked cells or drag an `enterZone` trigger.
5. **Event blocks**: dialog, choice, branch, gate, wait, variable, quest, teleport, map change, challenge, token, completion, BGM, and SFX are core. Movement, battle, item, skill, weather, and cinematic remain placeholders.
6. **Assets and licenses**: browse registered media; built-in placeholders work offline, Kenney CC0 assets can be registered automatically, and unlicensed assets stay disabled.
7. **Save and validate**: each stroke is one history entry; drafts autosave; validation reports errors and hints.
8. **Publish**: preflight, build, then publish. Versions use `x.y.z`, the published course id is fixed, and sealed hidden judges never reach clients.
9. **Run preview**: arrows/WASD move, Enter/Space interacts, R resets, C toggles collision, and Esc closes. Preview reads the draft only and never contacts a server.

## Task guides

- [New course](../editor/new.md) · [Maps](../editor/map.md) · [Tools](../editor/tools.md)
- [Collision](../editor/collision.md) · [Events](../editor/events.md) · [Assets](../editor/assets.md)
- [Save and validate](../editor/save.md) · [Publish](../editor/publish.md) · [Preview](../editor/preview.md)

:::note Publishing is explicit

Autosave never publishes. A teacher must start publication; common failures are 422 (validation) and 503 (storage unavailable).

:::
