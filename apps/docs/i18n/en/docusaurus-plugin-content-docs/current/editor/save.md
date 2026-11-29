---
title: Undo, autosave, and validation
sidebar_position: 7
description: Local history, autosave, restoration, and issue navigation.
---

# Undo, autosave, and validation

Drafts are local. Autosave protects work, validation reports problems, and publishing remains a separate decision.

## History and saving

- Each stroke is one undo entry; rectangles and fills can be undone as whole operations.
- `Ctrl/Cmd+Z` undoes, `Ctrl/Cmd+Shift+Z` redoes, and `Ctrl/Cmd+S` saves manually.
- Drafts autosave in this browser, with localStorage as fallback.
- Clearing site data removes local drafts; export or publish important courses.

## Validation

- Validation lists errors and hints, and the issue panel navigates to the relevant map, layer, event, or asset.
- Offline runs perform local checks only; server validation starts during publishing.
- Restoring a draft does not publish or sync sealed judges back to the client.

:::note Explicit publishing

Autosave never publishes. A teacher must start publishing.

:::

Back to the [editor overview](../guide/editor.md).
