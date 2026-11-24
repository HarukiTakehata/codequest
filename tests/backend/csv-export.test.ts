import { describe, expect, it } from "vitest";
import { rosterToCsv } from "../../src/lib/csv";

describe("P1-7 发放 CSV 公式注入防护", () => {
  it("所有单元格统一给公式前缀加文本标记，正常值保持不变", () => {
    const csv = rosterToCsv([
      {
        username: "alice", email: "+2+5@example.com", display_name: "Alice",
        password: "alice-password-123", class_name: "Class A",
      },
      {
        username: "bob", email: "-cmd@example.com", display_name: "Bob",
        password: "=SUM(1,2)", class_name: "@class",
      },
      {
        username: "carol", email: "carol@example.test", display_name: "Carol",
        password: "carol-password-123", class_name: null,
      },
    ]);
    const lines = csv.replace(/^\uFEFF/, "").trimEnd().split("\n");
    expect(lines[0]).toBe("username,email,display_name,password,class_name");
    expect(lines[1]).toBe("alice,'+2+5@example.com,Alice,alice-password-123,Class A");
    expect(lines[2]).toBe("bob,'-cmd@example.com,Bob,\"'=SUM(1,2)\",'@class");
    expect(lines[3]).toBe("carol,carol@example.test,Carol,carol-password-123,");
  });
});
