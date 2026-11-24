import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../context";
import { assertRuntimeConfig } from "./config";
import { HttpError } from "./http-error";

/**
 * 非 GET 请求的同源校验：浏览器携带 Origin 时必须与请求 URL 同源；
 * 缺失 Origin（CLI/测试）或 Sec-Fetch-Site=same-origin 允许。
 * 跨站/同站但跨源的请求一律 403，缓解 CSRF 与跨域滥用。
 */
export function requireSameOrigin(c: Context<AppEnv>): void {
  const method = c.req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
  const site = c.req.header("Sec-Fetch-Site")?.trim().toLowerCase();
  if (site === "cross-site" || site === "same-site") {
    throw new HttpError(403, "CROSS_ORIGIN_REQUEST", "拒绝跨源请求");
  }
  const origin = c.req.header("Origin")?.trim();
  if (!origin) return;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new HttpError(403, "CROSS_ORIGIN_REQUEST", "拒绝跨源请求");
  }
  const requestUrl = new URL(c.req.url);
  if (parsed.origin !== requestUrl.origin) {
    // 本地 Vite 代理会 changeOrigin 到 8787，浏览器 Origin 仍是 5173/5174；
    // 非生产环境仅在两侧都是 loopback 时放行，生产环境始终严格同源。
    const loopbackDev = c.env.ENVIRONMENT?.trim().toLowerCase() !== "production"
      && isLoopbackHost(parsed.hostname) && isLoopbackHost(requestUrl.hostname);
    if (!loopbackDev) throw new HttpError(403, "CROSS_ORIGIN_REQUEST", "拒绝跨源请求");
  }
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

export async function parseBody<T extends z.ZodTypeAny>(c: Context<AppEnv>, schema: T): Promise<z.infer<T>> {
  // 所有带 JSON 体的写接口统一做配置 fail-fast 与同源校验（覆盖认证/重置之外的 API）。
  assertRuntimeConfig(c.env);
  requireSameOrigin(c);
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, "INVALID_JSON", "请求体必须是 JSON");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(400, "INVALID_ARGUMENT", parsed.error.issues[0]?.message ?? "参数不合法");
  }
  return parsed.data;
}
