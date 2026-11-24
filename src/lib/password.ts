import { base64UrlToBytes, bytesToBase64Url, constantTimeEqual } from "./crypto";

// Cloudflare Workers WebCrypto 上限 100k（boardroom docs/auth.md 同款约束）。
const ITERATIONS = 100_000;
const KEY_BYTES = 32;
/** 固定盐仅用于用户不存在时的等时校验；与任何真实账号的盐无关。 */
const DUMMY_SALT = new Uint8Array([
  0x63, 0x6f, 0x64, 0x65, 0x71, 0x75, 0x65, 0x73,
  0x74, 0x2d, 0x64, 0x75, 0x6d, 0x6d, 0x79, 0x21,
]);

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password) as unknown as BufferSource, "PBKDF2", false, ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as unknown as BufferSource, iterations, hash: "SHA-256" }, key, KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(hash)}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 100_000) return false;
  try {
    const salt = base64UrlToBytes(parts[2]!);
    return constantTimeEqual(parts[3]!, bytesToBase64Url(await derive(password, salt, iterations)));
  } catch {
    return false;
  }
}

/**
 * 用户不存在（或没有密码哈希）时也消耗一次固定参数的 PBKDF2，
 * 避免通过响应耗时判断账号是否存在。返回值恒为 false。
 */
export async function verifyDummyPassword(password: string): Promise<false> {
  try {
    await derive(password, DUMMY_SALT, ITERATIONS);
  } catch { /* 与真实校验一致：失败也返回 false。 */ }
  return false;
}

export function validatePassword(password: string): string | null {
  if (password.length < 10) return "密码至少 10 个字符";
  if (password.length > 200) return "密码最多 200 个字符";
  return null;
}

export function temporaryPassword(): string {
  // 固定字母前缀同时避免 base64url 的 '-' 前缀被电子表格当作公式。
  return `Cq!${bytesToBase64Url(crypto.getRandomValues(new Uint8Array(12)))}`;
}
