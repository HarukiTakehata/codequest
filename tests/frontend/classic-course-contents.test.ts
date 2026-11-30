import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@codequest/i18n";
import type { ClassicOutline } from "../../apps/web/src/api";
import { ClassicCourseContents } from "../../apps/web/src/components/ClassicCourseContents";

const outline: ClassicOutline = {
  course: { id: "classic-demo", slug: "classic-demo", title: "经典课程", summary: "", langs: ["javascript"], difficulty: "beginner", version: 1, kind: "classic" },
  chapters: [
    { id: "ch1", title: "第一章", summary: "基础", levelIds: ["l1", "l2"], completed: 0, total: 2 },
    { id: "ch2", title: "第二章", levelIds: ["l3"], completed: 0, total: 1 },
  ],
  levels: [
    { id: "l1", chapterId: "ch1", order: 1, title: "已完成关卡", objective: "复习", lang: "javascript", rewardPoints: 10, status: "completed", attemptCount: 1, bestScore: 100 },
    { id: "l2", chapterId: "ch1", order: 2, title: "当前关卡", objective: "继续学习", estimatedMinutes: 15, lang: "python", rewardPoints: 20, status: "in_progress", attemptCount: 2 },
    { id: "l3", chapterId: "ch2", order: 3, title: "锁定关卡", objective: "稍后开放", lang: "java", rewardPoints: 30, status: "locked", attemptCount: 0, unlockReason: "previous_level" },
  ],
  progress: { revision: 4, currentLevelId: "l2", completed: 1, total: 3, points: 10, variables: {} },
};

function renderContents(open = true, locale: "zh" | "en" = "zh") {
  return renderToStaticMarkup(createElement(I18nProvider, { initialLocale: locale },
    createElement(ClassicCourseContents, { outline, levelId: "l2", open, onClose: () => undefined, onLevelChange: () => undefined }),
  ));
}

describe("classic learner contents", () => {
  it("groups levels by chapter and derives progress from current level statuses", () => {
    const html = renderContents();
    expect(html).toContain('data-testid="classic-toc"');
    expect(html).toContain('data-chapter-id="ch1"');
    expect(html).toContain('data-chapter-id="ch2"');
    expect(html).toContain("第一章");
    expect(html).toContain("第二章");
    expect(html).toContain("1/2 已完成");
    expect(html).toContain('max="2" value="1"');
    expect(html.indexOf("已完成关卡")).toBeLessThan(html.indexOf("当前关卡"));
    expect(html.indexOf("当前关卡")).toBeLessThan(html.indexOf("锁定关卡"));
  });

  it("marks the selected level, keeps locked levels focusable and exposes their reason", () => {
    const html = renderContents();
    expect(html).toMatch(/data-testid="classic-level-l2"[^>]*aria-current="page"/);
    expect(html).toContain('classic-level-index" aria-hidden="true">02');
    expect(html).toContain("约 15 分钟");
    expect(html).toMatch(/data-testid="classic-level-l3"[^>]*aria-disabled="true"/);
    expect(html).not.toMatch(/data-testid="classic-level-l3"[^>]*\sdisabled=/);
    expect(html).toContain("完成上一关后解锁。");
  });

  it("exposes its closed state and localizes the contents heading", () => {
    const closed = renderContents(false);
    expect(closed).toContain('class="classic-sidebar"');
    expect(closed).not.toContain("classic-sidebar is-open");
    const english = renderContents(true, "en");
    expect(english).toContain("Contents");
    expect(english).toContain("Close contents");
    expect(english).toContain("1/2 completed");
  });
});
