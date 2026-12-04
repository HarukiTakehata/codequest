import { describe, expect, it } from "vitest";
import { decodeCsvBytes } from "../../apps/admin/src/lib/csv-encoding";
import { parseRoster } from "../../src/lib/csv";

const encoder = new TextEncoder();
const GBK_CLASS = Uint8Array.from([0xb8, 0xdf, 0xd2, 0xbb, 0xa3, 0xa8, 0x31, 0xa3, 0xa9, 0xb0, 0xe0]);

function concat(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function utf16leWithBom(text: string): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xff;
  bytes[1] = 0xfe;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    bytes[2 + index * 2] = code & 0xff;
    bytes[3 + index * 2] = code >> 8;
  }
  return bytes;
}

describe("CSV 上传编码", () => {
  it("UTF-8 中文保持原样", () => {
    const text = "username,email,display_name,class_name\nalice,,Alice,高一（1）班\n";
    expect(decodeCsvBytes(encoder.encode(text))).toBe(text);
  });

  it("中文 Windows Excel 导出的 GBK/GB18030 名单可正确解码", () => {
    const head = encoder.encode("username,email,display_name,class_name\nalice,,Alice,");
    const decoded = decodeCsvBytes(concat(head, GBK_CLASS, encoder.encode("\n")));
    expect(decoded).toContain("高一（1）班");
    expect(parseRoster(decoded)[0]).toMatchObject({ username: "alice", class_name: "高一（1）班" });
  });

  it("支持带 BOM 的 UTF-16LE 名单", () => {
    const text = "username,email,display_name,class_name\nalice,,Alice,高一（1）班\n";
    expect(decodeCsvBytes(utf16leWithBom(text))).toBe(text);
    expect(parseRoster(decodeCsvBytes(utf16leWithBom(text)))[0]).toMatchObject({ class_name: "高一（1）班" });
  });

  it("ASCII 名单不受编码回退影响", () => {
    const text = "username,email,display_name\nalice,alice@example.test,Alice\n";
    expect(decodeCsvBytes(encoder.encode(text))).toBe(text);
  });
});
