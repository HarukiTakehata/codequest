import { Hono, type Context } from "hono";
import type { AppEnv } from "./context";
import { createDatabase } from "./db";
import { HttpError } from "./lib/http-error";
import { clearExpiredIssuedBatchCredentials } from "./lib/issued-batches";
import { instanceUserCount } from "./lib/instance-setup";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { classicRoutes } from "./routes/classic";
import { courseRoutes } from "./routes/courses";
import { editorRoutes } from "./routes/editor";
import { freeformRoutes } from "./routes/freeform";
import { meRoutes } from "./routes/me";
import { passwordResetRoutes } from "./routes/password-reset";
import { progressRoutes } from "./routes/progress";
import { runtimeRoutes } from "./routes/runtime-assets";
import { setupRoutes } from "./routes/setup";
import type { MailTransport } from "./lib/mail/transport";
import type { Env } from "./types";

const ADMIN_SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
} as const;

/**
 * 学习端文档同时是 Container Shell 的宿主：COOP/COEP/CORP 必须保留，
 * 否则 SharedArrayBuffer 与 crossOriginIsolated 会失效。
 * /preview/classic 需要被同源编辑器 iframe 嵌入，因此 XFO/Frame-Ancestors 使用 SAMEORIGIN。
 */
const LEARNER_SECURITY_HEADERS = {
  // wasm-unsafe-eval 只放开 WebAssembly 编译，不放开任意 eval；worker-src 允许 blob worker。
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-UmMZ+wvVIDIWEZ2zfdfTS1BIe/fqJNEih5TJI5rrbTs='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; child-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
  "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "SAMEORIGIN",
} as const;

function applyLearnerSecurityHeaders(headers: Headers): Headers {
  for (const [name, value] of Object.entries(LEARNER_SECURITY_HEADERS)) headers.set(name, value);
  return headers;
}

/** Worker-only CSP: JS/Java runtimes compile sandboxed code inside dedicated workers. */
const WORKER_SECURITY_HEADERS = {
  ...ADMIN_SECURITY_HEADERS,
  // 安全策略变更必须能及时生效，不能复用旧版一年 immutable 缓存中的 CSP。
  "Cache-Control": "no-cache",
  // 专用 worker 在沙箱内编译/运行用户代码，同时需要 WebAssembly 与 blob worker。
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; child-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
} as const;

function isRuntimeWorkerAsset(path: string): boolean {
  return /^\/(?:editor\/)?assets\/[^/]*worker[^/]*\.js$/.test(path);
}

function securityHeadersForPath(path: string) {
  return isRuntimeWorkerAsset(path) ? WORKER_SECURITY_HEADERS : ADMIN_SECURITY_HEADERS;
}

function applySecurityHeaders(headers: Headers, path: string): Headers {
  for (const [name, value] of Object.entries(securityHeadersForPath(path))) headers.set(name, value);
  return headers;
}

/**
 * 浏览器重新验证时携带 If-None-Match / If-Modified-Since，Assets 会返回 304（无 body）。
 * Worker 在这里消费资源，必须始终取得完整响应；去掉条件头后再访问 Assets，
 * 避免把正常的缓存重验证误判成「未构建」。
 */
function assetRequest(c: Context<AppEnv>, target: string): Request {
  const headers = new Headers(c.req.raw.headers);
  for (const name of ["if-none-match", "if-modified-since", "if-match", "if-unmodified-since"]) headers.delete(name);
  return new Request(new URL(target, c.req.url), { headers });
}

async function learnerPage(c: Context<AppEnv>): Promise<Response> {
  if (!c.env.ASSETS) return c.text("学习端未构建，请先运行 npm run build。", 404);
  const response = await c.env.ASSETS.fetch(assetRequest(c, "/index.html"));
  if (!response.ok) return c.text("学习端未构建，请先运行 npm run build。", 404);
  const html = await response.text();
  if (!html.includes('name="codequest-app" content="learner"')) {
    return c.text("学习端未构建，请先运行 npm run build。", 404);
  }
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-cache");
  applyLearnerSecurityHeaders(headers);
  return new Response(html, { status: 200, headers });
}

export interface AppOptions {
  mailTransport?: MailTransport;
}

export function createApp(options: AppOptions = {}) {
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    c.set("requestId", c.req.header("X-Request-Id") ?? crypto.randomUUID().slice(0, 8));
    c.set("db", createDatabase(c.env.DB));
    c.set("mailTransport", options.mailTransport ?? null);
    if (c.req.path.startsWith("/api/")) {
      // 登录、管理列表与凭证响应不得进入浏览器/代理缓存，下载 token 不进入 Referer。
      c.header("Cache-Control", "no-store");
      c.header("Referrer-Policy", "no-referrer");
      c.header("X-Content-Type-Options", "nosniff");
      c.header("X-Frame-Options", "DENY");
    }
    if (c.req.path === "/admin" || c.req.path.startsWith("/admin/")
      || c.req.path === "/editor" || c.req.path.startsWith("/editor/")) {
      // /admin/* 与 /editor/* 由 Worker 返回，不能依赖静态资源 _headers。
      // 仅 Worker 脚本放宽 eval；编辑器文档与普通脚本仍保持严格 CSP。
      for (const [name, value] of Object.entries(securityHeadersForPath(c.req.path))) c.header(name, value);
    }
    await next();
  });

  app.onError((error, c) => {
    const requestId = c.get("requestId") ?? "unknown";
    if (error instanceof HttpError) {
      c.header("X-Request-Id", requestId);
      return c.json({ error: { code: error.code, message: error.message, request_id: requestId } }, error.status as never);
    }
    const path = c.req.path.replace(
      /^(\/api\/v1\/admin\/accounts\/download\/)[^/]+$/,
      "$1[redacted]",
    );
    console.error(JSON.stringify({ level: "error", path, message: String(error) }));
    c.header("X-Request-Id", requestId);
    return c.json({ error: { code: "INTERNAL", message: "internal server error", request_id: requestId } }, 500);
  });

  app.route("/api/v1", meRoutes);
  app.route("/api/v1", authRoutes);
  app.route("/api/v1", passwordResetRoutes);
  app.route("/api/v1", setupRoutes);
  app.route("/api/v1/admin", adminRoutes);
  app.route("/api/v1/editor", editorRoutes);
  app.route("/api/v1", courseRoutes);
  app.route("/api/v1", classicRoutes);
  app.route("/api/v1", progressRoutes);
  app.route("/api/v1", freeformRoutes);
  app.route("/", runtimeRoutes);

  // 同源 /admin/ 嵌入管理面板；深层路由回退到管理端 index，而不是学习端 SPA。
  app.get("/admin", (c) => c.redirect("/admin/"));
  app.get("/admin/*", async (c) => {
    if (!c.env.ASSETS) return c.text("管理面板未构建，请先运行 npm run build。", 404);
    const path = c.req.path;
    const asset = path !== "/admin/index.html" && /^\/admin\/(?:assets(?:\/|$)|[^/]+\.[^/]+$)/.test(path);
    const target = asset ? path : "/admin/index.html";
    const response = await c.env.ASSETS.fetch(assetRequest(c, target));
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      return c.text(asset ? "管理面板资源不存在，请先运行 npm run build。" : "管理面板未构建，请先运行 npm run build。", 404);
    }
    if (asset && contentType.includes("text/html")) {
      return c.text("管理面板资源不存在，请先运行 npm run build。", 404);
    }
    if (asset) {
      const headers = applySecurityHeaders(new Headers(response.headers), c.req.path);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    const html = await response.text();
    if (!html.includes('name="codequest-app" content="admin"')) {
      return c.text("管理面板未构建，请先运行 npm run build。", 404);
    }
    const headers = applySecurityHeaders(new Headers(response.headers), c.req.path);
    headers.set("Cache-Control", "no-cache");
    return new Response(html, { status: 200, headers });
  });

  // 同源 /editor/ 嵌入 CodeQuest 课程编辑器；深层路由只回退到编辑器 index。
  app.get("/editor", (c) => c.redirect("/editor/"));
  app.get("/editor/*", async (c) => {
    if (!c.env.ASSETS) return c.text("课程编辑器未构建，请先运行 npm run build。", 404);
    const path = c.req.path;
    const asset = path !== "/editor/index.html" && /^\/editor\/(?:assets(?:\/|$)|[^/]+\.[^/]+$)/.test(path);
    const target = asset ? path : "/editor/index.html";
    const response = await c.env.ASSETS.fetch(assetRequest(c, target));
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      return c.text(asset ? "课程编辑器资源不存在，请先运行 npm run build。" : "课程编辑器未构建，请先运行 npm run build。", 404);
    }
    if (asset && contentType.includes("text/html")) {
      return c.text("课程编辑器资源不存在，请先运行 npm run build。", 404);
    }
    if (asset) {
      const headers = applySecurityHeaders(new Headers(response.headers), c.req.path);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    const html = await response.text();
    if (!html.includes('name="codequest-app" content="editor"')) {
      return c.text("课程编辑器未构建，请先运行 npm run build。", 404);
    }
    const headers = applySecurityHeaders(new Headers(response.headers), c.req.path);
    headers.set("Cache-Control", "no-cache");
    return new Response(html, { status: 200, headers });
  });

  // 学习端显式页面路由：深层导航统一返回学习端 index，课程内容仍只走鉴权 API。
  for (const path of ["/setup", "/login", "/forgot", "/reset", "/password", "/courses", "/courses/*", "/free", "/container", "/preview/classic"]) {
    app.get(path, learnerPage);
  }

  // 设计书 §7.1 / boardroom 惯例：空实例访问根路径跳转到实例初始化页面。
  app.get("/", async (c) => {
    try {
      if ((await instanceUserCount(c.get("db"))) === 0) return c.redirect("/setup");
    } catch {
      // 数据库不可用时交给 SPA，setup/status 会给出真实错误。
    }
    return learnerPage(c);
  });

  app.notFound(async (c) => {
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: { code: "NOT_FOUND", message: "resource not found" } }, 404);
    }
    if (!c.env.ASSETS) return c.text("CodeQuest API — 前端资源未构建", 404);
    const response = await c.env.ASSETS.fetch(assetRequest(c, c.req.path));
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html")) return response;
    // SPA fallback 的 HTML 也由 Worker 返回，_headers 不生效，必须在这里补学习端安全头。
    const html = await response.text();
    const headers = new Headers(response.headers);
    if (html.includes('name="codequest-app" content="learner"')) {
      headers.set("Cache-Control", "no-cache");
      applyLearnerSecurityHeaders(headers);
    }
    return new Response(html, { status: response.status, statusText: response.statusText, headers });
  });

  return app;
}

export const app = createApp();

async function scheduled(_controller: ScheduledController, env: Env, context: ExecutionContext): Promise<void> {
  context.waitUntil(clearExpiredIssuedBatchCredentials(createDatabase(env.DB)).catch((error) => {
    console.error(JSON.stringify({ level: "error", job: "purge-expired-issuance", message: String(error) }));
  }));
}

export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>;
