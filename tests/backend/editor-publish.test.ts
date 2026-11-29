import { afterEach, describe, expect, it } from "vitest";
import { bundleFromCourseDetail } from "../../apps/editor/src/model/course";
import type { CourseDetailResponse } from "../../apps/editor/src/api";
import { createApp } from "../../src/index";
import { validatePack, type CoursePack } from "../../src/lib/course";
import { sha256Hex } from "../../src/lib/crypto";
import { sealedJudgesSha256 } from "../../src/lib/editor/validate";
import type { Env } from "../../src/types";
import { applyAllMigrations, builtin, SqliteD1 } from "../helpers/sqlite-d1";
import { MemoryR2 } from "../helpers/memory-r2";
import { demoMap, rpgjsPack } from "./course-fixtures";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });
const fs = builtin<{
  readFileSync(path: URL, encoding: string): string;
  readdirSync(path: URL, options: { withFileTypes: true }): Array<{ name: string; isDirectory(): boolean }>;
}>("node:fs");
const { relative } = builtin<{ relative(from: string, to: string): string }>("node:path");

function demoFiles(): CoursePack {
  const root = new URL("../../courses/demo/", import.meta.url);
  const result: CoursePack = {};
  const walk = (url: URL) => {
    for (const entry of fs.readdirSync(url, { withFileTypes: true })) {
      const child = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, url);
      if (entry.isDirectory()) walk(child);
      else result[relative(root.pathname, child.pathname)] = fs.readFileSync(child, "utf8");
    }
  };
  walk(root);
  return result;
}

function fixture() {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const content = new MemoryR2();
  const sealed = new MemoryR2();
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test",
    REGISTRATION_ENABLED: "true", CQ_CONTENT: content.asR2(), CQ_SEALED: sealed.asR2(),
  } as Env;
  const app = createApp();
  const call = (path: string, body?: unknown, cookie?: string, method?: string) =>
    app.fetch(new Request(`https://test.local${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
  return { db, env, content, sealed, call };
}

type Fixture = ReturnType<typeof fixture>;

async function setup(f: Fixture): Promise<string> {
  const response = await f.call("/api/v1/setup", {
    instance_name: "编辑器发布测试",
    admin: { username: "admin", password: "admin-password-123" },
  });
  expect(response.status).toBe(201);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

async function readyStudent(f: Fixture): Promise<string> {
  const registered = await f.call("/api/v1/auth/register", {
    username: "student", password: "student-password-123", display_name: "Student",
  });
  expect(registered.status).toBe(201);
  const initial = registered.headers.get("set-cookie")!.split(";")[0]!;
  expect((await f.call("/api/v1/auth/password", {
    current_password: "student-password-123", new_password: "student-ready-password-123",
  }, initial)).status).toBe(200);
  const login = await f.call("/api/v1/auth/login", { identifier: "student", password: "student-ready-password-123" });
  return login.headers.get("set-cookie")!.split(";")[0]!;
}

function projectPack(id: string, version: string, title = id): CoursePack {
  const pack = rpgjsPack({ id, slug: id, title, version });
  pack["challenges/ch01.json"] = JSON.stringify({
    id: "ch01", title: "挑战", description: "输出 hello", lang: "javascript", mode: "code",
    template: "console.log('hello');", judge: "j01", goals: [], requireAllGoals: false,
  });
  pack["judges/j01.json"] = JSON.stringify({
    id: "j01", cases: [{ id: "t1", name: "样例", stdin: "", expected: "hello\n", mode: "eol" }],
  });
  return pack;
}

function sealedPack(id: string, version: string): CoursePack {
  const pack = projectPack(id, version);
  pack["challenges/ch01.json"] = JSON.stringify({
    ...JSON.parse(pack["challenges/ch01.json"]!), judge: "j-hidden", token: "TOKEN-SHOULD-NOT-LEAK",
  });
  pack["sealed/judges/j-hidden.json"] = JSON.stringify({
    id: "j-hidden", kind: "oi", sealed: true,
    cases: [{ id: "hidden", name: "隐藏", stdin: "SECRET-INPUT", expected: "SECRET-OUTPUT", mode: "eol" }],
  });
  return pack;
}

const ATLAS_MEDIA_ID = "kenney/tiny-town/tilesheet";

async function uploadAtlasMedia(f: Fixture, cookie: string): Promise<string> {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>';
  const response = await f.call("/api/v1/editor/media", {
    name: "tilesheet.svg", mime: "image/svg+xml", bytesBase64: Buffer.from(svg).toString("base64"),
    license: { asset: ATLAS_MEDIA_ID, license: "CC0-1.0", author: "Kenney", source: "local:test" },
  }, cookie);
  expect(response.status).toBe(201);
  const media = await response.json() as { path: string; sha256: string };
  expect(media.path).toBe(`media/${media.sha256}.svg`);
  return media.sha256;
}

function atlasBundle(id: string, version: string) {
  const project = {
    editorSchema: 1, id, slug: id, title: "Kenney 图集往返", summary: "", langs: ["zh-CN"],
    difficulty: "beginner", version, engine: { rpgjs: "5.x", tiledmap: "5.0.3" },
    start: { mapId: "map-atlas", spawn: { x: 0, y: 0 }, spawnDirection: "down" },
    maps: [{ id: "map-atlas", name: "图集地图", file: "maps/map-atlas.tmx", width: 4, height: 2 }],
    tilesets: [
      { id: "ts-atlas", name: "Kenney Town", file: "tilesets/ts-atlas.tsx", tileWidth: 16, tileHeight: 16, imageMediaId: ATLAS_MEDIA_ID },
      { id: "ts-ui", name: "UI", file: "tilesets/ts-ui.tsx", tileWidth: 16, tileHeight: 16 },
    ],
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const empty = Array(8).fill(null);
  const map = {
    schemaVersion: 1, id: "map-atlas", name: "图集地图", width: 4, height: 2, tileWidth: 16, tileHeight: 16,
    layers: [
      { id: "ground", name: "ground", kind: "tiles", visible: true, opacity: 1, data: [
        { tilesetId: "ts-atlas", tileKey: "tile-0042" }, { tilesetId: "ts-ui", tileKey: "ui-close" }, null, null,
        { tilesetId: "ts-atlas", tileKey: "tile-1001" }, { tilesetId: "ts-atlas", tileKey: "tile-0007" }, null, { tilesetId: "ts-ui", tileKey: "ui-open" },
      ] },
      { id: "detail-1", name: "detail-1", kind: "tiles", visible: false, opacity: 0.5, data: [...empty] },
      { id: "collision", name: "collision", kind: "collision", visible: true, opacity: 1, data: [0, 1, 0, 0, 1, 0, 0, 0] },
    ],
    objects: [{ id: "obj-1", eventId: "event-guide", kind: "point", x: 2, y: 1 }],
  };
  const tilesets = {
    "ts-atlas": {
      schemaVersion: 1, id: "ts-atlas", name: "Kenney Town", tileWidth: 16, tileHeight: 16,
      imageMediaId: ATLAS_MEDIA_ID, columns: 8, rows: 4, margin: 0, spacing: 2,
      tiles: [
        { tileKey: "tile-0042", x: 128, y: 48, collision: true },
        { tileKey: "tile-0007", x: 16, y: 16, collision: false },
        { tileKey: "tile-1001", x: 240, y: 112, collision: true },
      ],
    },
    "ts-ui": {
      schemaVersion: 1, id: "ts-ui", name: "UI", tileWidth: 16, tileHeight: 16, columns: 2, rows: 2,
      tiles: [{ tileKey: "ui-close", x: 0, y: 0, collision: false }, { tileKey: "ui-open", x: 16, y: 0, collision: false }],
    },
  };
  const files: CoursePack = {
    "events/event-guide.json": JSON.stringify({
      schemaVersion: 1, id: "event-guide", name: "引导", trigger: { on: "action" }, mode: "shared",
      blocks: [{ id: "b-dialog", type: "dialog", text: "欢迎" }],
    }),
  };
  return { project, maps: { "map-atlas": map }, tilesets, files };
}

async function build(f: Fixture, cookie: string, files: unknown) {
  const response = await f.call("/api/v1/editor/build", { files }, cookie);
  const body = await response.clone().json() as { error?: { message?: string } };
  expect(response.status, JSON.stringify(body)).toBe(200);
  return await response.json() as {
    artifact: { files: Array<{ path: string; sha256: string }>; sealed: { judgesSha256: string; hiddenCaseCount: number } };
    generatedFiles: Record<string, string>; mediaPlan: unknown[];
  };
}

async function publish(f: Fixture, cookie: string, files: unknown, id: string, version: string) {
  return f.call("/api/v1/editor/publish", { courseId: id, version, files }, cookie);
}

describe("M5/M6a/M6d · 编辑器校验与构建", () => {
  it("改造后的 demo 经 Worker validate 返回 0 error", async () => {
    const f = fixture();
    const admin = await setup(f);
    const response = await f.call("/api/v1/editor/validate", { files: demoFiles() }, admin);
    expect(response.status).toBe(200);
    const body = await response.json() as { ok: boolean; diagnostics: Array<{ code: string; message: string }>; summary: { errors: number } };
    expect(body.summary.errors, JSON.stringify(body.diagnostics)).toBe(0);
    expect(body.ok).toBe(true);
  });

  it("schema/validate/build 复用教师会话；匿名 401、学生 403、非法请求 400", async () => {
    const f = fixture();
    const admin = await setup(f);
    const student = await readyStudent(f);
    expect((await f.call("/api/v1/editor/schema")).status).toBe(401);
    expect(await (await f.call("/api/v1/editor/schema")).json()).toMatchObject({ error: { code: "EDITOR_UNAUTHORIZED" } });
    expect((await f.call("/api/v1/editor/schema", undefined, student)).status).toBe(403);
    expect(await (await f.call("/api/v1/editor/schema", undefined, student)).json()).toMatchObject({ error: { code: "EDITOR_FORBIDDEN" } });
    expect((await f.call("/api/v1/editor/validate", { files: [] }, admin)).status).toBe(400);
    const schema = await (await f.call("/api/v1/editor/schema", undefined, admin)).json() as { blocks: unknown[]; limits: Record<string, number>; errorCodes: string[] };
    expect(schema.blocks).toHaveLength(20);
    expect(schema.limits.maxProjectBytes).toBe(24 * 1024 * 1024);
    expect(schema.errorCodes).toContain("E_LICENSE_MISSING");
    const validation = await (await f.call("/api/v1/editor/validate", { files: projectPack("valid", "0.1.0") }, admin)).json() as { ok: boolean; diagnostics: unknown[]; summary: { errors: number } };
    expect(validation).toMatchObject({ ok: true, summary: { errors: 0 } });
    expect(validation.diagnostics).toEqual([]);
  });

  it("构建可复算哈希，sealed 数量一致；缺许可与缺 project 被拒绝", async () => {
    const f = fixture();
    const admin = await setup(f);
    const files = sealedPack("sealed-course", "0.1.0");
    const first = await build(f, admin, files);
    const second = await build(f, admin, files);
    expect(second.artifact).toEqual(first.artifact);
    expect(first.artifact.sealed.hiddenCaseCount).toBe(1);
    expect(first.artifact.sealed.judgesSha256).toBe(await sealedJudgesSha256(files));
    expect(await sha256Hex(first.generatedFiles["artifact.json"]!)).toMatch(/^[a-f0-9]{64}$/);
    expect(first.generatedFiles["challenges/ch01.json"]).not.toContain("TOKEN-SHOULD-NOT-LEAK");
    expect(JSON.stringify(first.generatedFiles)).not.toContain("SECRET-OUTPUT");

    const missingLicense = projectPack("media-course", "0.1.0");
    missingLicense["media/pic.svg"] = "<svg xmlns=\"http://www.w3.org/2000/svg\"/>";
    const validation = await (await f.call("/api/v1/editor/validate", { files: missingLicense }, admin)).json() as { ok: boolean; diagnostics: Array<{ code: string }> };
    expect(validation.ok).toBe(false);
    expect(validation.diagnostics).toContainEqual(expect.objectContaining({ code: "E_LICENSE_MISSING", path: "media/pic.svg" }));
    expect((await f.call("/api/v1/editor/build", { files: missingLicense }, admin)).status).toBe(422);
    expect((await f.call("/api/v1/editor/build", { files: {} }, admin)).status).toBe(422);
  });

  it("接受 P1 的结构化 EditorBundle 并生成 TMX", async () => {
    const f = fixture();
    const admin = await setup(f);
    const raw = projectPack("structured", "0.1.0");
    const project = JSON.parse(raw["project.json"]!);
    const files = { ...raw };
    delete files["project.json"];
    delete files["maps/map-demo.tmx"];
    const bundle = {
      project,
      maps: {
        "map-demo": {
          schemaVersion: 1, id: "map-demo", name: "演示地图", width: 5, height: 5, tileWidth: 16, tileHeight: 16,
          layers: [{ id: "ground", name: "ground", kind: "tiles", visible: true, opacity: 1, data: Array(25).fill(0) }],
          objects: [],
        },
      },
      tilesets: {},
      files,
    };
    const response = await f.call("/api/v1/editor/build", { files: bundle }, admin);
    expect(response.status).toBe(200);
    const body = await response.json() as { generatedFiles: Record<string, string> };
    expect(body.generatedFiles["maps/map-demo.tmx"]).toContain("<map");
  });

  it("起始地图、出生点、事件与判题引用分别返回稳定领域诊断", async () => {
    const f = fixture();
    const admin = await setup(f);
    const diagnose = async (files: CoursePack) => {
      const body = await (await f.call("/api/v1/editor/validate", { files }, admin)).json() as { diagnostics: Array<{ code: string }> };
      return body.diagnostics.map((entry) => entry.code);
    };
    const missingMap = projectPack("bad-map", "0.1.0");
    missingMap["project.json"] = JSON.stringify({ ...JSON.parse(missingMap["project.json"]!), start: { mapId: "missing", spawn: { x: 1, y: 1 }, spawnDirection: "down" } });
    expect(await diagnose(missingMap)).toContain("START_MAP_MISSING");

    const blocked = projectPack("bad-spawn", "0.1.0");
    blocked["project.json"] = JSON.stringify({ ...JSON.parse(blocked["project.json"]!), start: { mapId: "map-demo", spawn: { x: 99, y: 99 }, spawnDirection: "down" } });
    expect(await diagnose(blocked)).toContain("SPAWN_BLOCKED");

    const brokenEvent = projectPack("bad-event", "0.1.0");
    brokenEvent["events/event.json"] = JSON.stringify({
      schemaVersion: 1, id: "event", name: "坏引用", trigger: { on: "action" }, mode: "shared",
      blocks: [{ id: "b", type: "challenge", challengeId: "missing" }],
    });
    expect(await diagnose(brokenEvent)).toContain("EVENT_REF_BROKEN");

    const badJudge = projectPack("bad-judge", "0.1.0");
    badJudge["challenges/ch01.json"] = JSON.stringify({ ...JSON.parse(badJudge["challenges/ch01.json"]!), judge: "missing" });
    expect(await diagnose(badJudge)).toContain("CHALLENGE_JUDGE_MISMATCH");

    const cyclic = rpgjsPack({
      id: "cycle", slug: "cycle", version: "0.1.0",
      start: { mapId: "map-a", spawn: { x: 1, y: 1 }, spawnDirection: "down" },
      maps: [
        { id: "map-a", name: "A", file: "maps/map-a.tmx", width: 5, height: 5 },
        { id: "map-b", name: "B", file: "maps/map-b.tmx", width: 5, height: 5 },
      ],
    });
    delete cyclic["maps/map-demo.tmx"];
    cyclic["maps/map-a.tmx"] = demoMap.replace("</map>", " <object id=\"1\" name=\"event-a\" eventId=\"event-a\" x=\"16\" y=\"16\"/>\n</map>");
    cyclic["maps/map-b.tmx"] = demoMap.replace("</map>", " <object id=\"1\" name=\"event-b\" eventId=\"event-b\" x=\"16\" y=\"16\"/>\n</map>");
    cyclic["events/event-a.json"] = JSON.stringify({
      schemaVersion: 1, id: "event-a", name: "A", trigger: { on: "action" }, mode: "shared",
      blocks: [{ id: "to-b", type: "changeMap", mapId: "map-b", spawn: { x: 1, y: 1 } }],
    });
    cyclic["events/event-b.json"] = JSON.stringify({
      schemaVersion: 1, id: "event-b", name: "B", trigger: { on: "action" }, mode: "shared",
      blocks: [{ id: "to-a", type: "changeMap", mapId: "map-a", spawn: { x: 1, y: 1 } }],
    });
    expect(await diagnose(cyclic)).toContain("CYCLIC_CHANGE_MAP");
  });

  it("旧 course.json/start.txt 夹具明确拒绝并给出迁移诊断", async () => {
    const legacy: CoursePack = {
      "course.json": JSON.stringify({ id: "old", slug: "old", title: "旧课程", entry: "start.txt" }),
      "start.txt": "say:导师:欢迎;end;",
    };
    expect(() => validatePack(legacy)).toThrow(/LEGACY_FORMAT_REMOVED|已废除/);
    const f = fixture();
    const admin = await setup(f);
    const response = await f.call("/api/v1/editor/validate", { files: legacy }, admin);
    const body = await response.json() as { ok: boolean; diagnostics: Array<{ code: string }> };
    expect(body.ok).toBe(false);
    expect(body.diagnostics).toContainEqual(expect.objectContaining({ code: "LEGACY_FORMAT_REMOVED", path: "start.txt" }));
  });
});

describe("M5/M6a/M6d · 原子发布与单版本指针", () => {
  it("sealed 只进 cq-sealed；审计、课程列表和详情不泄漏隐藏数据", async () => {
    const f = fixture();
    const admin = await setup(f);
    const files = sealedPack("atomic-course", "0.1.0");
    const built = await build(f, admin, files);
    const response = await publish(f, admin, files, "atomic-course", "0.1.0");
    expect(response.status).toBe(200);
    const published = await response.json() as { artifactSha256: string; publishedAt: string };
    expect(published.artifactSha256).toBe(await sha256Hex(built.generatedFiles["artifact.json"]!));
    expect([...f.content.objects.values()].map((object) => object.body).join("\n")).not.toMatch(/SECRET-INPUT|SECRET-OUTPUT|TOKEN-SHOULD-NOT-LEAK/);
    expect([...f.sealed.objects.values()].map((object) => object.body).join("\n")).toMatch(/SECRET-OUTPUT|TOKEN-SHOULD-NOT-LEAK/);
    expect(f.db.sqlite.prepare("SELECT current_version_id FROM courses WHERE id='atomic-course'").get()?.current_version_id).not.toBeNull();
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM course_versions WHERE status='published'").get()?.n).toBe(1);
    const audit = f.db.sqlite.prepare("SELECT metadata_json FROM admin_audit_events WHERE action='course_published'").get();
    expect(audit?.metadata_json).toContain("atomic-course");
    expect(audit?.metadata_json).not.toMatch(/SECRET|TOKEN/);

    const list = await (await f.call("/api/v1/editor/courses", undefined, admin)).json() as { courses: Array<{ id: string; canEdit: boolean }> };
    expect(list.courses).toContainEqual(expect.objectContaining({ id: "atomic-course", canEdit: true }));
    const detail = await f.call("/api/v1/editor/courses/atomic-course", undefined, admin);
    expect(detail.status).toBe(200);
    expect(JSON.stringify(await detail.json())).not.toMatch(/SECRET-INPUT|SECRET-OUTPUT|TOKEN-SHOULD-NOT-LEAK/);
  });

  it("重复发布幂等；新版本原子切换并删除旧版本行/manifest", async () => {
    const f = fixture();
    const admin = await setup(f);
    const firstPack = projectPack("versioned", "0.1.0", "第一版");
    const first = await publish(f, admin, firstPack, "versioned", "0.1.0");
    expect(first.status).toBe(200);
    const firstResult = await first.json();
    const putsAfterFirst = f.content.puts.length;
    const repeated = await publish(f, admin, firstPack, "versioned", "0.1.0");
    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toEqual(firstResult);
    expect(f.content.puts).toHaveLength(putsAfterFirst);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM admin_audit_events WHERE action='course_published'").get()?.n).toBe(1);
    expect((await publish(f, admin, projectPack("versioned", "0.1.0", "同版本不同内容"), "versioned", "0.1.0")).status).toBe(409);

    const oldVersion = f.db.sqlite.prepare("SELECT id, manifest_key FROM course_versions").get() as { id: string; manifest_key: string };
    const secondPack = projectPack("versioned", "0.2.0", "第二版");
    expect((await publish(f, admin, secondPack, "versioned", "0.2.0")).status).toBe(200);
    const current = f.db.sqlite.prepare("SELECT current_version_id FROM courses WHERE id='versioned'").get()?.current_version_id;
    expect(current).not.toBe(oldVersion.id);
    expect(f.db.sqlite.prepare("SELECT version FROM course_versions").get()?.version).toBe("0.2.0");
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM course_versions").get()?.n).toBe(1);
    expect(f.content.objects.has(oldVersion.manifest_key)).toBe(false);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM admin_audit_events WHERE action='course_published'").get()?.n).toBe(2);
  });

  it("R2 或 D1 失败不切换指针、不留半版本，旧版本仍可读", async () => {
    const f = fixture();
    const admin = await setup(f);
    expect((await publish(f, admin, projectPack("rollback", "0.1.0"), "rollback", "0.1.0")).status).toBe(200);
    const oldPointer = f.db.sqlite.prepare("SELECT current_version_id FROM courses WHERE id='rollback'").get()?.current_version_id;
    const oldManifest = f.db.sqlite.prepare("SELECT manifest_key FROM course_versions").get()?.manifest_key;

    f.content.putError = new Error("content unavailable");
    const r2Failure = await publish(f, admin, projectPack("rollback", "0.2.0"), "rollback", "0.2.0");
    expect(r2Failure.status).toBe(503);
    expect(f.db.sqlite.prepare("SELECT current_version_id FROM courses WHERE id='rollback'").get()?.current_version_id).toBe(oldPointer);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM course_versions").get()?.n).toBe(1);
    f.content.putError = null;

    f.db.sqlite.exec(`CREATE TRIGGER fail_editor_version BEFORE INSERT ON course_versions
      WHEN NEW.version = '0.2.0' BEGIN SELECT RAISE(ABORT, 'forced editor failure'); END;`);
    const dbFailure = await publish(f, admin, projectPack("rollback", "0.2.0"), "rollback", "0.2.0");
    expect(dbFailure.status).toBe(500);
    expect(f.db.sqlite.prepare("SELECT current_version_id FROM courses WHERE id='rollback'").get()?.current_version_id).toBe(oldPointer);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM course_versions").get()?.n).toBe(1);
    expect(f.content.objects.has(String(oldManifest))).toBe(true);
    expect(f.content.objects.has("manifests/rollback/0.2.0.json")).toBe(false);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM admin_audit_events WHERE action='course_published'").get()?.n).toBe(1);
  });

  it("管理端已上传但未发布的 project.json 作为可打开草稿返回", async () => {
    const f = fixture();
    const admin = await setup(f);
    const uploaded = await f.call("/api/v1/admin/courses", { pack: rpgjsPack({ id: "legacy-draft", slug: "legacy-draft", title: "草稿" }) }, admin);
    expect(uploaded.status).toBe(201);
    const id = f.db.sqlite.prepare("SELECT id FROM courses WHERE slug='legacy-draft'").get()?.id;
    const response = await f.call(`/api/v1/editor/courses/${String(id)}`, undefined, admin);
    expect(response.status).toBe(200);
    const body = await response.json() as { course: { status: string }; project: { id: string }; contentFiles: Record<string, string> };
    expect(body.course.status).toBe("draft");
    expect(body.project.id).toBe("legacy-draft");
    expect(body.contentFiles["project.json"]).toContain("legacy-draft");
  });

  it("教师只能编辑自己的课程", async () => {
    const f = fixture();
    const admin = await setup(f);
    const student = await readyStudent(f);
    f.db.sqlite.prepare("UPDATE users SET role='teacher' WHERE username='student'").run();
    expect((await publish(f, admin, projectPack("owned", "0.1.0"), "owned", "0.1.0")).status).toBe(200);
    expect((await f.call("/api/v1/editor/courses/owned", undefined, student)).status).toBe(403);
    expect((await publish(f, student, projectPack("owned", "0.1.0"), "owned", "0.1.0")).status).toBe(403);
    expect((await publish(f, student, projectPack("owned", "0.2.0"), "owned", "0.2.0")).status).toBe(403);
    expect((await publish(f, student, projectPack("teacher-owned", "0.1.0"), "teacher-owned", "0.1.0")).status).toBe(200);
  });
});

describe("M5 · 媒体许可与 SHA-256 去重", () => {
  it("R2 写入失败时许可已登记，但不会留下 ready 媒体", async () => {
    const f = fixture();
    const admin = await setup(f);
    f.content.putError = new Error("media unavailable");
    const response = await f.call("/api/v1/editor/media", {
      name: "fail.svg", mime: "image/svg+xml", bytesBase64: Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"/>").toString("base64"),
      license: { asset: "fail", license: "CC0-1.0", author: "Test", source: "local:fail" },
    }, admin);
    expect(response.status).toBe(503);
    expect(f.db.sqlite.prepare("SELECT asset FROM asset_licenses").get()?.asset).toBe("fail");
    expect(f.db.sqlite.prepare("SELECT status FROM media_assets").get()?.status).toBe("failed");
  });

  it("先写许可再写 blob，同字节复用同一 R2 object，发布可使用已上传媒体", async () => {
    const f = fixture();
    const admin = await setup(f);
    const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"16\" height=\"16\"><rect width=\"16\" height=\"16\" fill=\"red\"/></svg>";
    const bytesBase64 = Buffer.from(svg).toString("base64");
    const request = {
      name: "pic.svg", mime: "image/svg+xml", bytesBase64,
      license: { asset: "pic", license: "CC0-1.0", author: "Test", source: "local:test" },
    };
    const first = await f.call("/api/v1/editor/media", request, admin);
    expect(first.status).toBe(201);
    const media = await first.json() as { mediaId: string; path: string; sha256: string; size: number };
    expect(media.mediaId).toBe("pic");
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM asset_licenses").get()?.n).toBe(1);
    expect(f.db.sqlite.prepare("SELECT status FROM media_assets").get()?.status).toBe("ready");
    const puts = f.content.puts.length;
    const second = await f.call("/api/v1/editor/media", request, admin);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(media);
    expect(f.content.puts).toHaveLength(puts);

    const pack = projectPack("uploaded-media", "0.1.0");
    pack["events/event-media.json"] = JSON.stringify({
      schemaVersion: 1, id: "event-media", name: "媒体事件", trigger: { on: "action" }, mode: "shared",
      blocks: [{ id: "b-sfx", type: "sfx", mediaId: "pic" }],
    });
    pack["maps/map-demo.tmx"] = pack["maps/map-demo.tmx"]!.replace("</map>", " <object id=\"1\" name=\"event-media\" eventId=\"event-media\" x=\"16\" y=\"16\"/>\n</map>");
    const built = await build(f, admin, pack);
    expect(built.mediaPlan).toContainEqual(expect.objectContaining({ mediaId: "pic", sha256: media.sha256 }));
    expect((await publish(f, admin, pack, "uploaded-media", "0.1.0")).status).toBe(200);
  });
});

describe("M6d · 图集往返、缩略图与 sealed 防线", () => {
  it("TSX 新属性校验拒绝不完整 tileKey/atlas 坐标与外部图片 URL", async () => {
    const f = fixture();
    const admin = await setup(f);
    const files = projectPack("tsx-invalid", "0.1.0");
    files["tilesets/ts-bad.tsx"] = `<?xml version="1.0"?><tileset tilewidth="16" tileheight="16" tilecount="1" columns="1">
      <image source="https://cdn.example.com/a.png" width="16" height="16"/>
      <tile id="0"><properties><property name="tileKey" type="string" value="grass"/></properties></tile>
    </tileset>`;
    const response = await f.call("/api/v1/editor/validate", { files }, admin);
    expect(response.status).toBe(200);
    const body = await response.json() as { diagnostics: Array<{ code: string; path: string }> };
    expect(body.diagnostics).toContainEqual(expect.objectContaining({ code: "E_PATH_UNSAFE", path: "tilesets/ts-bad.tsx" }));
    expect(body.diagnostics).toContainEqual(expect.objectContaining({ code: "TILESET_INVALID", path: "tilesets/ts-bad.tsx" }));
  });

  it("build 产物 → 详情响应 → 再 build 的图块属性/GID/清单逐项稳定", async () => {
    const f = fixture();
    const admin = await setup(f);
    const sha = await uploadAtlasMedia(f, admin);
    const bundle = atlasBundle("atlas-roundtrip", "0.1.0");
    const first = await build(f, admin, bundle);
    const tsx = first.generatedFiles["tilesets/ts-atlas.tsx"]!;
    expect(tsx).toContain('name="imageMediaId" type="string" value="kenney/tiny-town/tilesheet"');
    expect(tsx).toContain('name="tileKey" type="string" value="tile-0042"');
    expect(tsx).toContain('name="atlasX" type="int" value="128"');
    expect(first.generatedFiles["maps/map-atlas.tmx"]).toContain("<data encoding=\"csv\">1,4,0,0,3,2,0,5</data>");

    expect((await publish(f, admin, bundle, "atlas-roundtrip", "0.1.0")).status).toBe(200);
    const response = await f.call("/api/v1/editor/courses/atlas-roundtrip", undefined, admin);
    expect(response.status).toBe(200);
    const detail = await response.json() as CourseDetailResponse;
    expect(detail.contentFiles["tilesets/ts-atlas.tsx"]).toBe(tsx);
    expect(detail.media).toContainEqual(expect.objectContaining({ mediaId: ATLAS_MEDIA_ID, path: `media/${sha}.svg`, sha256: sha }));
    const restored = bundleFromCourseDetail(detail);
    expect(restored.project).toEqual(bundle.project);
    expect(restored.tilesets).toEqual(bundle.tilesets);
    expect(restored.maps["map-atlas"]).toEqual(bundle.maps["map-atlas"]);

    const second = await build(f, admin, restored);
    expect(second.artifact).toEqual(first.artifact);
    expect(Object.keys(second.generatedFiles).sort()).toEqual(Object.keys(first.generatedFiles).sort());
    for (const path of Object.keys(first.generatedFiles)) expect(second.generatedFiles[path]).toBe(first.generatedFiles[path]);
    expect(await sha256Hex(second.generatedFiles["artifact.json"]!)).toBe(await sha256Hex(first.generatedFiles["artifact.json"]!));
  });

  it("缩略图端点只服务已登记媒体；详情、媒体响应与 artifact 不含 sealed/token", async () => {
    const f = fixture();
    const admin = await setup(f);
    const sha = await uploadAtlasMedia(f, admin);
    expect((await publish(f, admin, sealedPack("sealed-media", "0.1.0"), "sealed-media", "0.1.0")).status).toBe(200);
    const built = await build(f, admin, sealedPack("sealed-media", "0.1.0"));

    const thumbnail = await f.call(`/api/v1/editor/courses/sealed-media/media/${sha}`, undefined, admin);
    expect(thumbnail.status).toBe(200);
    expect(thumbnail.headers.get("content-type")).toBe("image/svg+xml");
    expect(await thumbnail.text()).toMatch(/^<svg/);
    expect((await f.call(`/api/v1/editor/courses/sealed-media/media/${sha}`)).status).toBe(401);
    const student = await readyStudent(f);
    expect((await f.call(`/api/v1/editor/courses/sealed-media/media/${sha}`, undefined, student)).status).toBe(403);
    expect((await f.call(`/api/v1/editor/courses/sealed-media/media/${"b".repeat(64)}`, undefined, admin)).status).toBe(404);
    expect((await f.call("/api/v1/editor/courses/sealed-media/media/not-a-sha", undefined, admin)).status).toBe(400);

    const detailText = JSON.stringify(await (await f.call("/api/v1/editor/courses/sealed-media", undefined, admin)).json());
    const artifactText = built.generatedFiles["artifact.json"]!;
    for (const text of [detailText, artifactText, JSON.stringify(built.generatedFiles)]) {
      expect(text).not.toMatch(/SECRET-INPUT|SECRET-OUTPUT|TOKEN-SHOULD-NOT-LEAK|sealed\/|"token"/);
    }
  });
});
