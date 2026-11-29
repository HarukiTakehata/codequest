---
title: Event blocks (20 types)
sidebar_position: 5
description: Event trees, triggers, core blocks, and placeholder blocks.
---

# Event blocks (20 types)

Events are trees of blocks. The block tree is the source of truth; the script pane is a read-only preview.

## Core 14

Dialog, choice, branch, gate, wait, variable, quest, teleport, map change, challenge, token check, course completion, BGM, and SFX.

## Placeholder 6

Movement route, battle, item, skill, weather, and cinematic await full integration and do not produce complete behavior in local preview.

## Organization

- Triggers: `action`, `touch`, `enterZone`, and `autorun`.
- Scope: `shared` or `scenario`.
- Blocks can nest under branches and choices to compose dialog, quests, and challenge flows.

:::warning Preview versus publishing

Placeholders do not write progress, and the script pane is not editable. Change the block tree rather than preview text.

:::

Back to the [editor overview](../guide/editor.md).
