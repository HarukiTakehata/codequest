import { describe, expect, it } from "vitest";
import { getTranslator } from "@codequest/i18n";
import { LocalizedError } from "../../apps/admin/src/api";
import { parseCoursePack } from "../../apps/admin/src/lib/course-pack";

const classicCourse = {
  schemaVersion: 1,
  courseKind: "classic",
  id: "classic-demo",
  slug: "classic-demo",
  title: "第一行代码",
  summary: "从输出一行文字开始。",
  langs: ["javascript"],
  difficulty: "beginner",
  version: "1.0.0",
};

function packWith(course: unknown = classicCourse, extra: Record<string, string> = {}): string {
  return JSON.stringify({
    "classic/course.json": JSON.stringify(course),
    "classic/levels/l01_hello.json": JSON.stringify({ id: "l01_hello" }),
    ...extra,
  });
}

function errorKey(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(LocalizedError);
    return (error as LocalizedError).messageKey;
  }
  throw new Error("expected parseCoursePack to throw");
}

describe("管理端 classic 课程包上传预检", () => {
  it("选择 classic 包时读取 classic/course.json 元数据", () => {
    const { pack, metadata } = parseCoursePack(packWith(undefined, {
      "classic/dialogues/intro.json": "{}",
      "media/cover.png": "base64",
      "licenses/course.json": "{}",
    }));
    expect(Object.keys(pack)).toContain("classic/course.json");
    expect(metadata).toEqual({
      id: "classic-demo",
      slug: "classic-demo",
      title: "第一行代码",
      summary: "从输出一行文字开始。",
      langs: ["javascript"],
      difficulty: "beginner",
      version: "1.0.0",
    });
  });

  it("拒绝 RPGJS project.json 与地图/事件目录", () => {
    expect(errorKey(() => parseCoursePack(JSON.stringify({ "project.json": "{}" }))))
      .toBe("coursePack.rpgjsRemoved");
    expect(errorKey(() => parseCoursePack(packWith(undefined, { "maps/demo.tmx": "<map/>" }))))
      .toBe("coursePack.rpgjsRemoved");
    expect(errorKey(() => parseCoursePack(packWith(undefined, { "events/demo.json": "{}" }))))
      .toBe("coursePack.rpgjsRemoved");
  });

  it("拒绝根 course.json/start.txt、缺失入口与混合包", () => {
    expect(errorKey(() => parseCoursePack(JSON.stringify({ "course.json": "{}" }))))
      .toBe("coursePack.legacyRemoved");
    expect(errorKey(() => parseCoursePack(JSON.stringify({ "start.txt": "story" }))))
      .toBe("coursePack.legacyRemoved");
    expect(errorKey(() => parseCoursePack(JSON.stringify({ "classic/levels/l01.json": "{}" }))))
      .toBe("coursePack.missingClassicEntry");
    expect(errorKey(() => parseCoursePack(packWith(undefined, { "project.json": "{}" }))))
      .toBe("coursePack.rpgjsRemoved");
  });

  it("拒绝不是 classic 或字段不完整的 course.json", () => {
    expect(errorKey(() => parseCoursePack(packWith({ ...classicCourse, courseKind: "rpgjs" }))))
      .toBe("coursePack.invalidClassicEntry");
    const { summary: _summary, ...withoutSummary } = classicCourse;
    expect(errorKey(() => parseCoursePack(packWith(withoutSummary))))
      .toBe("coursePack.invalidClassicEntry");
    expect(errorKey(() => parseCoursePack(packWith({ ...classicCourse, langs: [] }))))
      .toBe("coursePack.invalidClassicEntry");
    expect(errorKey(() => parseCoursePack(packWith({ ...classicCourse, difficulty: "expert" }))))
      .toBe("coursePack.invalidClassicEntry");
  });

  it("上传对话框使用 classic 文案并调用统一预检", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../../apps/admin/src/components/PackUploadDialog.tsx", import.meta.url), "utf8");
    expect(source).toContain("parseCoursePack");
    expect(source).not.toContain("project.json");
    const zh = getTranslator("zh");
    expect(zh("coursePack.dropDescription")).toContain("classic/course.json");
    expect(zh("coursePack.dropDescription")).not.toContain("project.json");
    expect(getTranslator("en")("coursePack.missingClassicEntry")).toContain("classic/course.json");
  });
});
