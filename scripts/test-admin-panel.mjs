#!/usr/bin/env node
// M6.1 管理面板真实 Chromium 验收：静态产物 + 同源 API mock，覆盖角色权限、关键交互与深链接。
import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import http from "node:http";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "apps/web/dist/admin");
const adminBase = "/admin";
const port = 5194;
const origin = `http://127.0.0.1:${port}`;
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json",
  ".woff2": "font/woff2", ".png": "image/png", ".ico": "image/x-icon",
};

/** Classic pack uploaded through the admin raw-pack endpoint; sealed files never leave the server. */
async function readClassicDemoPack() {
  const base = resolve(root, "courses/classic-demo");
  const pack = {};
  async function walk(dir, prefix) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!prefix && entry.name === "sealed") continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(resolve(dir, entry.name), rel);
      else pack[rel] = await readFile(resolve(dir, entry.name), "utf8");
    }
  }
  await walk(base, "");
  return pack;
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, origin).pathname);
    if (pathname !== adminBase && !pathname.startsWith(`${adminBase}/`)) {
      res.writeHead(404).end(); return;
    }
    const appPath = pathname === adminBase ? "/" : pathname.slice(adminBase.length);
    const candidate = resolve(dist, `.${appPath}`);
    if (!candidate.startsWith(`${dist}/`) && candidate !== dist) {
      res.writeHead(403).end(); return;
    }
    let file = candidate;
    try {
      if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
    } catch {
      if (extname(pathname)) {
        res.writeHead(404).end(); return;
      }
      file = resolve(dist, "index.html");
    }
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": mime[extname(file)] ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-cache",
    }).end(body);
  } catch (error) {
    res.writeHead(500).end(String(error));
  }
});
await new Promise((done, reject) => {
  server.once("error", reject);
  server.listen(port, "127.0.0.1", done);
});

const admin = { id: "usr_admin", username: "admin", email: "admin@example.test", display_name: "管理员", role: "admin", status: "active", must_change_password: false };
const teacher = { id: "usr_teacher", username: "teacher", email: "teacher@example.test", display_name: "教研教师", role: "teacher", status: "active", must_change_password: false };
const student = { id: "usr_student", username: "student", email: "student@example.test", display_name: "学生", role: "student", status: "active", must_change_password: false };
const users = { admin, teacher, student };
const passwords = { admin: "admin-password-123", teacher: "teacher-password-123", student: "student-password-123" };
const instanceName = "CodeQuest 验收实例";
const state = {
  sessionRole: null,
  needsBootstrap: false,
  setupUrl: "/setup-target",
  accounts: [
    {
      id: "usr_admin", username: "admin", email: "admin@example.test", display_name: "管理员", role: "admin", status: "active",
      must_change_password: false, created_at: "2026-11-27T08:00:00.000Z", last_seen_at: "2026-11-27T08:00:00.000Z",
      password_updated_at: "2026-11-27T08:00:00.000Z", batch_id: null, batch_filename: null,
    },
    {
      id: "usr_alice", username: "alice", email: "alice@example.test", display_name: "Alice", role: "student", status: "active",
      must_change_password: true, created_at: "2026-11-27T08:00:00.000Z", last_seen_at: null,
      password_updated_at: "2026-11-27T08:00:00.000Z", batch_id: null, batch_filename: null,
    },
    {
      id: "usr_bob", username: "bob", email: null, display_name: "Bob", role: "student", status: "active",
      must_change_password: false, created_at: "2026-11-27T08:00:00.000Z", last_seen_at: null,
      password_updated_at: "2026-11-27T08:00:00.000Z", batch_id: null, batch_filename: null,
    },
    {
      id: "usr_teacher", username: "teacher", email: "teacher@example.test", display_name: "教研教师", role: "teacher", status: "active",
      must_change_password: false, created_at: "2026-11-27T08:00:00.000Z", last_seen_at: "2026-11-27T08:00:00.000Z",
      password_updated_at: "2026-11-27T08:00:00.000Z", batch_id: null, batch_filename: null,
    },
  ],
  batches: [], audits: [], courses: [{
    id: "crs_demo", slug: "demo", title: "演示课程", summary: "管理面板验收", langs: ["javascript"],
    difficulty: "beginner", entry: "classic/course.json", version: 1, bytes: 120, sha256: "a".repeat(64),
    enabled: true, visible_classes: null, created_at: "2026-11-27T08:00:00.000Z", updated_at: "2026-11-27T08:00:00.000Z",
  }],
  previewRequests: [], createRequests: [], accountPatches: [], passwordChanges: [], courseUploads: [], bulkClassRequests: [], accountListQueries: [],
  settings: {
    instance_name: instanceName, registration_enabled: false, maintenance_mode: false,
    download_link_ttl_hours: 24, editor_url: "/editor/", learner_url: "https://learn.example.test",
    smtp_host: "smtp.internal", smtp_port: 587, smtp_secure: "starttls", smtp_user: "smtp-user",
    smtp_password: "stored-smtp-secret", smtp_from: "CodeQuest <noreply@example.test>",
  },
  settingsLocks: {
    instance_name: null, registration_enabled: null, maintenance_mode: null, download_link_ttl_hours: null,
    editor_url: "EDITOR_URL", learner_url: null, smtp_host: "SMTP_HOST", smtp_port: null,
    smtp_secure: null, smtp_user: null, smtp_password: null, smtp_from: null,
  },
  settingsPatches: [], testMails: [],
};
const json = (body, status = 200, headers = {}) => ({ status, contentType: "application/json", body: JSON.stringify(body), headers });
const unauthorized = () => json({ error: { code: "UNAUTHENTICATED", message: "请先登录", request_id: "e2e" } }, 401);
const forbidden = () => json({ error: { code: "FORBIDDEN", message: "当前角色没有此操作权限", request_id: "e2e" } }, 403);
let requestCookie = "";
const sessionRole = () => state.sessionRole ?? (/cq_e2e=(admin|teacher|student)/.exec(requestCookie)?.[1] ?? null);
const currentUser = () => sessionRole() ? users[sessionRole()] : null;
const isAuthenticated = () => Boolean(currentUser());
const isStaff = () => currentUser()?.role === "admin" || currentUser()?.role === "teacher";
const isAdmin = () => currentUser()?.role === "admin";
const canManageAccount = (account) => isAdmin() || (currentUser()?.role === "teacher" && account.role === "student");
const visibleBatches = () => state.batches.filter((batch) => isAdmin() || batch.role === "student");
const batchView = (batch) => ({ ...batch, status: batch.downloaded_at ? "downloaded" : batch.revoked_at ? "revoked" : "pending" });
const audit = (action, targetType, targetId, metadata = {}) => {
  const actor = currentUser() ?? admin;
  state.audits.unshift({ id: `aud_${state.audits.length + 1}`, actor_id: actor.id, actor_username: actor.username, actor_email: actor.email, action, target_type: targetType, target_id: targetId, metadata, created_at: new Date().toISOString() });
};
const settingsView = () => {
  const { smtp_password, ...settings } = state.settings;
  return { settings, locks: state.settingsLocks, secrets: { smtpPasswordSet: Boolean(smtp_password) }, envNames: Object.values(state.settingsLocks).filter(Boolean) };
};

let browser;
try {
  const classicPack = await readClassicDemoPack();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? process.env.C2W_BROWSER ?? chromium.executablePath(),
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(String(error)));

  await context.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    requestCookie = req.headers().cookie ?? "";
    const authenticated = isAuthenticated();
    const body = () => { try { return req.postDataJSON(); } catch { return {}; } };
    let result;

    if (path === "/api/v1/auth/status") result = json({ needs_bootstrap: state.needsBootstrap, setup_url: state.setupUrl, registration_enabled: state.settings.registration_enabled });
    else if (path === "/api/v1/setup/status") result = json({ needs_setup: false, instance_name: instanceName });
    else if (path === "/api/v1/me" || path === "/api/v1/auth/me") result = authenticated ? json({ user: currentUser() }) : unauthorized();
    else if (path === "/api/v1/auth/login" && method === "POST") {
      const input = body();
      const identifier = String(input.identifier ?? "").trim().toLowerCase();
      const matched = Object.values(users).find((user) => user.username.toLowerCase() === identifier || user.email?.toLowerCase() === identifier);
      if (!matched || input.password !== passwords[matched.role]) result = json({ error: { code: "INVALID_CREDENTIALS", message: "用户名、邮箱或密码错误" } }, 401);
      else {
        state.sessionRole = matched.role;
        result = json({ user: matched, must_change_password: matched.must_change_password === true }, 200, { "set-cookie": `cq_e2e=${matched.role}; Path=/; HttpOnly; SameSite=Lax` });
      }
    } else if (path === "/api/v1/auth/logout" && method === "POST") {
      state.sessionRole = null;
      result = json({ ok: true }, 200, { "set-cookie": "cq_e2e=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax" });
    } else if (path === "/api/v1/auth/password" && method === "POST") {
      if (!authenticated) result = unauthorized();
      else {
        const input = body();
        const role = currentUser().role;
        if (input.current_password !== passwords[role]) {
          result = json({ error: { code: "CURRENT_PASSWORD_INCORRECT", message: "当前密码不正确", request_id: "e2e" } }, 401);
        } else if (String(input.new_password ?? "").length < 10 || input.new_password === input.current_password) {
          result = json({ error: { code: "INVALID_ARGUMENT", message: "新密码不合法", request_id: "e2e" } }, 400);
        } else {
          passwords[role] = input.new_password;
          state.passwordChanges.push({ role, current_password: input.current_password, new_password: input.new_password });
          const actor = currentUser();
          if (actor) {
            actor.must_change_password = false;
            const account = state.accounts.find((item) => item.id === actor.id);
            if (account) account.must_change_password = false;
            audit("password_changed", "user", actor.id);
          }
          state.sessionRole = null;
          result = json({ ok: true, reauth_required: true }, 200, { "set-cookie": "cq_e2e=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax" });
        }
      }
    } else if (path === "/api/v1/admin/settings") {
      if (!authenticated) result = unauthorized();
      else if (!isAdmin()) result = forbidden();
      else if (method === "GET") result = json(settingsView());
      else if (method === "PUT") {
        const patch = body();
        const fields = Object.keys(patch).filter((key) => !state.settingsLocks[key] && state.settings[key] !== patch[key] && !(key === "smtp_password" && !patch[key]));
        for (const key of fields) state.settings[key] = patch[key];
        state.settingsPatches.push(patch);
        audit("settings_updated", "settings", null, { fields });
        result = json(settingsView());
      } else result = json({ error: { code: "NOT_FOUND" } }, 404);
    } else if (path === "/api/v1/admin/settings/test-mail" && method === "POST") {
      if (!authenticated) result = unauthorized();
      else if (!isAdmin()) result = forbidden();
      else if (!state.settings.smtp_host || !state.settings.smtp_from) result = json({ error: { code: "SMTP_CONFIGURATION", message: "SMTP not configured" } }, 400);
      else {
        state.testMails.push({ to: currentUser().email });
        result = json({ ok: true });
      }
    } else if (path === "/api/v1/admin/config") result = !authenticated ? unauthorized() : !isStaff() ? forbidden() : json({ instance_name: state.settings.instance_name, editor_url: state.settings.editor_url, learner_url: state.settings.learner_url, download_link_ttl_hours: state.settings.download_link_ttl_hours });
    else if (path === "/api/v1/admin/overview") {
      if (!authenticated) result = unauthorized();
      else if (!isStaff()) result = forbidden();
      else {
        const stats = (role) => {
          const accounts = state.accounts.filter((account) => account.role === role);
          return {
            total: accounts.length,
            active: accounts.filter((account) => account.status === "active").length,
            disabled: accounts.filter((account) => account.status === "disabled").length,
            password_change_required: accounts.filter((account) => account.must_change_password).length,
          };
        };
        result = json({
          accounts: stats("student"),
          teachers: stats("teacher"),
          courses: { total: state.courses.length, enabled: state.courses.filter((c) => c.enabled).length },
          batches: {
            pending: visibleBatches().filter((b) => !b.downloaded_at && !b.revoked_at).length,
            downloaded: visibleBatches().filter((b) => b.downloaded_at).length,
            expired: 0,
            revoked: visibleBatches().filter((b) => b.revoked_at).length,
          },
          recent_batches: visibleBatches().slice(0, 5).map(batchView),
          recent_audit: isAdmin() ? state.audits.slice(0, 5) : [],
        });
      }
    } else if (path === "/api/v1/admin/accounts/batch/preview" && method === "POST") {
      if (!authenticated) result = unauthorized();
      else if (!isStaff()) result = forbidden();
      else {
        const input = body();
        const role = input.role ?? "student";
        state.previewRequests.push(input);
        if (!["student", "teacher"].includes(role) || (currentUser().role === "teacher" && role !== "student")) result = forbidden();
        else {
          const lines = input.csv.trim().split(/\r?\n/).filter((line) => line && !line.startsWith("username,"));
          const rows = lines.map((line) => {
            const [username, email, displayName, password, className] = line.split(",");
            return {
              username,
              email: email || null,
              display_name: displayName || username,
              class_name: className || null,
              password_mode: password ? "specified" : "generated",
            };
          });
          const specifiedCount = rows.filter((row) => row.password_mode === "specified").length;
          result = json({ filename: input.filename || "codequest-accounts.csv", count: rows.length, generated_count: rows.length - specifiedCount, specified_count: specifiedCount, rows, conflicts: [] });
        }
      }
    } else if (path === "/api/v1/admin/accounts/batch" && method === "POST") {
      if (!authenticated) result = unauthorized();
      else if (!isStaff()) result = forbidden();
      else {
        const input = body();
        const role = input.role ?? "student";
        state.createRequests.push(input);
        if (!["student", "teacher"].includes(role) || (currentUser().role === "teacher" && role !== "student")) result = forbidden();
        else {
          const count = input.csv.trim().split(/\r?\n/).filter((line) => line && !line.startsWith("username,")).length;
          const batch = { id: `bat_e2e_${state.batches.length + 1}`, role, filename: input.filename || "codequest-accounts.csv", count, expires_at: "2026-11-28T08:00:00.000Z", downloaded_at: null, revoked_at: null, created_at: new Date().toISOString() };
          state.batches.unshift(batch);
          audit("batch_created", "issued_batch", batch.id, { count: batch.count, role });
          result = json({ batch: batchView(batch), download_url: "/api/v1/admin/accounts/download/e2e-one-time-token" }, 201);
        }
      }
    } else if (path === "/api/v1/admin/accounts/batches") {
      const batches = visibleBatches();
      result = !authenticated ? unauthorized() : !isStaff() ? forbidden() : json({ batches: batches.map(batchView), total: batches.length, limit: 20, offset: 0 });
    } else if (path.startsWith("/api/v1/admin/accounts/download/")) {
      const batch = state.batches.find((item) => !item.downloaded_at && !item.revoked_at);
      if (!batch) result = json({ error: { code: "LINK_EXPIRED", message: "发放链接无效或已被使用" } }, 404);
      else {
        batch.downloaded_at = new Date().toISOString();
        result = { status: 200, contentType: "text/csv; charset=utf-8", body: "username,email,display_name,password,class_name\nalice,alice@example.test,Alice,Cq!generated-password-123,\nbob,,Bob,Cq!generated-password-456,\n", headers: { "Content-Disposition": `attachment; filename="${batch.filename}"`, "Cache-Control": "no-store" } };
      }
    } else if (path === "/api/v1/admin/accounts") {
      if (!authenticated) result = unauthorized();
      else if (!isStaff()) result = forbidden();
      else {
        const query = (url.searchParams.get("query") ?? "").toLowerCase();
        const requestedRole = url.searchParams.get("role");
        const requestedLimit = Number(url.searchParams.get("limit") ?? 20);
        const requestedOffset = Number(url.searchParams.get("offset") ?? 0);
        state.accountListQueries.push({ query, role: requestedRole, limit: requestedLimit, offset: requestedOffset });
        if (currentUser().role === "teacher" && requestedRole && requestedRole !== "student") result = forbidden();
        else {
          const role = currentUser().role === "teacher" ? "student" : requestedRole;
          const status = url.searchParams.get("status");
          const passwordState = url.searchParams.get("password_state");
          const scopedAccounts = currentUser().role === "teacher"
            ? state.accounts.filter((account) => account.role === "student")
            : state.accounts;
          const accounts = scopedAccounts.filter((a) => (!role || a.role === role) && (!query || `${a.username} ${a.email ?? ""} ${a.display_name ?? ""}`.toLowerCase().includes(query)) && (!status || a.status === status) && (!passwordState || (passwordState === "required" ? a.must_change_password : !a.must_change_password)));
          result = json({
            accounts: accounts.slice(requestedOffset, requestedOffset + requestedLimit),
            total: accounts.length,
            limit: requestedLimit,
            offset: requestedOffset,
          });
        }
      }
    } else if (path === "/api/v1/admin/accounts/bulk" && method === "PATCH") {
      if (!authenticated) result = unauthorized();
      else if (!isStaff()) result = forbidden();
      else {
        const input = body();
        const ids = [...new Set(input.ids ?? [])];
        const selected = state.accounts.filter((account) => ids.includes(account.id));
        if (selected.length !== ids.length || selected.some((account) => account.role !== "student" || !canManageAccount(account))) {
          result = json({ error: { code: "BULK_CLASS_SELECTION_INVALID", message: "只能批量修改学生账号", request_id: "e2e" } }, 400);
        } else {
          const className = input.class_name || null;
          for (const account of selected) account.class_name = className;
          state.bulkClassRequests.push({ ids, class_name: className });
          audit("account_class_bulk_updated", "user", null, { ids, class_name: className, count: selected.length });
          result = json({ updated: selected.length, class_name: className });
        }
      }
    } else if (/^\/api\/v1\/admin\/accounts\/[^/]+\/password-reset$/.test(path) && method === "POST") {
      if (!authenticated) result = unauthorized();
      else if (!isStaff()) result = forbidden();
      else {
        const id = path.split("/")[5];
        const account = state.accounts.find((item) => item.id === id);
        if (id === currentUser().id) result = json({ error: { code: "CANNOT_RESET_OWN_PASSWORD", message: "不能重置自己的密码，请使用个人资料自主改密", request_id: "e2e" } }, 403);
        else if (!account) result = json({ error: { code: "NOT_FOUND", message: "账号不存在" } }, 404);
        else if (!canManageAccount(account)) result = forbidden();
        else {
          account.must_change_password = true;
          audit("password_reset", "user", id);
          result = json({ temporary_password: "Cq!reset-password-123", must_change_password: true });
        }
      }
    } else if (/^\/api\/v1\/admin\/accounts\/[^/]+$/.test(path) && method === "PATCH") {
      if (!authenticated) result = unauthorized();
      else if (!isStaff()) result = forbidden();
      else {
        const id = path.split("/")[5];
        const account = state.accounts.find((item) => item.id === id);
        const patch = body();
        if (!account) result = json({ error: { code: "NOT_FOUND", message: "账号不存在" } }, 404);
        else if (!canManageAccount(account) || (currentUser().role === "teacher" && patch.role === "teacher")) result = forbidden();
        else {
          Object.assign(account, patch);
          state.accountPatches.push({ actor: currentUser().role, id, patch });
          audit("account_updated", "user", id, patch);
          result = json({ account });
        }
      }
    } else if (path === "/api/v1/admin/courses" && method === "POST") {
      if (!authenticated) result = unauthorized();
      else if (!isStaff()) result = forbidden();
      else {
        const pack = body().pack;
        state.courseUploads.push(pack);
        const meta = JSON.parse(pack["classic/course.json"]);
        const course = { id: "crs_e2e", slug: meta.slug, title: meta.title, summary: meta.summary ?? "", langs: meta.langs ?? [], difficulty: meta.difficulty ?? "beginner", entry: "classic/course.json", version: 1, bytes: new TextEncoder().encode(JSON.stringify(pack)).length, sha256: "b".repeat(64), enabled: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
        state.courses.unshift(course);
        audit("course_published", "course", course.id, { slug: course.slug });
        result = json({ course }, 201);
      }
    } else if (path === "/api/v1/admin/classes") result = !authenticated ? unauthorized() : !isAdmin() ? forbidden() : json({ classes: ["高一（1）班", "高一（2）班"] });
    else if (path === "/api/v1/admin/courses") result = !authenticated ? unauthorized() : !isStaff() ? forbidden() : json({ courses: state.courses });
    else if (/^\/api\/v1\/admin\/courses\/[^/]+$/.test(path) && method === "PATCH") {
      if (!authenticated) result = unauthorized();
      else if (!isStaff()) result = forbidden();
      else {
        const course = state.courses.find((item) => item.id === path.split("/")[5]);
        const patch = body();
        if (patch.visible_classes !== undefined && !isAdmin()) result = forbidden();
        else {
          if (patch.enabled !== undefined) course.enabled = patch.enabled;
          if (patch.visible_classes !== undefined) course.visible_classes = patch.visible_classes;
          audit("course_updated", "course", course.id, patch);
          result = json({ course });
        }
      }
    } else if (path === "/api/v1/admin/audit") result = !authenticated ? unauthorized() : !isAdmin() ? forbidden() : json({ events: state.audits, total: state.audits.length, limit: 20, offset: 0 });
    else result = json({ error: { code: "NOT_FOUND", message: `unhandled ${method} ${path}` } }, 404);

    await route.fulfill(result);
  });

  await page.goto(`${origin}/admin/accounts`, { waitUntil: "networkidle" });
  const loginIdentifier = page.locator("#login-identifier");
  assert.equal(await loginIdentifier.getAttribute("type"), "text");
  assert.equal(await loginIdentifier.getAttribute("autocomplete"), "username");
  await loginIdentifier.fill(admin.username);
  await page.locator('input[type="password"]').fill("admin-password-123");
  await page.getByRole("button", { name: /登录/ }).click();
  await page.getByText("概览", { exact: true }).first().waitFor();
  const workspace = page.locator(".workspace-chip");
  await workspace.getByText(instanceName, { exact: true }).waitFor();
  assert.equal(await workspace.getByText("学习系统", { exact: true }).count(), 0);
  assert.equal(await workspace.getByText("在线", { exact: true }).count(), 0);
  await workspace.getByText("管理员", { exact: true }).waitFor();
  await page.waitForFunction(() => document.title === "账号管理 · CodeQuest · 管理面板");
  assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
  const languageToggle = page.getByTestId("language-switcher");
  assert.equal(await languageToggle.count(), 1);
  assert.equal(await languageToggle.getAttribute("aria-label"), "切换语言");
  assert.equal(await languageToggle.getAttribute("aria-haspopup"), "menu");
  assert.equal(await languageToggle.getAttribute("aria-expanded"), "false");
  assert.equal((await languageToggle.innerText()).trim(), "");
  assert.equal(await languageToggle.locator("svg.lucide-globe-2").count(), 1);
  assert.equal(await languageToggle.locator("svg").count(), 1);
  assert.equal(await page.locator(".language-current").count(), 0);
  assert.equal(await page.locator("svg.lucide-chevron-down").count(), 0);
  await page.screenshot({ path: "/tmp/opencode/codequest-admin-dashboard.png", fullPage: true });
  console.log("PASS 管理员用户名登录与鉴权门禁");
  console.log("PASS 工作区显示真实实例名且不展示硬编码在线状态");

  // 深色模式：首帧前脚本跟随系统、显式切换持久化、data-theme 与切换回浅色。
  const themeToggle = page.getByTestId("theme-toggle");
  assert.equal(await themeToggle.count(), 1);
  assert.equal(await page.locator(".topbar-actions .language-switcher + .theme-toggle").count(), 1, "主题按钮应紧邻语言切换");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  assert.equal(await themeToggle.getAttribute("aria-pressed"), "false");
  assert.equal(await themeToggle.getAttribute("aria-label"), "切换到深色模式");
  const systemDarkContext = await browser.newContext({ colorScheme: "dark", viewport: { width: 1024, height: 768 } });
  const systemDarkPage = await systemDarkContext.newPage();
  await systemDarkPage.goto(`${origin}/admin/`, { waitUntil: "domcontentloaded" });
  assert.equal(await systemDarkPage.locator("html").getAttribute("data-theme"), "dark", "无存储时应跟随系统深色偏好");
  assert.equal(await systemDarkPage.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "dark");
  await systemDarkContext.close();
  await themeToggle.click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  assert.equal(await themeToggle.getAttribute("aria-pressed"), "true");
  assert.equal(await themeToggle.getAttribute("aria-label"), "切换到浅色模式");
  assert.equal(await page.evaluate(() => localStorage.getItem("codequest-theme")), "dark");
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(15, 18, 32)");
  const darkContrast = await page.evaluate(() => {
    const channels = (value) => value.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
    const luminance = (value) => {
      const [red, green, blue] = channels(value).map((channel) => {
        const channelRatio = channel / 255;
        return channelRatio <= 0.03928 ? channelRatio / 12.92 : ((channelRatio + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const contrast = (foreground, background) => {
      const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
      return (lighter + 0.05) / (darker + 0.05);
    };
    const body = getComputedStyle(document.body);
    const muted = getComputedStyle(document.querySelector(".panel-heading p") ?? document.body);
    const field = document.createElement("input");
    field.className = "field";
    field.disabled = true;
    document.body.appendChild(field);
    const disabled = getComputedStyle(field);
    const panel = getComputedStyle(document.querySelector(".panel"));
    const result = {
      bodyText: contrast(body.color, body.backgroundColor),
      mutedText: contrast(muted.color, body.backgroundColor),
      disabledText: contrast(disabled.color, disabled.backgroundColor),
      panelBorder: panel.borderTopColor,
      panelBorderWidth: panel.borderTopWidth,
      panelBackground: panel.backgroundColor,
    };
    field.remove();
    return result;
  });
  assert.ok(darkContrast.bodyText >= 4.5, `深色正文对比度不足：${darkContrast.bodyText.toFixed(2)}`);
  assert.ok(darkContrast.mutedText >= 4.5, `深色辅助文本对比度不足：${darkContrast.mutedText.toFixed(2)}`);
  assert.ok(darkContrast.disabledText >= 4.5, `深色禁用态对比度不足：${darkContrast.disabledText.toFixed(2)}`);
  assert.notEqual(darkContrast.panelBorder, "rgba(0, 0, 0, 0)");
  assert.notEqual(darkContrast.panelBorderWidth, "0px");
  assert.notEqual(darkContrast.panelBorder, darkContrast.panelBackground);
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), "#0f1220");
  await page.screenshot({ path: "/tmp/opencode/codequest-admin-dark.png", fullPage: true });
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark", "刷新后应保留深色选择");
  assert.equal(await page.getByTestId("theme-toggle").getAttribute("aria-pressed"), "true");
  await page.getByTestId("theme-toggle").click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  assert.equal(await page.evaluate(() => localStorage.getItem("codequest-theme")), "light");
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light", "切回浅色后刷新仍为浅色");
  assert.equal(await page.getByTestId("theme-toggle").getAttribute("aria-pressed"), "false");
  console.log("PASS 深色模式跟随系统、显式切换持久化、data-theme 与切回浅色");

  // 桌面侧栏超长内容滚动到底部时，滚动容器和轨道保持深靛底。
  const sidebarScroll = await page.evaluate(() => {
    const sidebar = document.querySelector(".desktop-sidebar");
    const filler = document.createElement("div");
    filler.style.height = "1600px";
    filler.style.flex = "none";
    sidebar.appendChild(filler);
    sidebar.scrollTop = sidebar.scrollHeight;
    const result = {
      scrollTop: sidebar.scrollTop,
      background: getComputedStyle(sidebar).backgroundColor,
      scrollbarColor: getComputedStyle(sidebar).scrollbarColor,
    };
    filler.remove();
    return result;
  });
  assert.ok(sidebarScroll.scrollTop > 0, "桌面侧栏应可滚动");
  assert.equal(sidebarScroll.background, "rgb(21, 26, 45)");
  assert.match(sidebarScroll.scrollbarColor, /rgb\(21, 26, 45\)/);
  console.log("PASS 桌面侧栏滚动底部与轨道染色");

  // 未配置 EDITOR_URL 时仍提供同源编辑器入口；顶栏与侧栏均可打开，刷新 20 次保持稳定。
  const editorLink = page.locator(".topbar-actions a.editor-link");
  const sidebarEditorLink = page.getByTestId("sidebar-editor-link");
  await editorLink.waitFor();
  assert.equal(await editorLink.getAttribute("href"), "/editor/");
  assert.equal(await editorLink.getAttribute("target"), "_blank");
  assert.equal(await editorLink.getAttribute("rel"), "noreferrer");
  assert.equal(await sidebarEditorLink.getAttribute("href"), "/editor/");
  assert.equal(await page.locator(".editor-unavailable").count(), 0);
  assert.equal(await page.getByText("编辑器未配置", { exact: true }).count(), 0);
  await context.route(`${origin}/editor/**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: '<!doctype html><meta name="codequest-app" content="editor"><title>编辑器</title>',
    });
  });
  const [editorTab] = await Promise.all([context.waitForEvent("page"), editorLink.click()]);
  await editorTab.waitForLoadState("domcontentloaded");
  assert.equal(new URL(editorTab.url()).pathname, "/editor/");
  assert.match(await editorTab.content(), /name="codequest-app" content="editor"/);
  await editorTab.close();
  for (let refresh = 1; refresh <= 20; refresh += 1) {
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await editorLink.getAttribute("href"), "/editor/", `第 ${refresh} 次刷新顶栏编辑器入口`);
    assert.equal(await sidebarEditorLink.count(), 1, `第 ${refresh} 次刷新侧栏编辑器入口`);
    assert.equal(await page.locator(".editor-unavailable").count(), 0, `第 ${refresh} 次刷新不应显示编辑器未配置`);
  }
  console.log("PASS 同源编辑器入口与刷新 20 次稳定性");

  await page.locator(".topbar-profile").click();
  const profileDialog = page.getByRole("dialog");
  await profileDialog.getByRole("heading", { name: "用户信息", exact: true }).waitFor();
  await profileDialog.getByRole("heading", { name: "修改密码", exact: true }).waitFor();
  await profileDialog.locator("#profile-current-password").fill("wrong-password-123");
  await profileDialog.locator("#profile-new-password").fill("admin-ready-password-123");
  await profileDialog.locator("#profile-confirm-password").fill("admin-ready-password-123");
  await profileDialog.getByRole("button", { name: "更新密码", exact: true }).click();
  await profileDialog.getByText("当前密码不正确。", { exact: true }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "欢迎回来", exact: true }).count(), 0);
  await profileDialog.locator("#profile-current-password").fill("admin-password-123");
  await profileDialog.locator("#profile-confirm-password").fill("different-password-123");
  await profileDialog.getByRole("button", { name: "更新密码", exact: true }).click();
  await profileDialog.getByText("两次输入的新密码不一致。", { exact: true }).waitFor();
  await profileDialog.locator("#profile-confirm-password").fill("admin-ready-password-123");
  await profileDialog.getByRole("button", { name: "更新密码", exact: true }).click();
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  assert.equal(state.passwordChanges.at(-1)?.role, "admin");
  assert.equal(state.passwordChanges.at(-1)?.new_password, "admin-ready-password-123");
  assert.equal(passwords.admin, "admin-ready-password-123");
  await page.getByText("密码已更新，请使用新密码重新登录。", { exact: true }).waitFor();
  await page.locator("#login-identifier").fill(admin.username);
  await page.locator('input[type="password"]').fill("admin-ready-password-123");
  await page.getByRole("button", { name: /登录/ }).click();
  await page.getByText("概览", { exact: true }).first().waitFor();
  console.log("PASS 管理员个人资料自助改密、确认校验、会话失效与重新登录");

  await page.getByText("系统设置", { exact: true }).first().click();
  await page.getByRole("heading", { name: "系统设置", exact: true }).waitFor();
  assert.equal(await page.locator("#settings-smtp-host").isDisabled(), true, "env 锁定的 SMTP_HOST 应禁用");
  assert.equal(await page.locator("#settings-editor-url").isDisabled(), true, "env 锁定的 EDITOR_URL 应禁用");
  await page.getByText("来自环境变量 SMTP_HOST · 已锁定", { exact: true }).waitFor();
  const smtpPassword = page.locator("#settings-smtp-password");
  const secretWarning = page.locator(".settings-secret-warning");
  assert.equal(await smtpPassword.inputValue(), "", "已保存密钥不得回显");
  assert.equal(await page.content().then((html) => html.includes("stored-smtp-secret")), false);
  await secretWarning.waitFor();
  assert.equal(await secretWarning.count(), 1, "已保存且未锁定的 SMTP 密码应显示一条警告");
  assert.equal(await secretWarning.innerText(), "建议通过环境变量 SMTP_PASS 配置；面板保存会以明文存入 D1");
  assert.equal(await smtpPassword.getAttribute("aria-describedby"), "settings-smtp-password-secret-warning");
  assert.equal(await page.getByText("来自环境变量 SMTP_PASS · 已锁定", { exact: true }).count(), 0);
  console.log("PASS SMTP 密码已保存且未锁定时显示环境变量与明文存储警告");

  const reloadSettings = async () => {
    const responsePromise = page.waitForResponse((response) =>
      response.url().endsWith("/api/v1/admin/settings") && response.request().method() === "GET");
    await page.getByRole("button", { name: "刷新", exact: true }).click();
    assert.equal((await responsePromise).ok(), true);
    await smtpPassword.waitFor();
  };
  state.settingsLocks.smtp_password = "SMTP_PASS";
  await reloadSettings();
  await page.getByText("来自环境变量 SMTP_PASS · 已锁定", { exact: true }).waitFor();
  assert.equal(await smtpPassword.isDisabled(), true, "env 锁定的 SMTP 密码应禁用");
  assert.equal(await secretWarning.count(), 0, "env 锁定时不得显示明文存储警告");
  await page.getByText("已设置", { exact: true }).waitFor();
  console.log("PASS SMTP_PASS 锁定时仅保留锁定徽标与已设置状态");

  state.settingsLocks.smtp_password = null;
  state.settings.smtp_password = "";
  await reloadSettings();
  assert.equal(await secretWarning.count(), 0, "从未保存且输入为空时不显示警告");
  await smtpPassword.fill("temporary-smtp-secret");
  await secretWarning.waitFor();
  assert.equal(await secretWarning.count(), 1, "输入密码后应立即显示警告");
  await smtpPassword.fill("");
  await secretWarning.waitFor({ state: "hidden" });
  assert.equal(await secretWarning.count(), 0, "清空且从未保存后应立即隐藏警告");
  console.log("PASS SMTP 密码警告随输入立即出现、清空后立即消失");

  state.settings.smtp_password = "stored-smtp-secret";
  await reloadSettings();
  await secretWarning.waitFor();
  const secretWarningContrast = () => secretWarning.evaluate((warning) => {
    const luminance = (color) => {
      const [red, green, blue] = color.match(/[\d.]+/g).slice(0, 3).map((channel) => {
        const ratio = Number(channel) / 255;
        return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const foreground = luminance(getComputedStyle(warning).color);
    const background = luminance(getComputedStyle(warning.closest(".settings-section")).backgroundColor);
    const [lighter, darker] = [foreground, background].sort((a, b) => b - a);
    return (lighter + 0.05) / (darker + 0.05);
  });
  const lightSecretContrast = await secretWarningContrast();
  assert.ok(lightSecretContrast >= 4.5, `浅色密钥警告对比度不足：${lightSecretContrast.toFixed(2)}`);
  await themeToggle.click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  const darkSecretContrast = await secretWarningContrast();
  assert.ok(darkSecretContrast >= 4.5, `深色密钥警告对比度不足：${darkSecretContrast.toFixed(2)}`);
  await page.screenshot({ path: "/tmp/opencode/codequest-admin-settings-dark.png", fullPage: true });
  console.log(`PASS 密钥警告对比度：浅色 ${lightSecretContrast.toFixed(2)}:1，深色 ${darkSecretContrast.toFixed(2)}:1`);
  await themeToggle.click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await page.locator("#settings-instance-name").fill("系统设置验收实例");
  await page.locator("#settings-download-ttl").fill("48");
  await page.locator("#settings-smtp-password").fill("replacement-smtp-secret");
  await page.getByRole("button", { name: "保存设置", exact: true }).click();
  await page.getByText("设置已保存。", { exact: true }).waitFor();
  assert.equal(await page.locator("#settings-smtp-password").inputValue(), "", "保存后 replacement 输入必须清空");
  assert.equal(state.settings.instance_name, "系统设置验收实例");
  assert.equal(state.settings.download_link_ttl_hours, 48);
  assert.equal(state.settings.smtp_password, "replacement-smtp-secret");
  assert.equal(Object.hasOwn(state.settingsPatches.at(-1), "smtp_host"), false, "前端不得提交 env 锁定字段");
  assert.equal(state.audits[0].action, "settings_updated");
  assert.deepEqual(state.audits[0].metadata, { fields: ["instance_name", "download_link_ttl_hours", "smtp_password"] });
  assert.equal(JSON.stringify(state.audits[0]).includes("replacement-smtp-secret"), false, "审计不得记录密钥值");
  await page.getByRole("button", { name: "发送测试邮件", exact: true }).click();
  await page.getByText("测试邮件发送成功。", { exact: true }).waitFor();
  assert.deepEqual(state.testMails.at(-1), { to: admin.email });
  await page.screenshot({ path: "/tmp/opencode/codequest-admin-settings.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const settingsOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(settingsOverflow <= 1, `系统设置移动端横向溢出 ${settingsOverflow}px`);
  await page.setViewportSize({ width: 1440, height: 1000 });
  console.log("PASS 系统设置锁定字段、密钥不回显、保存回显、测试邮件与移动端布局");

  await page.getByText("批量发号", { exact: true }).first().click();
  const csvInput = page.locator("textarea").first();
  // 中文 Windows Excel 默认导出 GBK；上传后应按 GB18030 回退解码，班级不能变乱码。
  const gbkCsv = Buffer.concat([
    Buffer.from("username,email,display_name,password,class_name\ncarol,carol@example.test,Carol,,", "utf8"),
    Buffer.from([0xb8, 0xdf, 0xd2, 0xbb, 0xa3, 0xa8, 0x31, 0xa3, 0xa9, 0xb0, 0xe0]),
    Buffer.from("\n", "utf8"),
  ]);
  await page.locator('input[type="file"]').setInputFiles({ name: "students-gbk.csv", mimeType: "text/csv", buffer: gbkCsv });
  await page.waitForFunction(() => document.querySelector("#batch-csv")?.value.includes("高一（1）班"));
  await page.getByRole("button", { name: /检查名单/ }).click();
  await page.getByText("高一（1）班", { exact: true }).first().waitFor();
  assert.match(state.previewRequests.at(-1)?.csv ?? "", /高一（1）班/);
  await page.getByRole("button", { name: /返回修改/ }).click();
  await csvInput.waitFor();
  await csvInput.fill("username,email,display_name,password\nalice,alice@example.test,Alice,\nbob,,Bob,\n");
  await page.getByRole("button", { name: /检查名单/ }).click();
  await page.getByText(/有效账号/).first().waitFor();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: /确认并创建账号/ }).click();
  await page.getByRole("heading", { name: /已创建 2 个学生账号/ }).waitFor();
  assert.equal(state.previewRequests.at(-1)?.role, "student");
  assert.equal(state.createRequests.at(-1)?.role, "student");
  await page.screenshot({ path: "/tmp/opencode/codequest-admin-issuance.png", fullPage: true });
  const downloadPromise = context.waitForEvent("download");
  await page.getByRole("link", { name: /打开并下载发放表/ }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  assert.ok(downloadPath);
  const csv = await readFile(downloadPath, "utf8");
  assert.match(csv, /^username,email,display_name,password,class_name/);
  assert.match(csv, /alice,alice@example\.test,Alice,/);
  assert.match(csv, /bob,,Bob,/);
  console.log("PASS CSV 预览、确认发号与一次性发放表下载");

  await page.getByText("账号管理", { exact: true }).first().click();
  await page.getByPlaceholder(/搜索用户名、邮箱或显示名称/).fill("alice");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByText("alice@example.test", { exact: true }).waitFor();
  const aliceRow = page.getByRole("row").filter({ hasText: "alice@example.test" });
  await aliceRow.getByRole("button", { name: "停用", exact: true }).click();
  const disableDialog = page.getByRole("dialog");
  await disableDialog.getByRole("button", { name: /确认停用|停用账号/ }).click();
  await aliceRow.getByText("已停用", { exact: true }).waitFor();
  await aliceRow.getByRole("button", { name: "重置密码", exact: true }).click();
  const resetDialog = page.getByRole("dialog");
  await resetDialog.getByRole("button", { name: "生成临时密码" }).click();
  const temporaryDialog = page.getByRole("dialog");
  await temporaryDialog.locator("#temporary-password").waitFor();
  assert.equal(await temporaryDialog.locator("#temporary-password").inputValue(), "Cq!reset-password-123");
  await temporaryDialog.getByRole("button", { name: "我已安全保存" }).click();
  console.log("PASS 账号搜索、停用与一次性临时密码展示");

  // 通用账号管理展示管理员本人，但本人仍不提供重置密码入口。
  await page.getByPlaceholder(/搜索用户名、邮箱或显示名称/).fill("");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByText("4 位账号", { exact: true }).waitFor();
  assert.equal(await page.getByRole("row").filter({ hasText: admin.email }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "重置密码", exact: true }).count(), 3);
  assert.match(await page.locator(".accounts-heading .badge").innerText(), /4 位账号/);
  for (const identifier of [admin.username, admin.email]) {
    await page.getByPlaceholder(/搜索用户名、邮箱或显示名称/).fill(identifier);
    const [searchResponse] = await Promise.all([
      page.waitForResponse((response) => response.url().includes("/api/v1/admin/accounts?") && response.request().method() === "GET"),
      page.getByRole("button", { name: "搜索", exact: true }).click(),
    ]);
    assert.equal(searchResponse.ok(), true);
    await page.locator(".accounts-heading .badge").filter({ hasText: "1 位账号" }).waitFor();
    await page.getByRole("row").filter({ hasText: admin.email }).waitFor();
    assert.equal(await page.getByRole("row").filter({ hasText: admin.email }).count(), 1);
    assert.equal(await page.getByRole("button", { name: "重置密码", exact: true }).count(), 0);
    assert.match(await page.locator(".accounts-heading .badge").innerText(), /1 位账号/);
  }
  const selfReset = await page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/admin/accounts/${id}/password-reset`, { method: "POST" });
    return { status: response.status, body: await response.json() };
  }, admin.id);
  assert.equal(selfReset.status, 403);
  assert.equal(selfReset.body.error.code, "CANNOT_RESET_OWN_PASSWORD");
  assert.equal(state.audits.some((event) => event.action === "account_password_reset" && event.target_id === admin.id), false);
  await page.getByPlaceholder(/搜索用户名、邮箱或显示名称/).fill("");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByText("4 位账号", { exact: true }).waitFor();
  console.log("PASS 通用账号列表、管理员搜索与自重置 403 防线");

  const pageSize = page.locator("#account-page-size");
  const pageSizeResponse = page.waitForResponse((response) => response.url().includes("/api/v1/admin/accounts?") && response.url().includes("limit=50"));
  await pageSize.selectOption("50");
  await pageSizeResponse;
  assert.equal(state.accountListQueries.at(-1)?.limit, 50);
  await page.getByPlaceholder(/搜索用户名、邮箱或显示名称/).fill("alice");
  const searchWithPageSize = page.waitForResponse((response) => response.url().includes("/api/v1/admin/accounts?") && response.url().includes("query=alice") && response.url().includes("limit=50"));
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await searchWithPageSize;
  await page.getByText("1 位账号", { exact: true }).waitFor();
  assert.deepEqual(
    { query: state.accountListQueries.at(-1)?.query, limit: state.accountListQueries.at(-1)?.limit },
    { query: "alice", limit: 50 },
  );
  await page.getByPlaceholder(/搜索用户名、邮箱或显示名称/).fill("");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByText("4 位账号", { exact: true }).waitFor();
  const resetPageSize = page.waitForResponse((response) => response.url().includes("/api/v1/admin/accounts?") && response.url().includes("limit=20"));
  await pageSize.selectOption("20");
  await resetPageSize;
  console.log("PASS 账号每页数量与搜索条件可组合使用");

  await page.getByTestId("accounts-select-all").check();
  await page.getByTestId("accounts-bulk-bar").waitFor();
  assert.match(await page.getByTestId("accounts-bulk-bar").innerText(), /已选择 2 名学生/);
  await page.getByTestId("accounts-bulk-class").click();
  const bulkDialog = page.getByRole("dialog");
  await bulkDialog.locator("#bulk-class-name").fill("高一（9）班");
  await bulkDialog.getByRole("button", { name: "保存班级", exact: true }).click();
  await page.getByText(/已更新 2 名学生的班级/).waitFor();
  assert.deepEqual(state.bulkClassRequests.at(-1), { ids: ["usr_alice", "usr_bob"], class_name: "高一（9）班" });
  await page.getByRole("row").filter({ hasText: "alice@example.test" }).getByText("高一（9）班", { exact: true }).waitFor();
  assert.equal(await page.getByTestId("accounts-bulk-bar").count(), 0, "批量更新后应清除选择");
  console.log("PASS 账号复选框、全选学生与批量更改班级");

  const bobRow = page.getByRole("row").filter({ hasText: "bob" });
  await bobRow.waitFor();
  await bobRow.getByText("未设置邮箱", { exact: true }).waitFor();
  await bobRow.getByRole("button", { name: "编辑账号", exact: true }).click();
  const bobEditDialog = page.getByRole("dialog");
  assert.equal(await bobEditDialog.locator("#account-username").inputValue(), "bob");
  assert.equal(await bobEditDialog.locator("#account-email").inputValue(), "");
  await bobEditDialog.locator("#account-username").fill("bob_updated");
  await bobEditDialog.getByRole("button", { name: "保存更改", exact: true }).click();
  await bobRow.getByText("bob_updated", { exact: true }).waitFor();
  assert.equal(state.accountPatches.at(-1)?.patch.username, "bob_updated");
  assert.equal(state.accountPatches.at(-1)?.patch.email, null);
  console.log("PASS 无邮箱账号显示与用户名编辑");

  await page.locator("#account-role-filter").selectOption("teacher");
  const teacherAccountRow = page.getByRole("row").filter({ hasText: "teacher@example.test" });
  await teacherAccountRow.waitFor();
  assert.equal(await page.getByRole("row").filter({ hasText: "alice@example.test" }).count(), 0);
  await page.locator("#account-role-filter").selectOption("admin");
  const adminAccountRow = page.getByRole("row").filter({ hasText: admin.email });
  await adminAccountRow.waitFor();
  assert.equal(await page.getByRole("row").filter({ hasText: "teacher@example.test" }).count(), 0);
  await page.locator("#account-role-filter").selectOption("");
  await teacherAccountRow.getByRole("button", { name: "编辑账号", exact: true }).click();
  const editDialog = page.getByRole("dialog");
  await editDialog.locator("#account-role").selectOption("student");
  await editDialog.getByRole("button", { name: "保存更改", exact: true }).click();
  await teacherAccountRow.getByText("学生", { exact: true }).waitFor();
  assert.equal(state.accountPatches.at(-1)?.patch.role, "student");
  await teacherAccountRow.getByRole("button", { name: "编辑账号", exact: true }).click();
  await page.getByRole("dialog").locator("#account-role").selectOption("teacher");
  await page.getByRole("dialog").getByRole("button", { name: "保存更改", exact: true }).click();
  await teacherAccountRow.getByText("教师", { exact: true }).waitFor();
  assert.equal(state.accountPatches.at(-1)?.patch.role, "teacher");
  console.log("PASS 管理员角色筛选与角色编辑");

  await page.getByText("课程管理", { exact: true }).first().click();
  await page.getByRole("heading", { name: "已上传课程", exact: true }).waitFor();
  await page.getByRole("row").filter({ hasText: "演示课程" }).waitFor();
  assert.ok(await page.getByRole("button", { name: "上传课程包", exact: true }).count() > 0);
  await page.getByRole("button", { name: "上传课程包", exact: true }).click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("button", { name: "粘贴 JSON", exact: true }).click();
  const packTextarea = page.locator("#course-pack-json");
  await packTextarea.fill(JSON.stringify(classicPack));
  await packTextarea.blur();
  const packSummary = page.locator(".pack-summary");
  await packSummary.waitFor();
  assert.match(await packSummary.innerText(), /第一行代码：JavaScript 四关挑战/);
  assert.match(await packSummary.innerText(), /classic-demo/);
  assert.match(await packSummary.innerText(), /v1\.0\.0/);
  await page.getByRole("button", { name: "校验并上传", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.getByText("第一行代码：JavaScript 四关挑战", { exact: true }).waitFor();
  const uploadedPack = state.courseUploads.at(-1);
  assert(uploadedPack?.["classic/course.json"], "上传请求必须携带 classic/course.json");
  assert(uploadedPack?.["classic/levels/l01_hello.json"], "上传请求必须携带 classic 关卡");
  assert.equal(uploadedPack?.["project.json"], undefined, "上传请求不得包含 RPGJS project.json");
  assert.equal(JSON.parse(uploadedPack["classic/course.json"]).slug, "classic-demo");
  console.log("PASS 课程页展示已上传课程、通过粘贴 classic 课程包上传并从 classic/course.json 解析元数据");

  assert.ok(await page.getByRole("link", { name: "审计记录", exact: true }).count() > 0);
  await page.getByText("审计记录", { exact: true }).first().click();
  await page.getByText("batch_created", { exact: true }).first().waitFor();
  await page.getByText("password_reset", { exact: true }).first().waitFor();
  console.log("PASS 管理审计记录");

  await languageToggle.click();
  const chineseLanguageMenu = page.getByRole("menu", { name: "语言", exact: true });
  await chineseLanguageMenu.waitFor();
  assert.equal(await languageToggle.getAttribute("aria-expanded"), "true");
  assert.ok(await languageToggle.getAttribute("aria-controls"));
  await page.getByRole("menuitemradio", { name: "English", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await page.waitForFunction(() => document.title === "Audit log · CodeQuest · Admin");
  assert.equal((await languageToggle.innerText()).trim(), "");
  assert.equal(await languageToggle.getAttribute("aria-label"), "Switch language");
  assert.equal(await page.locator(".language-current").count(), 0);
  assert.equal(await page.locator("svg.lucide-chevron-down").count(), 0);
  await page.getByRole("heading", { name: "Audit log", exact: true }).waitFor();
  await page.getByText("Create issuance batch", { exact: true }).first().waitFor();
  await page.getByText("Reset temporary password", { exact: true }).first().waitFor();
  await page.getByRole("link", { name: "Account management", exact: true }).click();
  await page.getByRole("heading", { name: "Account management", exact: true }).waitFor();
  await page.getByPlaceholder("Search username, email, or display name").waitFor();
  const englishAliceRow = page.getByRole("row").filter({ hasText: "alice@example.test" });
  const expectedEnglishDate = await page.evaluate(() => new Intl.DateTimeFormat("en", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date("2026-11-27T08:00:00.000Z")));
  assert.ok((await englishAliceRow.innerText()).includes(expectedEnglishDate), "账号日期应使用英文格式");
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Account management", exact: true }).waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"), "en", "刷新后应保留已保存的语言");
  await page.locator('.sidebar-nav a[href="/batches"]').click();
  await page.getByRole("heading", { name: "Batch account issuance", exact: true }).waitFor();
  await page.getByRole("button", { name: "Download template", exact: true }).waitFor();
  await page.getByText("CSV content", { exact: true }).waitFor();
  await languageToggle.click();
  await page.getByRole("menu", { name: "Language", exact: true }).waitFor();
  await page.getByRole("menuitemradio", { name: "中文", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
  await page.waitForFunction(() => document.title === "批量发号 · CodeQuest · 管理面板");
  await page.getByRole("heading", { name: "批量发放账号", exact: true }).waitFor();
  await page.getByRole("button", { name: "下载模板", exact: true }).waitFor();
  await languageToggle.focus();
  await page.keyboard.press("ArrowDown");
  await page.getByRole("menu", { name: "语言", exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
  await page.keyboard.press("ArrowDown");
  assert.equal((await page.evaluate(() => document.activeElement?.textContent?.trim())), "中文");
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("menu", { name: "语言", exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-language-toggle")), true);
  await languageToggle.click();
  await page.getByRole("menu", { name: "语言", exact: true }).waitFor();
  await page.getByRole("heading", { name: "批量发放账号", exact: true }).click();
  assert.equal(await page.getByRole("menu", { name: "语言", exact: true }).count(), 0);
  console.log("PASS 单图标语言切换、导航/账号/发号/审计文案、日期、持久化与键盘交互");

  await page.goto(`${origin}/admin/courses`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "已上传课程", exact: true }).waitFor();
  await page.goto(`${origin}/admin/courses/`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "已上传课程", exact: true }).waitFor();
  const storedKeys = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]);
  assert.ok(!storedKeys.some((key) => /password|token|session/i.test(key)), `敏感信息落盘: ${storedKeys.join(",")}`);
  assert.equal(await page.evaluate(() => document.cookie.includes("e2e-one-time-token")), false);
  assert.deepEqual(browserErrors, []);
  console.log("PASS SPA 深链接、无敏感信息落盘、无浏览器运行时错误");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "打开导航菜单" }).click();
  const drawer = page.getByRole("dialog");
  const drawerScroll = await page.evaluate(() => {
    const scroller = document.querySelector(".drawer .modal-body");
    const content = document.querySelector(".mobile-sidebar-content");
    const filler = document.createElement("div");
    filler.style.height = "1600px";
    filler.style.flex = "none";
    content.appendChild(filler);
    scroller.scrollTop = scroller.scrollHeight;
    const rect = scroller.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + 20, Math.min(rect.bottom - 4, window.innerHeight - 4));
    const result = {
      scrollTop: scroller.scrollTop,
      background: getComputedStyle(scroller).backgroundColor,
      contentBackground: getComputedStyle(content).backgroundColor,
      overscroll: getComputedStyle(scroller).overscrollBehavior,
      hitInsideDrawer: Boolean(hit?.closest(".drawer")),
      hitTag: hit ? `${hit.tagName}.${hit.className}` : "null",
      drawerHeight: document.querySelector(".drawer").getBoundingClientRect().height,
      viewportHeight: window.innerHeight,
    };
    filler.remove();
    return result;
  });
  assert.ok(drawerScroll.scrollTop > 0, "抽屉滚动容器应可滚动");
  assert.equal(drawerScroll.background, "rgb(21, 26, 45)", "抽屉滚动容器背景应始终为深靛色");
  assert.equal(drawerScroll.contentBackground, "rgb(21, 26, 45)", "抽屉内容背景应始终为深靛色");
  assert.equal(drawerScroll.overscroll, "contain");
  assert.equal(drawerScroll.hitInsideDrawer, true, `滚动到底部时最下层仍应是抽屉：${drawerScroll.hitTag}`);
  assert.ok(Math.abs(drawerScroll.drawerHeight - drawerScroll.viewportHeight) <= 1, "抽屉应使用可视视口高度");
  await drawer.getByRole("link", { name: /账号管理/ }).click();
  await page.getByRole("heading", { name: "账号管理", exact: true }).waitFor();
  assert.equal(await page.getByTestId("language-switcher").isVisible(), true);
  await page.getByTestId("language-switcher").click();
  await page.getByRole("menu", { name: "语言", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("menu", { name: "语言", exact: true }).count(), 0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `移动端横向溢出 ${overflow}px`);
  await page.screenshot({ path: "/tmp/opencode/codequest-admin-mobile.png", fullPage: true });
  console.log("PASS 移动端抽屉导航与无横向溢出");

  await page.getByRole("button", { name: "退出登录", exact: true }).last().click();
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  await page.goto(`${origin}/admin/audit`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  console.log("PASS 登出与未登录深链接门禁");

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/admin/audit`, { waitUntil: "networkidle" });
  await page.locator("#login-identifier").fill(teacher.email);
  await page.locator('input[type="password"]').fill(passwords.teacher);
  await page.getByRole("button", { name: /登录/ }).click();
  await page.getByRole("heading", { name: "欢迎回来，教师", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/admin/overview");
  await page.locator(".workspace-chip").getByText("教师", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: "审计记录", exact: true }).count(), 0);
  assert.equal(await page.getByText("最近审计", { exact: true }).count(), 0);
  const teacherAudit = await page.evaluate(async () => (await fetch("/api/v1/admin/audit")).status);
  assert.equal(teacherAudit, 403);
  const teacherConfig = await page.evaluate(async () => (await fetch("/api/v1/admin/config")).status);
  assert.equal(teacherConfig, 200);
  await page.goto(`${origin}/admin/settings`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "欢迎回来，教师", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/admin/overview");
  assert.equal(await page.getByRole("link", { name: "系统设置", exact: true }).count(), 0);
  assert.equal(await page.evaluate(async () => (await fetch("/api/v1/admin/settings")).status), 403);
  const teacherManageTeacher = await page.evaluate(async (id) => (await fetch(`/api/v1/admin/accounts/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ display_name: "越权修改", role: "student" }),
  })).status, teacher.id);
  assert.equal(teacherManageTeacher, 403);
  console.log("PASS 教师邮箱登录、审计深链接重定向与审计接口拒绝");

  await page.getByRole("link", { name: "账号管理", exact: true }).click();
  await page.locator("#account-role-filter").waitFor();
  assert.equal(await page.locator("#account-role-filter").isDisabled(), true);
  assert.equal(await page.locator("#account-role-filter").inputValue(), "student");
  const teacherBobRow = page.getByRole("row").filter({ hasText: "bob_updated" });
  await teacherBobRow.waitFor();
  assert.equal(await page.getByRole("row").filter({ hasText: teacher.email }).count(), 0);
  await teacherBobRow.getByRole("button", { name: "编辑账号", exact: true }).click();
  const teacherEditDialog = page.getByRole("dialog");
  await teacherEditDialog.locator("#account-username").waitFor();
  assert.equal(await teacherEditDialog.locator("#account-email").inputValue(), "");
  assert.equal(await teacherEditDialog.locator("#account-role").count(), 0);
  await teacherEditDialog.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("link", { name: "课程管理", exact: true }).click();
  await page.getByRole("heading", { name: "课程管理", exact: true }).waitFor();
  await page.getByText("批量发号", { exact: true }).first().click();
  assert.equal(await page.locator("#batch-role").isDisabled(), true);
  assert.equal(await page.locator("#batch-role").inputValue(), "student");
  await page.locator("#batch-csv").fill("username,email,display_name,password\nteacher-created,teacher-created@example.test,Teacher Created,\n");
  await page.getByRole("button", { name: /检查名单/ }).click();
  await page.getByText(/有效账号/).first().waitFor();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: /确认并创建账号/ }).click();
  await page.getByRole("heading", { name: /已创建 1 个学生账号/ }).waitFor();
  assert.equal(state.previewRequests.at(-1)?.role, "student");
  assert.equal(state.createRequests.at(-1)?.role, "student");
  const teacherBatchRole = await page.evaluate(async () => (await fetch("/api/v1/admin/accounts/batch/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ csv: "username,email,display_name,password\nblocked,blocked@example.test,Blocked,\n", role: "teacher" }),
  })).status);
  assert.equal(teacherBatchRole, 403);
  console.log("PASS 教师仅可查看和管理学生、课程与学生发号");

  await page.getByRole("button", { name: "退出登录", exact: true }).last().click();
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  await page.goto(`${origin}/admin/overview`, { waitUntil: "networkidle" });
  await page.locator("#login-identifier").fill(student.username);
  await page.locator('input[type="password"]').fill(passwords.student);
  await page.getByRole("button", { name: /登录/ }).click();
  await page.getByRole("heading", { name: "学生账号不能访问管理面板", exact: true }).waitFor();
  await page.getByText("学生账号仅用于学习端", { exact: false }).waitFor();
  assert.equal(await page.getByRole("link", { name: "账号管理", exact: true }).count(), 0);
  const studentConfig = await page.evaluate(async () => (await fetch("/api/v1/admin/config")).status);
  assert.equal(studentConfig, 403);
  await page.getByRole("button", { name: "退出当前账号", exact: true }).click();
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  assert.deepEqual(browserErrors, []);
  console.log("PASS 学生用户名登录进入禁止页且管理接口拒绝");

  // 单管理员实例：临时密码强制改密 -> 账号页自助入口 -> 再次自助改密 -> 重新登录。
  const soloReadyPassword = "solo-admin-ready-123";
  const soloFinalPassword = "solo-admin-final-123";
  state.needsBootstrap = false;
  state.sessionRole = null;
  const auditsBeforeSolo = state.audits.filter((event) => event.action === "password_changed").length;
  admin.must_change_password = true;
  passwords.admin = "solo-temp-password-456";
  state.accounts = [{
    id: admin.id, username: admin.username, email: admin.email, display_name: admin.display_name,
    role: "admin", status: "active", must_change_password: true,
    created_at: "2026-11-27T08:00:00.000Z", last_seen_at: "2026-11-27T08:00:00.000Z",
    password_updated_at: "2026-11-27T08:00:00.000Z", batch_id: null, batch_filename: null,
  }];
  await context.clearCookies();
  await page.goto(`${origin}/admin/overview`, { waitUntil: "networkidle" });
  await page.locator("#login-identifier").fill(admin.username);
  await page.locator("#login-password").fill(passwords.admin);
  await page.getByRole("button", { name: /登录/ }).click();
  await page.getByRole("heading", { name: "请先更新密码", exact: true }).waitFor();
  const changesBeforeForced = state.passwordChanges.length;
  await page.locator("#current-password").fill(passwords.admin);
  await page.locator("#new-password").fill(soloReadyPassword);
  await page.locator("#confirm-password").fill("different-password-123");
  await page.getByRole("button", { name: "更新密码", exact: true }).click();
  await page.getByText("两次输入的新密码不一致。", { exact: true }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "请先更新密码", exact: true }).count(), 1);
  assert.equal(state.passwordChanges.length, changesBeforeForced);
  await page.locator("#confirm-password").fill(soloReadyPassword);
  await page.getByRole("button", { name: "更新密码", exact: true }).click();
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  assert.equal(state.passwordChanges.at(-1)?.new_password, soloReadyPassword);
  await page.locator("#login-identifier").fill(admin.username);
  await page.locator("#login-password").fill(soloReadyPassword);
  await page.getByRole("button", { name: /登录/ }).click();
  await page.getByText("概览", { exact: true }).first().waitFor();

  await page.getByRole("link", { name: "账号管理", exact: true }).click();
  await page.getByRole("heading", { name: "账号管理", exact: true }).waitFor();
  await page.getByRole("row").filter({ hasText: admin.email }).waitFor();
  assert.equal(await page.getByRole("row").filter({ hasText: admin.email }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "重置密码", exact: true }).count(), 0);
  const selfButton = page.getByRole("button", { name: "修改我的密码", exact: true });
  assert.equal(await selfButton.count(), 1);
  console.log("PASS 单管理员临时密码强制改密、确认校验与重新登录");

  await selfButton.click();
  const selfDialog = page.getByRole("dialog");
  await selfDialog.getByRole("heading", { name: "修改密码", exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement?.id === "profile-current-password");
  await selfDialog.locator("#profile-current-password").fill(soloReadyPassword);
  await selfDialog.locator("#profile-new-password").fill(soloFinalPassword);
  await selfDialog.locator("#profile-confirm-password").fill(soloFinalPassword);
  await selfDialog.getByRole("button", { name: "更新密码", exact: true }).click();
  await page.getByRole("heading", { name: "欢迎回来", exact: true }).waitFor();
  assert.equal(state.passwordChanges.at(-1)?.new_password, soloFinalPassword);
  assert.equal(state.accounts[0].must_change_password, false);
  assert.equal(state.audits.filter((event) => event.action === "password_changed").length, auditsBeforeSolo + 2);
  await page.locator("#login-identifier").fill(admin.username);
  await page.locator("#login-password").fill(soloFinalPassword);
  await page.getByRole("button", { name: /登录/ }).click();
  await page.getByText("概览", { exact: true }).first().waitFor();
  assert.deepEqual(browserErrors, []);
  console.log("PASS 单管理员账号页自助入口、密码区聚焦、改密与重新登录");

  state.needsBootstrap = true;
  state.sessionRole = null;
  await context.clearCookies();
  let setupRedirects = 0;
  await context.route(`${origin}/setup-target`, async (route) => {
    setupRedirects += 1;
    await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: "<!doctype html><html><body><h1>唯一初始化入口</h1></body></html>" });
  });
  await page.goto(`${origin}/admin/overview`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "唯一初始化入口", exact: true }).waitFor();
  assert.equal(setupRedirects, 1);
  assert.equal(new URL(page.url()).pathname, "/setup-target");
  console.log("PASS 空实例管理面板跳转唯一学习端初始化入口");
  console.log("ADMIN_PANEL_E2E_PASS");
} finally {
  if (browser) await browser.close();
  await new Promise((done) => server.close(done));
}
