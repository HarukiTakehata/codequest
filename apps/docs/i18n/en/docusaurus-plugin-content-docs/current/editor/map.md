---
title: Maps and layers
sidebar_position: 2
description: Manage maps, layers, spawn points, and map properties.
---

# Maps and layers

The left panel manages maps and layers, the canvas edits the active layer, and the Inspector edits the selected object.

## Maps

- Add maps or remove ones you no longer need.
- The start map cannot be deleted because it is the course entry.
- Select a map to edit its name and dimensions.

## Layers

Ground, decoration, collision, and event layers can be added, removed, reordered, shown or hidden, and locked or unlocked.

- Ground and decoration control map drawing.
- Collision controls whether a cell is passable.
- Events hold action points, touch triggers, zones, and autorun events.
- Locked layers reject edits, protecting completed work.

## Spawn

The Inspector edits width, height, spawn cell, and initial facing. Spawn must stay inside the map and on a passable cell after collision merging.

:::note Exchange format

TMX/TSX is the exchange format and JSON is the authoring source. After resizing, verify spawn and events remain within the new bounds.

:::

Back to the [editor overview](../guide/editor.md).
