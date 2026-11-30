import { Hono, type Context } from "hono";

type Bindings = { CQ_SHELL?: R2Bucket };
type Env = { Bindings: Bindings };
const LANGUAGE_IDS = new Set(["shell", "cpp", "java", "python", "javascript"]);

export const runtimeRoutes = new Hono<Env>();

function headersFor(size: number, etag?: string | null) {
  // body 是 gzip 原始字节；不设置 Content-Encoding，防止浏览器自动解压后破坏 SHA 与缓存表示。
  const headers = new Headers({
    "Content-Type": "application/wasm",
    "Content-Length": String(size),
    "Cache-Control": "public, max-age=31536000, immutable",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  });
  if (etag) headers.set("ETag", etag);
  return headers;
}

async function serveRuntimeAsset(c: Context<Env>, key: string) {
  const bucket = c.env.CQ_SHELL;
  if (!bucket) return c.text("CQ_SHELL R2 bucket not configured", 503);
  const object = await bucket.get(key);
  if (!object) return c.text(`runtime asset not uploaded; run npm run runtime:upload: ${key}`, 404);
  return new Response(object.body as ReadableStream, { headers: headersFor(object.size, object.httpEtag) });
}

/** 按语言提供 container2wasm 开发环境工件。 */
for (const language of LANGUAGE_IDS) {
  runtimeRoutes.get(`/runtime/cq-dev-${language}.wasm`, (c) => serveRuntimeAsset(c, `runtime/cq-dev-${language}.wasm.gz`));
}
