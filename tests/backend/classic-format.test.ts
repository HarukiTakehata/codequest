import { describe, expect, it } from "vitest";
import { replayClassicDialogue } from "../../src/lib/classic/dialogue-runtime.ts";
import { assertValidClassicPack, validateClassicPack } from "../../src/lib/classic/validate.ts";
import { classicDemoPack, classicJson, putClassicJson } from "./classic-fixtures";

function editJson(
  pack: Record<string, string>, path: string, edit: (value: Record<string, unknown>) => void,
): void {
  const value = classicJson<Record<string, unknown>>(pack, path);
  edit(value);
  putClassicJson(pack, path, value);
}

function codes(pack: Record<string, string>): string[] {
  return validateClassicPack(pack).issues.map((issue) => issue.code);
}

describe("classic 课程格式校验", () => {
  it("接受四关示例并汇总隐藏用例", () => {
    const result = validateClassicPack(classicDemoPack());
    expect(result.ok).toBe(true);
    expect(result.stats).toMatchObject({ levels: 4, dialogues: 3, challenges: 4, hiddenCases: 7 });
  });

  it("接受关卡课程文档并限制长度", () => {
    const valid = classicDemoPack();
    editJson(valid, "classic/levels/l01_hello.json", (level) => {
      level.teacherContent = "## 提示\n\n先输出 hello。";
    });
    expect(validateClassicPack(valid).ok).toBe(true);

    const tooLong = classicDemoPack();
    editJson(tooLong, "classic/levels/l01_hello.json", (level) => {
      level.teacherContent = "x".repeat(20_001);
    });
    expect(codes(tooLong)).toContain("CLASSIC_SCHEMA_INVALID");
  });

  it("默认关闭课程级 c2w 模式并要求开启后配置运行命令", () => {
    const defaults = classicDemoPack();
    editJson(defaults, "classic/course.json", (course) => { delete course.c2wMode; });
    expect(validateClassicPack(defaults).ok).toBe(true);

    const missingCommand = classicDemoPack();
    editJson(missingCommand, "classic/course.json", (course) => { course.c2wMode = true; });
    expect(codes(missingCommand)).toContain("CHALLENGE_INVALID");

    const c2w = classicDemoPack();
    editJson(c2w, "classic/course.json", (course) => { course.c2wMode = true; });
    for (const path of ["ch_cd_hello", "ch_cd_sum", "ch_cd_max", "ch_cd_fizzbuzz"]) {
      editJson(c2w, `challenges/${path}.json`, (challenge) => {
        challenge.c2w = {
          command: ["sh", "-c", "sh /workspace/answer.sh"],
          runtimeChecks: [{ id: "c_port", check: { kind: "port-listening", port: 8080, protocol: "tcp" } }],
        };
      });
    }
    expect(validateClassicPack(c2w).ok).toBe(true);

    const invalid = classicDemoPack();
    editJson(invalid, "classic/course.json", (course) => { course.c2wMode = "yes"; });
    expect(codes(invalid)).toContain("CLASSIC_SCHEMA_INVALID");
  });

  it("接受课程级说话人副标题并拒绝超长副标题", () => {
    const valid = classicDemoPack();
    editJson(valid, "classic/course.json", (course) => {
      ((course.speakers as Array<Record<string, unknown>>)[0]!).subtitle = "编程引路人";
    });
    expect(validateClassicPack(valid).ok).toBe(true);

    const invalid = classicDemoPack();
    editJson(invalid, "classic/course.json", (course) => {
      ((course.speakers as Array<Record<string, unknown>>)[0]!).subtitle = "x".repeat(121);
    });
    expect(codes(invalid)).toContain("CLASSIC_SCHEMA_INVALID");
  });

  it("接受无挑战的纯剧情关卡", () => {
    const narrative = classicDemoPack();
    editJson(narrative, "classic/levels/l01_hello.json", (level) => { delete level.challenge; });
    const result = validateClassicPack(narrative);
    expect(result.ok).toBe(true);
    expect(result.stats.challenges).toBe(4);
  });

  it("拒绝缺失关卡、重复顺序、未知字段和超长对话文本", () => {
    const missing = classicDemoPack();
    delete missing["classic/levels/l02_sum.json"];
    expect(codes(missing)).toContain("CLASSIC_LEVEL_ORDER_INVALID");

    const duplicate = classicDemoPack();
    editJson(duplicate, "classic/course.json", (course) => {
      (course.levelOrder as string[]).push("l01_hello");
    });
    expect(codes(duplicate)).toContain("CLASSIC_SCHEMA_INVALID");

    const unknown = classicDemoPack();
    editJson(unknown, "classic/levels/l01_hello.json", (level) => { level.passed = true; });
    expect(codes(unknown)).toContain("CLASSIC_SCHEMA_INVALID");

    const long = classicDemoPack();
    editJson(long, "classic/dialogues/d01_intro.json", (dialogue) => {
      ((dialogue.nodes as Array<Record<string, unknown>>)[0]!).text = "x".repeat(4001);
    });
    expect(codes(long)).toContain("CLASSIC_SCHEMA_INVALID");

    const challenge = classicDemoPack();
    editJson(challenge, "classic/levels/l01_hello.json", (level) => {
      (level.challenge as Record<string, unknown>).challengeId = "missing";
    });
    expect(codes(challenge)).toContain("CHALLENGE_INVALID");
  });

  it("拒绝对话环、孤立节点、缺失引用和缺少无条件选项", () => {
    const cycle = classicDemoPack();
    editJson(cycle, "classic/dialogues/d01_intro.json", (dialogue) => {
      ((dialogue.nodes as Array<Record<string, unknown>>)[3]!).next = "n2";
    });
    expect(codes(cycle)).toContain("CLASSIC_DIALOGUE_GRAPH_INVALID");

    const isolated = classicDemoPack();
    editJson(isolated, "classic/dialogues/d01_intro.json", (dialogue) => {
      (dialogue.nodes as unknown[]).push({ id: "orphan", type: "line", text: "孤立", next: "n5" });
    });
    expect(codes(isolated)).toContain("CLASSIC_DIALOGUE_GRAPH_INVALID");

    const broken = classicDemoPack();
    editJson(broken, "classic/levels/l01_hello.json", (level) => {
      (level.dialogue as Record<string, unknown>).introDialogueId = "missing";
    });
    expect(codes(broken)).toContain("CLASSIC_DIALOGUE_GRAPH_INVALID");

    const conditional = classicDemoPack();
    editJson(conditional, "classic/dialogues/d01_intro.json", (dialogue) => {
      const choice = (dialogue.nodes as Array<{ type: string; options?: unknown[] }>).find((node) => node.type === "choice")!;
      choice.options = [{ id: "only", text: "唯一", conditions: [{ kind: "var", key: "greeted", op: "eq", value: true }], next: "n4" }];
    });
    expect(codes(conditional)).toContain("CLASSIC_DIALOGUE_GRAPH_INVALID");
  });

  it("拒绝未知变量、无 levelPassed 的条件解锁和超深条件", () => {
    const variable = classicDemoPack();
    editJson(variable, "classic/dialogues/d01_intro.json", (dialogue) => {
      const set = (dialogue.nodes as Array<Record<string, unknown>>).find((node) => node.type === "set")!;
      (set.writes as Array<Record<string, unknown>>)[0]!.key = "missing";
    });
    expect(codes(variable)).toContain("CLASSIC_VARIABLE_INVALID");

    const unlock = classicDemoPack();
    editJson(unlock, "classic/levels/l04_fizzbuzz.json", (level) => {
      (level.unlock as Record<string, unknown>).conditions = [{ kind: "var", key: "canCount", op: "eq", value: true }];
    });
    expect(codes(unlock)).toContain("CLASSIC_UNLOCK_INVALID");

    const deep = classicDemoPack();
    editJson(deep, "classic/levels/l04_fizzbuzz.json", (level) => {
      let condition: unknown = { kind: "levelPassed", levelId: "l03_max" };
      for (let index = 0; index < 8; index += 1) condition = { kind: "not", condition };
      (level.unlock as Record<string, unknown>).conditions = [condition];
    });
    expect(codes(deep)).toContain("CLASSIC_VARIABLE_INVALID");
  });

  it("拒绝混装、遗留入口、非法可见性和缺许可媒体", () => {
    const mixed = { ...classicDemoPack(), "project.json": "{}" };
    expect(codes(mixed)).toContain("INVALID_PACK");
    expect(codes({ ...classicDemoPack(), "course.json": "{}" })).toContain("INVALID_PACK");

    const visibility = classicDemoPack();
    editJson(visibility, "challenges/ch_cd_hello.json", (challenge) => {
      ((challenge.testCases as Array<Record<string, unknown>>)[0]!).visibility = "secret";
    });
    expect(codes(visibility)).toContain("CHALLENGE_INVALID");

    const media = { ...classicDemoPack(), "media/mentor.svg": "<svg/>" };
    expect(codes(media)).toContain("E_LICENSE_MISSING");
  });

  it("接受按语言区分的初始代码并拒绝未知语言键", () => {
    const valid = classicDemoPack();
    editJson(valid, "challenges/ch_cd_hello.json", (challenge) => {
      challenge.templates = { python: 'print("hello")\n' };
    });
    expect(validateClassicPack(valid).ok).toBe(true);

    const invalid = classicDemoPack();
    editJson(invalid, "challenges/ch_cd_hello.json", (challenge) => {
      challenge.templates = { ruby: 'puts "hello"' };
    });
    expect(codes(invalid)).toContain("CHALLENGE_INVALID");
  });

  it("接受对话节点上的细化引导目标，拒绝已移除和未知目标", () => {
    for (const target of ["levels", "level", "overview", "document", "problem", "editor", "actions", "goals", "testcases", "judge", "result"]) {
      const valid = classicDemoPack();
      editJson(valid, "classic/dialogues/d01_intro.json", (dialogue) => {
        ((dialogue.nodes as Array<Record<string, unknown>>)[0]!).guide = { target, title: "引导" };
      });
      expect(validateClassicPack(valid).ok, target).toBe(true);
    }

    for (const target of ["dialogue", "unknown"]) {
      const invalid = classicDemoPack();
      editJson(invalid, "classic/dialogues/d01_intro.json", (dialogue) => {
        ((dialogue.nodes as Array<Record<string, unknown>>)[0]!).guide = { target };
      });
      expect(codes(invalid), target).toContain("CLASSIC_SCHEMA_INVALID");
    }
  });

  it("接受 shell term/script，拒绝 explore 并保留测试用例约束", () => {
    const script = classicDemoPack();
    editJson(script, "classic/course.json", (course) => { (course.langs as string[]).push("shell"); });
    editJson(script, "challenges/ch_cd_hello.json", (challenge) => {
      challenge.lang = "shell"; challenge.mode = "term"; challenge.termMode = "script";
    });
    expect(validateClassicPack(script).ok).toBe(true);
    editJson(script, "challenges/ch_cd_hello.json", (challenge) => { challenge.termMode = "explore"; });
    expect(codes(script)).toContain("CHALLENGE_INVALID");

    const empty = classicDemoPack();
    editJson(empty, "challenges/ch_cd_hello.json", (challenge) => { challenge.testCases = []; });
    expect(codes(empty)).toContain("CHALLENGE_INVALID");

    const duplicate = classicDemoPack();
    editJson(duplicate, "challenges/ch_cd_hello.json", (challenge) => {
      const cases = challenge.testCases as Array<Record<string, unknown>>;
      cases[1]!.id = cases[0]!.id;
    });
    expect(codes(duplicate)).toContain("CHALLENGE_INVALID");
  });
});

describe("classic 对话权威重放", () => {
  it("按选项轨迹执行 set，并拒绝跳节点、伪造不可见选项和多余轨迹", () => {
    const pack = assertValidClassicPack(classicDemoPack());
    const intro = pack.dialogues.d01_intro!;
    expect(replayClassicDialogue(intro, pack.course.variables, [{ nodeId: "n2", optionId: "explain" }], () => false).askedHint).toBe(true);
    expect(() => replayClassicDialogue(intro, pack.course.variables, [], () => false)).toThrow(/选项轨迹/);
    expect(() => replayClassicDialogue(intro, pack.course.variables, [{ nodeId: "n2", optionId: "missing" }], () => false)).toThrow(/未知选项/);

    const outro = pack.dialogues.d_level_outro!;
    const variables = { ...pack.course.variables, greeted: true, askedHint: true };
    expect(() => replayClassicDialogue(outro, variables, [{ nodeId: "n3", optionId: "hint" }], () => true)).toThrow(/不可见/);
    expect(() => replayClassicDialogue(intro, pack.course.variables, [
      { nodeId: "n2", optionId: "ready" }, { nodeId: "n2", optionId: "ready" },
    ], () => false)).toThrow(/多余/);
  });
});
