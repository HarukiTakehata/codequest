import type { Point, Primitive } from "./types.js";

/** Internal, structured validation failure. `runEvent` converts it to `RunResult.error`. */
export class InvalidEventError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly path: string,
    readonly blockId?: string,
  ) { super(message); }
}

export function fail(code: string, message: string, path: string, blockId?: string): never {
  throw new InvalidEventError(code, message, path, blockId);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function obj(value: unknown, path: string): Record<string, unknown> {
  if (!isObject(value)) fail("INVALID_FIELD", "期望对象", path);
  return value;
}

export function arr(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail("INVALID_FIELD", "期望数组", path);
  return value;
}

export function str(value: unknown, path: string, min: number, max: number): string {
  if (typeof value !== "string" || value.length < min || value.length > max) {
    fail("INVALID_FIELD", `字符串长度必须在 ${min}-${max} 之间`, path);
  }
  return value;
}

export function num(value: unknown, path: string, min = -Infinity, max = Infinity): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    fail("INVALID_FIELD", "期望有限数字且落在允许范围内", path);
  }
  return value;
}

export function int(value: unknown, path: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const result = num(value, path, min, max);
  if (!Number.isInteger(result)) fail("INVALID_FIELD", "期望整数", path);
  return result;
}

export function bool(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") fail("INVALID_FIELD", "期望布尔值", path);
  return value;
}

export function oneOf<T extends string>(value: unknown, path: string, values: readonly T[]): T {
  if (typeof value !== "string" || !values.includes(value as T)) fail("INVALID_FIELD", `枚举值必须是 ${values.join("/")}`, path);
  return value as T;
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const MEDIA_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

export function id(value: unknown, path: string): string {
  const result = str(value, path, 1, 64);
  if (!ID_RE.test(result)) fail("INVALID_FIELD", "id 只能包含字母、数字、点、下划线和连字符", path);
  return result;
}

export function key(value: unknown, path: string): string {
  const result = str(value, path, 1, 64);
  if (!KEY_RE.test(result)) fail("INVALID_FIELD", "变量名不合法", path);
  return result;
}

export function mediaId(value: unknown, path: string): string {
  const result = str(value, path, 1, 200);
  if (!MEDIA_RE.test(result) || result.split("/").some((part) => !part || part === "." || part === "..")) {
    fail("INVALID_FIELD", "media-id 必须是安全的相对路径式标识", path);
  }
  return result;
}

export function primitive(value: unknown, path: string): Primitive {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return num(value, path);
  if (typeof value === "string") return value;
  return fail("INVALID_FIELD", "值只能是字符串、有限数字、布尔值或 null", path);
}

export function point(value: unknown, path: string): Point {
  const raw = obj(value, path);
  keys(raw, ["x", "y"], path);
  return { x: num(raw.x, `${path}.x`), y: num(raw.y, `${path}.y`) };
}

export function keys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const name of Object.keys(value)) {
    if (!allowed.includes(name)) fail("INVALID_FIELD", `未知字段 ${name}`, `${path}.${name}`);
  }
}
