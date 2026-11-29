---
title: Learner courses
sidebar_position: 7
description: Open RPGJS and classic courses, run challenges, and restore progress.
---

# Learner courses

The library lists published courses. A card opens `/courses/:courseId`, a deep link that survives refresh.

## RPGJS map courses

1. **Challenges**: a story challenge opens the configured language editor and shows a verdict. The same pure judge runs in the browser and Worker.
2. **Goals**: the goal list follows progress; hidden goals do not leak answers through learner packs.
3. **Runtimes**: JavaScript, Python, Java, and C/C++ run in browser Workers/WASM; Shell uses a persistent container and script challenges use a separate workbench.
4. **Progress**: signed-in progress is saved per course. Read-only preview does not request the progress API.
5. **Preview**: `/courses/:courseId` currently renders the entry map and spawn, not events or a live RPGJS room.

## Classic courses

Classic courses open the chapter and level selector instead of the map preview. See [classic level challenges](./classic.md) for dialogue, judging, and unlocking.

:::note Authentication gate

Signed-out course links go to sign-in and return to the course afterward. A classic `?level=` parameter should also survive the login return.

:::
