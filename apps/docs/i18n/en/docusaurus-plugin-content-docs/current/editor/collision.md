---
title: Collision and zones
sidebar_position: 4
description: Blocked cells, per-tile collision, and rectangular event zones.
---

# Collision and zones

Passability has two sources: the collision layer and a per-tile flag. Zones are rectangular event triggers.

## Collision layer

Use the C tool to paint `0` for passable and `1` for blocked cells. Press C in run preview to overlay collision.

## Tile collision

The tile Inspector can mark a tileset slice as blocked. Layer cells and tile flags merge at build time; either source can prevent movement.

## Zones

Use the Z tool to drag an `enterZone` event. Point objects can use `action` or `touch` triggers instead.

:::note Preview is read-only

Collision overlay never writes back to the draft. Walk the entry, corridors, and spawn in preview before publishing.

:::

Back to the [editor overview](../guide/editor.md).
