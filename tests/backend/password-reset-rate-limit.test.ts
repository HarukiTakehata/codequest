import { afterEach, describe, expect, it } from "vitest";
import { CapturingMailTransport, fixture, seedUser } from "./password-reset-fixture";
import type { SqliteD1 } from "../helpers/sqlite-d1";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });
const make = () => {
  const transport = new CapturingMailTransport();
  const f = fixture({}, transport);
  dbs.push(f.db);
  return { ...f, transport };
};
const forgot = (f: ReturnType<typeof make>, email: string, ip = "203.0.113.10") =>
  f.call("/api/v1/auth/forgot-password", { email }, { ip });

describe("忘记密码 D1 限流", () => {
  it("同邮箱 5 次/15 分钟，超限仍 200 但不发送", async () => {
    const f = make();
    await seedUser(f);
    for (let index = 0; index < 6; index++) {
      const response = await forgot(f, "learner@example.test");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    }
    expect(f.transport.messages).toHaveLength(5);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM user_auth_events WHERE event_type = 'password_reset_requested'").get()?.n)
      .toBe(6);
  });

  it("同 IP 所有邮箱合计 10 次/15 分钟，未知邮箱也计数", async () => {
    const f = make();
    await seedUser(f);
    expect((await forgot(f, "learner@example.test")).status).toBe(200);
    for (let index = 0; index < 9; index++) {
      expect((await forgot(f, `missing-${index}@example.test`)).status).toBe(200);
    }
    expect((await forgot(f, "learner@example.test")).status).toBe(200);
    expect(f.transport.messages).toHaveLength(1);
    expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM password_resets").get()?.n).toBe(1);
  });

  it("滑动窗口外的请求不占额度", async () => {
    const f = make();
    await seedUser(f);
    for (let index = 0; index < 5; index++) await forgot(f, "learner@example.test");
    f.db.sqlite.prepare("UPDATE user_auth_events SET created_at = '2000-01-01T00:00:00.000Z'").run();
    expect((await forgot(f, "learner@example.test")).status).toBe(200);
    expect(f.transport.messages).toHaveLength(6);
  });
});
