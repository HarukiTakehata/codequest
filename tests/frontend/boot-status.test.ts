import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BootStatus } from "../../apps/web/src/components/BootStatus";
import { I18nProvider } from "../../apps/web/src/i18n/I18nProvider";

function render(label: string) {
  return renderToStaticMarkup(createElement(
    I18nProvider,
    { initialLocale: "en" },
    createElement(BootStatus, { label }),
  ));
}

describe("首屏/路由等待态", () => {
  it("首帧只渲染转圈与当前动作，不抢注意力", () => {
    const markup = render("Connecting to CodeQuest…");
    expect(markup).toContain('class="loading-orbit"');
    expect(markup).toContain("Connecting to CodeQuest…");
    // tip 与弱网提示由计时器延迟出现，静态渲染阶段不应存在。
    expect(markup).not.toContain("loading-tip");
    expect(markup).not.toContain("loading-note");
  });

  it("保留无障碍语义：status + aria-live", () => {
    const markup = render("Connecting");
    expect(markup).toContain('role="status"');
    expect(markup).toContain('aria-live="polite"');
  });
});
