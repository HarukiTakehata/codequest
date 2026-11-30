import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
import { sha256Hex } from "../../src/lib/crypto";
import type { Env } from "../../src/types";
import { applyAllMigrations, SqliteD1 } from "../helpers/sqlite-d1";
import { MemoryR2 } from "../helpers/memory-r2";
import { classicDemoPack, classicJson, putClassicJson } from "./classic-fixtures";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

interface Outline {
  levels: Array<{ id: string; status: string; attemptCount: number }>;
  progress: { revision: number; points: number; variables: Record<string, unknown>; completed: number };
}
interface AttemptResponse {
  verdict: {
    attemptId: string; passed: boolean; score: number; completionId?: string;
    results: Array<Record<string, unknown>>;
    progress: Outline & { levels: Record<string, { status: string }> };
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function fixture(pack = classicDemoPack()) {
  const db = new SqliteD1();
  dbs.push(db);
  applyAllMigrations(db);
  const content = new MemoryR2();
  const sealed = new MemoryR2();
  const env = {
    DB: db.asD1(), TOKEN_PEPPER: "test-pepper", ENVIRONMENT: "test",
    CQ_CONTENT: content.asR2(), CQ_SEALED: sealed.asR2(),
  } as Env;
  const app = createApp();
  const call = (path: string, body?: unknown, cookie?: string, method?: string) =>
    app.fetch(new Request(`https://test.local${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
  const setup = await call("/api/v1/setup", {
    instance_name: "classic 测试",
    admin: { username: "admin", email: "admin@example.test", password: "admin-password-123" },
  });
  expect(setup.status).toBe(201);
  const cookie = setup.headers.get("set-cookie")!.split(";")[0]!;
  const uploaded = await call("/api/v1/admin/courses", { pack }, cookie);
  expect(uploaded.status, await uploaded.text()).toBe(201);
  return { db, call, cookie, pack, env, content, sealed };
}

async function outline(f: Fixture, cookie = f.cookie): Promise<Outline> {
  const response = await f.call("/api/v1/courses/classic-demo/classic", undefined, cookie);
  expect(response.status).toBe(200);
  return response.json() as Promise<Outline>;
}

const challengeIds: Record<string, string> = {
  l01_hello: "ch_cd_hello", l02_sum: "ch_cd_sum", l03_max: "ch_cd_max", l04_fizzbuzz: "ch_cd_fizzbuzz",
};

function runsFor(levelId: string, wrong = false) {
  const outputs: Record<string, string[]> = {
    l01_hello: ["hello\n", "hello\n"],
    l02_sum: ["5\n", "30\n", "0\n", "0\n"],
    l03_max: ["9\n", "8\n", "-5\n"],
    l04_fizzbuzz: ["1\n", "1\n2\nFizz\n", "1\n2\nFizz\n4\nBuzz\n", "1\n2\nFizz\n4\nBuzz\nFizz\n7\n8\nFizz\nBuzz\n11\nFizz\n13\n14\nFizzBuzz\n"],
  };
  return outputs[levelId]!.map((stdout, index) => ({
    caseId: `t${index + 1}`, stdout: wrong && index === 0 ? "wrong\n" : stdout,
    stderr: "", exitCode: 0,
  }));
}

async function attemptBody(
  f: Fixture, levelId: string, options: {
    wrong?: boolean; revision?: number; attemptId?: string; codeHash?: string;
    introTrace?: Array<{ nodeId: string; optionId: string }>;
  } = {},
) {
  const current = await outline(f);
  return {
    attemptId: options.attemptId ?? crypto.randomUUID(), courseVersion: "1.0.0",
    baseRevision: options.revision ?? current.progress.revision,
    levelId, challengeId: challengeIds[levelId]!, codeHash: options.codeHash ?? "a".repeat(64),
    introTrace: options.introTrace ?? (levelId === "l01_hello" ? [{ nodeId: "n2", optionId: "ready" }] : []),
    runs: runsFor(levelId, options.wrong),
  };
}

async function submit(
  f: Fixture, levelId: string, options: Parameters<typeof attemptBody>[2] = {},
) {
  const body = await attemptBody(f, levelId, options);
  const response = await f.call(`/api/v1/courses/classic-demo/classic/levels/${levelId}/attempt`, body, f.cookie);
  return { response, body };
}

async function complete(
  f: Fixture, levelId: string, completionId: string,
  revision: number, trace: Array<{ nodeId: string; optionId: string }> = [],
) {
  return f.call(`/api/v1/courses/classic-demo/classic/levels/${levelId}/complete`, {
    completionId, baseRevision: revision, outroTrace: trace,
  }, f.cookie);
}

async function publishClassicArtifact(f: Fixture): Promise<void> {
  const encoder = new TextEncoder();
  const contentEntries = Object.entries(f.pack).filter(([path]) => !path.startsWith("sealed/"));
  const files = await Promise.all(contentEntries.map(async ([path, text]) => {
    const sha256 = await sha256Hex(text);
    await f.content.put(`blob/${sha256}`, text);
    return { path, sha256, size: encoder.encode(text).byteLength, mime: "application/json", layer: "content" };
  }));
  const sealedEntries = Object.entries(f.pack).filter(([path]) => path.startsWith("sealed/judges/"));
  const judgesSha256 = await sha256Hex(JSON.stringify(sealedEntries));
  const artifact = {
    schema: "1", courseKind: "classic",
    course: { id: "classic-demo", slug: "classic-demo", title: "classic", langs: ["javascript"], difficulty: "beginner" },
    version: "1.0.0", shellVersion: "web-classic-1.0.0", entry: "classic/course.json", files,
    sealed: { judgesSha256, hiddenCaseCount: 13 }, licenses: [],
    build: { tool: "cq-classic-builder", toolVersion: "0.1.0", reproducible: true },
  };
  const artifactText = JSON.stringify(artifact);
  const manifestKey = "manifests/classic-demo/1.0.0.json";
  await f.content.put(manifestKey, artifactText);
  const now = new Date().toISOString();
  f.db.sqlite.prepare(`INSERT INTO course_versions
    (id, course_id, version, status, manifest_key, manifest_sha, size_bytes, file_count, created_at, published_at)
    VALUES ('ver_classic_test','classic-demo','1.0.0','published',?1,?2,?3,?4,?5,?5)`)
    .run(manifestKey, await sha256Hex(artifactText), encoder.encode(artifactText).byteLength, files.length, now);
  for (const [path, text] of sealedEntries) {
    const hash = await sha256Hex(text);
    const size = encoder.encode(text).byteLength;
    await f.sealed.put(`blob/${hash}`, text);
    f.db.sqlite.prepare("INSERT OR IGNORE INTO blobs (sha256,size,mime) VALUES (?1,?2,'application/json')").run(hash, size);
    f.db.sqlite.prepare(`INSERT INTO version_blobs (version_id,path,sha256,size,mime,layer)
      VALUES ('ver_classic_test',?1,?2,?3,'application/json','sealed')`).run(path, hash, size);
  }
  f.db.sqlite.prepare(`UPDATE courses SET pack_json=NULL, pack_key=?1, bytes=?2, sha256=?3,
    current_version_id='ver_classic_test' WHERE id='classic-demo'`)
    .run(manifestKey, encoder.encode(artifactText).byteLength, await sha256Hex(artifactText));
}

describe("classic 课程读取与鉴权", () => {
  it("大纲和关卡接口需要登录", async () => {
    const f = await fixture();
    for (const path of [
      "/api/v1/courses/classic-demo/classic",
      "/api/v1/courses/classic-demo/classic/levels/l01_hello",
    ]) expect((await f.call(path)).status).toBe(401);
    const body = await attemptBody(f, "l01_hello");
    expect((await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/attempt", body)).status).toBe(401);
  });

  it("新用户仅第一关可玩，锁定关卡详情不可读", async () => {
    const f = await fixture();
    const initial = await outline(f);
    expect(initial.levels.map((level) => level.status)).toEqual(["in_progress", "locked", "locked", "locked"]);
    expect(initial.progress).toMatchObject({ revision: 0, points: 0, completed: 0 });
    expect((await f.call("/api/v1/courses/classic-demo/classic/levels/l02_sum", undefined, f.cookie)).status).toBe(403);
    const lockedAttempt = await submit(f, "l02_sum");
    expect(lockedAttempt.response.status).toBe(403);
    expect(await lockedAttempt.response.json()).toMatchObject({ error: { code: "LEVEL_LOCKED" } });

    const detail = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello", undefined, f.cookie);
    expect(detail.status).toBe(200);
    const text = await detail.text();
    expect(text).toContain('"publicJudge"');
    expect(text).toContain('"expected":"hello\\n"');
    expect(text).not.toContain("密封");
    expect(text).not.toContain('"sealed"');
    expect(text).not.toContain('"token"');
    expect(text).not.toContain('"judge"');
  });

  it("关卡详情返回准确媒体路径，避免客户端尝试不存在的扩展名", async () => {
    const pack = classicDemoPack();
    pack["sounds/mentor.png"] = "data:image/png;base64,iVBORw0KGgo=";
    pack["media/intro.ogg"] = "data:audio/ogg;base64,T2dnUw==";
    pack["licenses/lic_mentor.json"] = JSON.stringify({
      schemaVersion: 1, id: "lic_mentor", asset: "mentor", license: "CC0-1.0",
      author: "Test", source: "test", registeredAt: "2026-11-29T00:00:00.000Z",
    });
    pack["licenses/lic_intro.json"] = JSON.stringify({
      schemaVersion: 1, id: "lic_intro", asset: "intro", license: "CC0-1.0",
      author: "Test", source: "test", registeredAt: "2026-11-29T00:00:00.000Z",
    });
    const f = await fixture(pack);
    const detail = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello", undefined, f.cookie);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({
      media: { mentor: ["sounds/mentor.png"], intro: ["media/intro.ogg"] },
    });
  });

  it("课程列表暴露 kind，整包与通用内容路由不能绕过关卡锁定", async () => {
    const f = await fixture();
    const list = await f.call("/api/v1/courses", undefined, f.cookie);
    expect(await list.json()).toMatchObject({ courses: [{ id: "classic-demo", kind: "classic" }] });
    const response = await f.call("/api/v1/courses/classic-demo/pack", undefined, f.cookie);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "CLASSIC_API_REQUIRED" } });
    const file = await f.call("/api/v1/courses/classic-demo/files/challenges/ch_cd_hello.json", undefined, f.cookie);
    expect(file.status).toBe(403);
    expect(await file.json()).toMatchObject({ error: { code: "CLASSIC_API_REQUIRED" } });
  });

  it("拒绝旧入口、混装和经典进度通用写入", async () => {
    const f = await fixture();
    const legacy = await f.call("/api/v1/admin/courses", { pack: { "course.json": "{}" } }, f.cookie);
    expect(legacy.status).toBe(400);
    expect(await legacy.json()).toMatchObject({ error: { code: "LEGACY_FORMAT_REMOVED" } });
    const mixed = await f.call("/api/v1/admin/courses", {
      pack: { ...f.pack, "project.json": "{}" },
    }, f.cookie);
    expect(mixed.status).toBe(422);
    expect(await mixed.json()).toMatchObject({ error: { code: "MIXED_COURSE_KIND" } });
    const generic = await f.call("/api/v1/progress/classic-demo", undefined, f.cookie);
    expect(await generic.json()).toMatchObject({ progress: { engine: "classic", revision: 0 } });
    const write = await f.call("/api/v1/progress/classic-demo", {
      variables: { greeted: true }, points: 999, passed: true,
    }, f.cookie, "PUT");
    expect(write.status).toBe(403);
    expect(await write.json()).toMatchObject({ error: { code: "CLASSIC_PROGRESS_READ_ONLY" } });
  });
});

describe("classic attempt 幂等与密封判题", () => {
  it("通过后进入 awaiting_outro，下一关仍锁定，幂等重试不重复计数", async () => {
    const f = await fixture();
    const first = await submit(f, "l01_hello");
    expect(first.response.status).toBe(200);
    const body = await first.response.json() as AttemptResponse;
    expect(body.verdict).toMatchObject({ passed: true, score: 100 });
    expect(body.verdict.completionId).toEqual(expect.any(String));
    expect(body.verdict.results).toHaveLength(2);
    for (const result of body.verdict.results) {
      expect(result).toMatchObject({ visibility: "sealed", passed: true, reason: "ok" });
      expect(result).not.toHaveProperty("expected");
      expect(result).not.toHaveProperty("diff");
      expect(result).not.toHaveProperty("name");
      expect(result).not.toHaveProperty("weight");
    }
    const pendingOutline = await outline(f);
    expect(pendingOutline.levels[1]!.status).toBe("locked");
    expect(pendingOutline.levels[0]).toMatchObject({ status: "awaiting_outro", completionId: body.verdict.completionId });

    const retry = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/attempt", first.body, f.cookie);
    expect(retry.status).toBe(200);
    const retried = await retry.json() as AttemptResponse;
    expect(retried.verdict).toMatchObject({
      attemptId: first.body.attemptId, completionId: body.verdict.completionId, passed: true, score: 100,
    });
    expect(retried.verdict.progress.levels.l01_hello).toMatchObject({ status: "awaiting_outro" });
    expect((await outline(f)).levels[0]!.attemptCount).toBe(1);

    const conflict = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/attempt", {
      ...first.body, codeHash: "b".repeat(64),
    }, f.cookie);
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ error: { code: "ATTEMPT_CONFLICT" } });
  });

  it("公开 judge 返回公开 expected/diff，不返回密封名称", async () => {
    const pack = classicDemoPack();
    const challenge = classicJson<Record<string, unknown>>(pack, "challenges/ch_cd_hello.json");
    challenge.judge = "j_cd_hello_public";
    putClassicJson(pack, "challenges/ch_cd_hello.json", challenge);
    const level = classicJson<Record<string, unknown>>(pack, "classic/levels/l01_hello.json");
    (level.challenge as Record<string, unknown>).publicJudgeId = "j_cd_hello_public";
    putClassicJson(pack, "classic/levels/l01_hello.json", level);
    const f = await fixture(pack);
    const submitted = await submit(f, "l01_hello", { wrong: true });
    expect(submitted.response.status).toBe(200);
    const body = await submitted.response.json() as AttemptResponse;
    expect(body.verdict.results[0]).toMatchObject({
      visibility: "public", passed: false, reason: "output", expected: "hello\n",
    });
    expect(body.verdict.results[0]).toHaveProperty("diff");
    expect(JSON.stringify(body.verdict.results)).not.toContain("密封");
  });

  it("已发布 classic artifact 从 CQ_SEALED 判题且不把密封配置写入公开桶", async () => {
    const f = await fixture();
    await publishClassicArtifact(f);
    const submitted = await submit(f, "l01_hello");
    expect(submitted.response.status, await submitted.response.clone().text()).toBe(200);
    const body = await submitted.response.json() as AttemptResponse;
    expect(body.verdict.passed).toBe(true);
    expect(body.verdict.results.every((result) => result.visibility === "sealed")).toBe(true);
    expect([...f.content.objects.keys()].some((key) => key.includes("sealed/judges"))).toBe(false);
    // 4 个密封判题 blob；另有 1 个 legacy 整包快照也存放在 CQ_SEALED（服务端专用）。
    expect(f.sealed.puts.filter((key) => key.startsWith("blob/")).length).toBe(4);
    expect(f.sealed.puts.length).toBe(5);
  });

  it("同一 attempt 并发提交只产生一个 completion 和一次计数", async () => {
    const f = await fixture();
    const body = await attemptBody(f, "l01_hello");
    const responses = await Promise.all([1, 2].map(() =>
      f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/attempt", body, f.cookie)));
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const results = await Promise.all(responses.map((response) => response.json() as Promise<AttemptResponse>));
    expect(results[0]!.verdict.completionId).toBe(results[1]!.verdict.completionId);
    expect((await outline(f)).levels[0]!.attemptCount).toBe(1);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM progress").get()?.n).toBe(1);
  });

  it("失败不解锁，拒绝缺失 case、伪造 passed/变量/源码和过期修订", async () => {
    const f = await fixture();
    const failed = await submit(f, "l01_hello", { wrong: true });
    expect(failed.response.status).toBe(200);
    const failedBody = await failed.response.json() as AttemptResponse;
    expect(failedBody.verdict.passed).toBe(false);
    expect(failedBody.verdict.results[0]).toMatchObject({ visibility: "sealed", passed: false, reason: "output" });
    expect((await outline(f)).levels[1]!.status).toBe("locked");

    const missing = { ...failed.body, attemptId: crypto.randomUUID(), baseRevision: 1, runs: failed.body.runs.slice(1) };
    expect((await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/attempt", missing, f.cookie)).status).toBe(422);
    const forged = { ...failed.body, attemptId: crypto.randomUUID(), passed: true, variables: { greeted: true }, code: "console.log('hello')" };
    expect((await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/attempt", forged, f.cookie)).status).toBe(400);
    const stale = await attemptBody(f, "l01_hello", { revision: 0 });
    expect((await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/attempt", stale, f.cookie)).status).toBe(409);
  });
});

describe("classic 对话收尾、变量与顺序解锁", () => {
  it("服务端重放 intro/reward/outro，非法不可见选项不提交半完成状态", async () => {
    const f = await fixture();
    const submitted = await submit(f, "l01_hello", {
      introTrace: [{ nodeId: "n2", optionId: "explain" }],
    });
    const attempted = await submitted.response.json() as AttemptResponse;
    const completionId = attempted.verdict.completionId!;
    const invalid = await complete(f, "l01_hello", completionId, 1, [{ nodeId: "n3", optionId: "hint" }]);
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({ error: { code: "CLASSIC_DIALOGUE_INVALID" } });
    const pending = await outline(f);
    expect(pending.levels[0]!.status).toBe("awaiting_outro");
    expect(pending.progress.points).toBe(0);
    expect(pending.progress.variables.greeted).toBe(false);

    const finished = await complete(f, "l01_hello", completionId, 1, [{ nodeId: "n3", optionId: "continue" }]);
    expect(finished.status).toBe(200);
    const after = await outline(f);
    expect(after.levels.map((level) => level.status)).toEqual(["completed", "in_progress", "locked", "locked"]);
    expect(after.progress.points).toBe(10);
    expect(after.progress.variables).toMatchObject({ greeted: true, askedHint: true });

    const retry = await complete(f, "l01_hello", completionId, 1);
    expect(retry.status).toBe(200);
    expect((await outline(f)).progress.points).toBe(10);
  });

  it("四关全部完成后发放一次奖励，重练不重复发奖或改写变量", async () => {
    const f = await fixture();
    for (const levelId of ["l01_hello", "l02_sum", "l03_max", "l04_fizzbuzz"]) {
      const submitted = await submit(f, levelId);
      expect(submitted.response.status, levelId).toBe(200);
      const attempted = await submitted.response.json() as AttemptResponse;
      expect(attempted.verdict.passed).toBe(true);
      const before = await outline(f);
      const nextIndex = before.levels.findIndex((level) => level.id === levelId) + 1;
      if (nextIndex < before.levels.length) expect(before.levels[nextIndex]!.status).toBe("locked");
      const trace = levelId === "l04_fizzbuzz" ? [] : [{ nodeId: "n3", optionId: "continue" }];
      const finished = await complete(f, levelId, attempted.verdict.completionId!, before.progress.revision, trace);
      expect(finished.status, levelId).toBe(200);
    }
    const done = await outline(f);
    expect(done.levels.every((level) => level.status === "completed")).toBe(true);
    expect(done.progress).toMatchObject({ completed: 4, points: 100 });
    expect(done.progress.variables.courseComplete).toBe(true);

    const replay = await submit(f, "l01_hello");
    const replayed = await replay.response.json() as AttemptResponse;
    expect(replayed.verdict.passed).toBe(true);
    expect(replayed.verdict.completionId).toBeUndefined();
    const afterReplay = await outline(f);
    expect(afterReplay.progress.points).toBe(100);
    expect(afterReplay.progress.variables).toEqual(done.progress.variables);
    expect(afterReplay.levels[0]!.attemptCount).toBe(2);
    expect(afterReplay.levels[1]!.status).toBe("completed");
    const failedReplay = await submit(f, "l01_hello", { wrong: true });
    expect(failedReplay.response.status).toBe(200);
    const afterFailure = await outline(f);
    expect(afterFailure.levels[0]!.status).toBe("completed");
    expect(afterFailure.levels[0]!.attemptCount).toBe(3);
    expect(afterFailure.progress.points).toBe(100);
  });

  it("课程升级保留未改题完成记录，改题关卡回到进行中且不重复历史积分", async () => {
    const f = await fixture();
    const first = await submit(f, "l01_hello");
    const attempted = await first.response.json() as AttemptResponse;
    await complete(f, "l01_hello", attempted.verdict.completionId!, 1, [{ nodeId: "n3", optionId: "continue" }]);

    const upgraded = structuredClone(f.pack);
    const course = classicJson<Record<string, unknown>>(upgraded, "classic/course.json");
    course.version = "1.0.1";
    putClassicJson(upgraded, "classic/course.json", course);
    expect((await f.call("/api/v1/admin/courses", { pack: upgraded }, f.cookie)).status).toBe(201);
    const retained = await outline(f);
    expect(retained.levels[0]!.status).toBe("completed");
    expect(retained.progress.points).toBe(10);

    const changed = structuredClone(upgraded);
    const challenge = classicJson<Record<string, unknown>>(changed, "challenges/ch_cd_hello.json");
    challenge.id = "ch_cd_hello_v2";
    putClassicJson(changed, "challenges/ch_cd_hello_v2.json", challenge);
    const level = classicJson<Record<string, unknown>>(changed, "classic/levels/l01_hello.json");
    (level.challenge as Record<string, unknown>).challengeId = "ch_cd_hello_v2";
    putClassicJson(changed, "classic/levels/l01_hello.json", level);
    const changedCourse = classicJson<Record<string, unknown>>(changed, "classic/course.json");
    changedCourse.version = "1.0.2";
    putClassicJson(changed, "classic/course.json", changedCourse);
    expect((await f.call("/api/v1/admin/courses", { pack: changed }, f.cookie)).status).toBe(201);
    const reset = await outline(f);
    expect(reset.levels.map((item) => item.status)).toEqual(["in_progress", "locked", "locked", "locked"]);
    expect(reset.progress.points).toBe(10);
  });

  it("禁用课程后 classic 接口不可见", async () => {
    const f = await fixture();
    const disabled = await f.call("/api/v1/admin/courses/classic-demo", { enabled: false }, f.cookie, "PATCH");
    expect(disabled.status).toBe(200);
    expect((await f.call("/api/v1/courses/classic-demo/classic", undefined, f.cookie)).status).toBe(404);
  });
});
