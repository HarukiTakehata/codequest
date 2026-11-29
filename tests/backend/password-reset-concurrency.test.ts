import { afterEach, expect, it } from "vitest";
import {
  CapturingMailTransport, fixture, login, NEW_PASSWORD, resetToken, seedUser, userRow,
} from "./password-reset-fixture";
import type { SqliteD1 } from "../helpers/sqlite-d1";

const dbs: SqliteD1[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.sqlite.close(); });

it("同一 token 并发重置只有一方成功，且密码/会话/审计只变更一次", async () => {
  const transport = new CapturingMailTransport();
  const f = fixture({}, transport);
  dbs.push(f.db);
  const user = await seedUser(f);
  const cookie = await login(f, user);
  await f.call("/api/v1/auth/forgot-password", { email: user.email });
  const token = resetToken(transport.messages[0]);
  const body = { token, new_password: NEW_PASSWORD };
  const responses = await Promise.all([
    f.call("/api/v1/auth/reset-password", body),
    f.call("/api/v1/auth/reset-password", body),
  ]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 400]);
  const failed = responses.find((response) => response.status === 400)!;
  expect((await failed.json() as { error: { code: string } }).error.code).toBe("INVALID_RESET_TOKEN");
  expect(userRow(f, user.id).auth_version).toBe(2);
  expect((await f.call("/api/v1/auth/me", undefined, { cookie })).status).toBe(401);
  expect(f.db.sqlite.prepare("SELECT used_at FROM password_resets").get()?.used_at).not.toBeNull();
  expect(f.db.sqlite.prepare("SELECT COUNT(*) n FROM user_auth_events WHERE event_type = 'password_reset'").get()?.n)
    .toBe(1);
});
