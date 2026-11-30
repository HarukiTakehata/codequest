import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClassicDialogueFrame } from "../../packages/classic-dialogue-ui/src/ClassicDialogueFrame";

describe("classic dialogue frame", () => {
  it("renders the portrait variant with name, subtitle and manual hint", () => {
    const html = renderToStaticMarkup(createElement(ClassicDialogueFrame, {
      name: "导师",
      subtitle: "编程引路人",
      portraitUrl: "/media/mentor.png",
      phase: "ready",
      manual: true,
      manualHint: true,
      manualHintLabel: "继续",
      testId: "dialogue-frame",
      children: createElement("p", null, "你好"),
    }));
    expect(html).toContain('data-variant="portrait"');
    expect(html).toContain('class="classic-dialogue-avatar"');
    expect(html).toContain('alt=""');
    expect(html).toContain("导师");
    expect(html).toContain("编程引路人");
    expect(html).toContain("classic-dialogue-manual-hint");
    expect(html).toContain('<footer class="classic-dialogue-panel-actions"><div class="classic-dialogue-manual-hint"');
  });

  it("uses the plain variant without a circular avatar when portrait is absent", () => {
    const html = renderToStaticMarkup(createElement(ClassicDialogueFrame, {
      name: "系统",
      phase: "ready",
      manual: false,
      children: createElement("p", null, "提示"),
    }));
    expect(html).toContain('data-variant="plain"');
    expect(html).not.toContain("classic-dialogue-avatar");
    expect(html).not.toContain("classic-dialogue-manual-hint");
  });

  it("keeps an in-flow placeholder when the plain frame is fixed at mid-top", () => {
    const html = renderToStaticMarkup(createElement(ClassicDialogueFrame, {
      name: "系统",
      phase: "ready",
      manual: false,
      fixed: true,
      testId: "dialogue-frame",
      children: createElement("p", null, "提示"),
    }));
    expect(html).toContain('data-variant="plain"');
    expect(html).toContain('data-fixed-placement="mid-top"');
    expect(html).toContain('class="classic-dialogue-frame-placeholder"');
    expect(html).toContain('data-placement="mid-top"');
    expect(html).toContain('data-testid="dialogue-frame-placeholder"');
  });
});
