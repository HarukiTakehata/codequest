import { Hono, type Context } from "hono";

type Bindings = { CQ_SHELL?: R2Bucket };
type Env = { Bindings: Bindings };
const LANGUAGE_IDS = new Set(["shell", "cpp", "java", "python", "javascript"]);

interface ByteRange {
  offset: number;
  length: number;
}

export const runtimeRoutes = new Hono<Env>();

function headersFor(size: number, etag?: string | null, range?: ByteRange, total?: number) {
  // body 是 zstd 原始字节；不设置 Content-Encoding，防止浏览器自动解压后破坏 SHA 与缓存表示。
  const headers = new Headers({
    "Content-Type": "application/wasm",
    "Content-Length": String(range?.length ?? size),
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  });
  if (etag) headers.set("ETag", etag);
  if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${total ?? size}`);
  return headers;
}

function parseRange(value: string | undefined, size: number): ByteRange | null | "invalid" {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return "invalid";
  let start: number;
  let end: number;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return "invalid";
    end = Math.min(end, size - 1);
  }
  return { offset: start, length: end - start + 1 };
}

async function serveRuntimeAsset(c: Context<Env>, key: string) {
  const bucket = c.env.CQ_SHELL;
  if (!bucket) return c.text("CQ_SHELL R2 bucket not configured", 503);
  const rangeHeader = c.req.header("range");
  const ifRange = c.req.header("if-range");

  if (rangeHeader) {
    const head = await bucket.head(key);
    if (!head) return c.text(`runtime asset not uploaded; run npm run runtime:upload: ${key}`, 404);
    // 工件更新后 If-Range 不再匹配，直接返回完整 200，让客户端从头开始并重新校验 SHA。
    const range = ifRange && ifRange !== head.httpEtag ? null : parseRange(rangeHeader, head.size);
    if (range === "invalid") {
      const headers = headersFor(0, head.httpEtag);
      headers.set("Content-Length", "0");
      headers.set("Content-Range", `bytes */${head.size}`);
      return new Response(null, { status: 416, headers });
    }
    if (range) {
      const object = await bucket.get(key, { range: { offset: range.offset, length: range.length } });
      if (!object) return c.text(`runtime asset not uploaded; run npm run runtime:upload: ${key}`, 404);
      return new Response(object.body as ReadableStream, {
        status: 206,
        headers: headersFor(head.size, object.httpEtag ?? head.httpEtag, range, head.size),
      });
    }
  }

  const object = await bucket.get(key);
  if (!object) return c.text(`runtime asset not uploaded; run npm run runtime:upload: ${key}`, 404);
  return new Response(object.body as ReadableStream, {
    headers: headersFor(object.size, object.httpEtag),
  });
}

/** 按语言提供 container2wasm 开发环境工件；支持 Range，供客户端断点续传。 */
for (const language of LANGUAGE_IDS) {
  runtimeRoutes.get(`/runtime/cq-dev-${language}.wasm`, (c) => serveRuntimeAsset(c, `runtime/cq-dev-${language}.wasm.zst`));
}
