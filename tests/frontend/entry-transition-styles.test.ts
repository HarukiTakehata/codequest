import { describe, expect, it } from "vitest";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{ readFileSync(path: URL, encoding: string): string }>("node:fs");
const styles = fs.readFileSync(new URL("../../apps/web/src/styles.css", import.meta.url), "utf8");

describe("进入过渡的退场样式", () => {
  it("leaving 阶段让卡片淡出", () => {
    expect(styles).toMatch(/\.entry-veil\.is-leaving \.entry-card\s*\{[^}]*entry-card-out/);
  });

  it("revealing 阶段保持卡片不可见，避免淡出后回弹到不透明", () => {
    expect(styles).toMatch(/\.entry-veil\.is-revealing \.entry-card\s*\{[^}]*opacity:\s*0;/);
  });

  it("遮罩层级高于 classic 对话框、目录遮罩与容器进度", () => {
    expect(styles).toMatch(/\.entry-veil\s*\{[^}]*z-index:\s*99;/);
  });

  it("遮罩首帧即不透明，避免目的页面先闪现一帧", () => {
    expect(styles).toMatch(/\.entry-veil\s*\{[^}]*opacity:\s*1;/);
    expect(styles).not.toMatch(/\.entry-veil\.is-entering\s*\{[^}]*animation\s*:/);
  });
});
