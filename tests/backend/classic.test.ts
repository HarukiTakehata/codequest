import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/index";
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
    checks?: Array<{ checkId: string; passed: boolean }>;
  } = {},
) {
  const current = await outline(f);
  return {
    attemptId: options.attemptId ?? crypto.randomUUID(), courseVersion: "1.0.0",
    baseRevision: options.revision ?? current.progress.revision,
    levelId, challengeId: challengeIds[levelId]!, codeHash: options.codeHash ?? "a".repeat(64),
    introTrace: options.introTrace ?? (levelId === "l01_hello" ? [{ nodeId: "n2", optionId: "ready" }] : []),
    runs: runsFor(levelId, options.wrong),
    checks: options.checks ?? [],
  };
}

function c2wPack(): Record<string, string> {
  const pack = classicDemoPack();
  const course = classicJson<Record<string, unknown>>(pack, "classic/course.json");
  course.c2wMode = true;
  putClassicJson(pack, "classic/course.json", course);
  for (const challengeId of Object.values(challengeIds)) {
    const challenge = classicJson<Record<string, unknown>>(pack, `challenges/${challengeId}.json`);
    challenge.c2w = {
      command: ["true"],
      runtimeChecks: [{ id: "c_port", name: "8080 端口开放", check: { kind: "port-listening", port: 8080, protocol: "tcp" } }],
    };
    putClassicJson(pack, `challenges/${challengeId}.json`, challenge);
  }
  return pack;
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
    expect(text).toContain('"testCases"');
    expect(text).toContain('"expected":"hello\\n"');
    expect(text).toContain('"visibility":"title"');
    expect(text).not.toContain("密封");
    expect(text).not.toContain('"sealed"');
    expect(text).not.toContain('"token"');
    expect(text).not.toContain('"judge"');
  });

  it("关卡详情下发课程文档", async () => {
    const pack = classicDemoPack();
    const level = classicJson<Record<string, unknown>>(pack, "classic/levels/l01_hello.json");
    level.teacherContent = "## 课程文档\n\n先阅读再答题。";
    putClassicJson(pack, "classic/levels/l01_hello.json", level);
    const f = await fixture(pack);
    const detail = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello", undefined, f.cookie);
    expect(detail.status).toBe(200);
    const body = await detail.json() as { level: { teacherContent?: string } };
    expect(body.level.teacherContent).toBe("## 课程文档\n\n先阅读再答题。");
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

  it("纯剧情关没有挑战也可通过对话直接完成并解锁下一关", async () => {
    const narrativePack = classicDemoPack();
    const level = classicJson<Record<string, unknown>>(narrativePack, "classic/levels/l01_hello.json");
    delete level.challenge;
    putClassicJson(narrativePack, "classic/levels/l01_hello.json", level);
    const f = await fixture(narrativePack);
    const before = await outline(f);
    const detail = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello", undefined, f.cookie);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ challenge: null, testCases: [] });
    const completionId = crypto.randomUUID();
    const started = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/narrative", {
      completionId, baseRevision: before.progress.revision,
      introTrace: [{ nodeId: "n2", optionId: "ready" }],
    }, f.cookie);
    expect(started.status).toBe(200);
    expect(await started.json()).toMatchObject({ completion: null, outroDialogueId: "d_level_outro" });
    const pending = await outline(f);
    expect(pending.levels[0]!.status).toBe("awaiting_outro");
    expect(pending.progress.points).toBe(0);

    const finished = await complete(f, "l01_hello", completionId, pending.progress.revision, [{ nodeId: "n3", optionId: "continue" }]);
    expect(finished.status).toBe(200);
    const done = await outline(f);
    expect(done.levels.map((item) => item.status)).toEqual(["completed", "in_progress", "locked", "locked"]);
    expect(done.progress.points).toBe(10);
    expect(done.progress.variables.greeted).toBe(true);
  });

  it("无结语的纯剧情关一次完成", async () => {
    const narrativePack = classicDemoPack();
    const level = classicJson<Record<string, unknown>>(narrativePack, "classic/levels/l01_hello.json");
    delete level.challenge;
    (level.dialogue as Record<string, unknown>).outroDialogueId = undefined;
    putClassicJson(narrativePack, "classic/levels/l01_hello.json", level);
    const f = await fixture(narrativePack);
    const before = await outline(f);
    const completionId = crypto.randomUUID();
    const started = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/narrative", {
      completionId, baseRevision: before.progress.revision,
      introTrace: [{ nodeId: "n2", optionId: "ready" }],
    }, f.cookie);
    expect(started.status).toBe(200);
    expect(await started.json()).toMatchObject({ completion: { completionId, levelId: "l01_hello" } });
    const done = await outline(f);
    expect(done.levels[0]!.status).toBe("completed");
    expect(done.levels[1]!.status).toBe("in_progress");
    expect(done.progress.points).toBe(10);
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

describe("classic c2w 组合判定", () => {
  it("stdio 用例与 runtimeChecks 必须同时通过", async () => {
    const f = await fixture(c2wPack());
    const missing = await attemptBody(f, "l01_hello");
    const missingResponse = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/attempt", missing, f.cookie);
    expect(missingResponse.status).toBe(422);
    expect(await missingResponse.json()).toMatchObject({ error: { code: "CLASSIC_JUDGE_MISMATCH" } });

    const duplicate = await attemptBody(f, "l01_hello", {
      checks: [{ checkId: "c_port", passed: true }, { checkId: "c_port", passed: true }],
    });
    expect((await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello/attempt", duplicate, f.cookie)).status).toBe(422);

    const failed = await submit(f, "l01_hello", { checks: [{ checkId: "c_port", passed: false }] });
    expect(failed.response.status).toBe(200);
    const failedBody = await failed.response.json() as AttemptResponse & { verdict: { checks: Array<{ checkId: string; passed: boolean }> } };
    expect(failedBody.verdict.passed).toBe(false);
    expect(failedBody.verdict.completionId).toBeUndefined();
    expect(failedBody.verdict.checks).toEqual([{ checkId: "c_port", passed: false }]);

    const passed = await submit(f, "l01_hello", { checks: [{ checkId: "c_port", passed: true }] });
    expect(passed.response.status).toBe(200);
    const passedBody = await passed.response.json() as AttemptResponse & { verdict: { checks: Array<{ checkId: string; passed: boolean }> } };
    expect(passedBody.verdict).toMatchObject({ passed: true, score: 100 });
    expect(passedBody.verdict.completionId).toEqual(expect.any(String));
    expect(passedBody.verdict.checks).toEqual([{ checkId: "c_port", passed: true }]);
  });
});

describe("classic attempt 幂等与测试用例可见性", () => {
  it("通过后进入 awaiting_outro，下一关仍锁定，幂等重试不重复计数", async () => {
    const f = await fixture();
    const first = await submit(f, "l01_hello");
    expect(first.response.status).toBe(200);
    const body = await first.response.json() as AttemptResponse;
    expect(body.verdict).toMatchObject({ passed: true, score: 100 });
    expect(body.verdict.completionId).toEqual(expect.any(String));
    expect(body.verdict.results).toHaveLength(2);
    const [publicResult, titleResult] = body.verdict.results;
    expect(publicResult).toMatchObject({ visibility: "public", passed: true, reason: "ok", expected: "hello\n" });
    expect(publicResult).toHaveProperty("diff");
    expect(titleResult).toMatchObject({ visibility: "title", passed: true, reason: "ok" });
    expect(titleResult).not.toHaveProperty("expected");
    expect(titleResult).not.toHaveProperty("diff");
    expect(titleResult).not.toHaveProperty("name");
    expect(titleResult).not.toHaveProperty("weight");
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

  it("全公开返回 expected/diff，半公开只返回通过状态，非公开只返回聚合结果", async () => {
    const f = await fixture();
    const submitted = await submit(f, "l02_sum", { wrong: true });
    expect(submitted.response.status).toBe(403);
    // Unlock l02 through the normal path first.
    const first = await submit(f, "l01_hello");
    const firstBody = await first.response.json() as AttemptResponse;
    await complete(f, "l01_hello", firstBody.verdict.completionId!, 1, [{ nodeId: "n3", optionId: "continue" }]);
    const second = await submit(f, "l02_sum", { wrong: true });
    expect(second.response.status).toBe(200);
    const body = await second.response.json() as AttemptResponse;
    const publicResults = body.verdict.results.filter((result) => result.visibility === "public");
    const titleResults = body.verdict.results.filter((result) => result.visibility === "title");
    const hiddenResults = body.verdict.results.filter((result) => result.visibility === "hidden");
    expect(publicResults.length).toBeGreaterThan(0);
    expect(titleResults.length).toBeGreaterThan(0);
    expect(hiddenResults.length).toBeGreaterThan(0);
    expect(publicResults[0]).toHaveProperty("expected");
    expect(publicResults[0]).toHaveProperty("diff");
    for (const result of [...titleResults, ...hiddenResults]) {
      expect(result).not.toHaveProperty("expected");
      expect(result).not.toHaveProperty("diff");
      expect(result).not.toHaveProperty("name");
    }
    expect(JSON.stringify(body.verdict.results)).not.toContain("密封");
  });

  it("关卡详情只下发可运行的测试数据，半公开与非公开不泄露期望输出", async () => {
    const f = await fixture();
    const detail = await f.call("/api/v1/courses/classic-demo/classic/levels/l01_hello", undefined, f.cookie);
    expect(detail.status).toBe(200);
    const body = await detail.json() as { testCases: Array<Record<string, unknown>> };
    const publicCase = body.testCases.find((test) => test.visibility === "public")!;
    const titleCase = body.testCases.find((test) => test.visibility === "title")!;
    expect(publicCase).toMatchObject({ expected: "hello\n", visibility: "public" });
    expect(titleCase).toMatchObject({ name: "忽略输入断言", visibility: "title" });
    expect(titleCase).not.toHaveProperty("expected");
    expect(titleCase).not.toHaveProperty("mode");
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
    expect(failedBody.verdict.results[0]).toMatchObject({ visibility: "public", passed: false, reason: "output" });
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
