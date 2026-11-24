---
title: Learner courses
sidebar_position: 7
description: Open classic courses, run challenges, and restore progress.
---

# Learner courses

The library lists published courses. A card opens `/courses/:courseId`, a deep link that survives refresh.

## Classic level courses

1. **Levels**: chapters show each level's title, objective, language, time, reward, and state.
2. **Dialogue**: intro and outro dialogue use ordinary web text; choices, variables, and branches are validated by replaying the trace on the server.
3. **Judging**: a code challenge opens the configured language editor and shows test-case results; the same pure judge runs in the browser and Worker. Shell scripts use a persistent real container.
4. **Progress**: signed-in progress is saved per course; read-only preview does not request the progress API.
5. **Unlocking**: the next level unlocks only after server-side judging and the outro. Local success shows “pending sync”.

## Free mode and containers

Outside a course, open [Free mode](./free.md) or [Container Shell](./container.md) from the library. Free mode keeps per-language drafts; Container Shell provides five Alpine development environments.

:::note Authentication gate

Signed-out course links go to sign-in and return to the course afterward. A classic `?level=` parameter also survives the login return.

:::
