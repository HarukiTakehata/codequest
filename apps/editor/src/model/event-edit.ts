import { createBlock } from "./event-blocks";
import type { EventBlock, EventBlockType, EventFile } from "./types";

const NESTED_KEYS = ["then", "else", "cancel", "onWin", "onLose", "onSuccess", "onFail"] as const;

function recordOf(block: EventBlock): Record<string, unknown> {
  return block as unknown as Record<string, unknown>;
}

/** Apply `fn` to the block with the given id, including blocks nested in branches/options. */
export function mapBlocks(blocks: readonly EventBlock[], id: string, fn: (block: EventBlock) => EventBlock): EventBlock[] {
  return blocks.map((block) => {
    if (block.id === id) return fn(block);
    const record = recordOf(block);
    const patch: Record<string, unknown> = { ...record };
    for (const key of NESTED_KEYS) {
      if (Array.isArray(record[key])) patch[key] = mapBlocks(record[key] as EventBlock[], id, fn);
    }
    if (Array.isArray(record.options)) {
      patch.options = (record.options as Array<Record<string, unknown>>).map((option) => ({
        ...option,
        then: Array.isArray(option.then) ? mapBlocks(option.then as EventBlock[], id, fn) : [],
      }));
    }
    return patch as EventBlock;
  });
}

export function removeBlock(blocks: readonly EventBlock[], id: string): EventBlock[] {
  return blocks.filter((block) => block.id !== id).map((block) => {
    const record = recordOf(block);
    const patch: Record<string, unknown> = { ...record };
    for (const key of NESTED_KEYS) if (Array.isArray(record[key])) patch[key] = removeBlock(record[key] as EventBlock[], id);
    if (Array.isArray(record.options)) patch.options = (record.options as Array<Record<string, unknown>>).map((option) => ({ ...option, then: removeBlock((option.then ?? []) as EventBlock[], id) }));
    return patch as EventBlock;
  });
}

export function insertBlock(blocks: readonly EventBlock[], parentId: string | null, type: EventBlockType, id: string): EventBlock[] {
  const block = createBlock(type, id);
  if (!parentId) return [...blocks, block];
  return mapBlocks(blocks, parentId, (parent) => {
    const record = recordOf(parent);
    const patch: Record<string, unknown> = { ...record };
    const nested = NESTED_KEYS.find((key) => Array.isArray(record[key]));
    if (nested) patch[nested] = [...(record[nested] as EventBlock[]), block];
    else if (Array.isArray(record.options) && record.options.length) {
      const options = record.options as Array<Record<string, unknown>>;
      patch.options = options.map((option, index) => index === 0 ? { ...option, then: [...((option.then ?? []) as EventBlock[]), block] } : option);
    } else patch.then = [block];
    return patch as EventBlock;
  });
}

export function moveBlock(blocks: readonly EventBlock[], id: string, delta: -1 | 1): EventBlock[] {
  const index = blocks.findIndex((block) => block.id === id);
  if (index >= 0) {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) return [...blocks];
    const next = [...blocks];
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  }
  return blocks.map((block) => {
    const record = recordOf(block);
    const patch: Record<string, unknown> = { ...record };
    for (const key of NESTED_KEYS) if (Array.isArray(record[key])) patch[key] = moveBlock(record[key] as EventBlock[], id, delta);
    if (Array.isArray(record.options)) patch.options = (record.options as Array<Record<string, unknown>>).map((option) => ({ ...option, then: moveBlock((option.then ?? []) as EventBlock[], id, delta) }));
    return patch as EventBlock;
  });
}

export function nextBlockId(event: EventFile): string {
  const ids = new Set<string>();
  const collect = (blocks: readonly EventBlock[]) => {
    for (const block of blocks) {
      ids.add(block.id);
      const record = recordOf(block);
      for (const key of NESTED_KEYS) if (Array.isArray(record[key])) collect(record[key] as EventBlock[]);
      if (Array.isArray(record.options)) for (const option of record.options as Array<Record<string, unknown>>) if (Array.isArray(option.then)) collect(option.then as EventBlock[]);
    }
  };
  collect(event.blocks);
  let index = 1;
  while (ids.has(`b${index}`)) index += 1;
  return `b${index}`;
}
