import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ContainerStartupProgress,
  estimateRemainingMs,
  estimateSpeed,
  formatRuntimeBytes,
  formatSpeed,
  startupPercent,
  type ContainerStartupProgressState,
} from "../../apps/web/src/components/ContainerStartupProgress";
import { I18nProvider } from "../../apps/web/src/i18n/I18nProvider";

function renderProgress(progress: ContainerStartupProgressState) {
  return renderToStaticMarkup(createElement(
    I18nProvider,
    { initialLocale: "en" },
    createElement(ContainerStartupProgress, { progress }),
  ));
}

describe("Container Shell 启动进度计算", () => {
  it("按已传输 / 总大小计算百分比并限制在 0-100", () => {
    expect(startupPercent(0, 100)).toBe(0);
    expect(startupPercent(25, 100)).toBe(25);
    expect(startupPercent(150, 100)).toBe(100);
    expect(startupPercent(10, 0)).toBe(0);
  });

  it("以 MiB 显示运行时工件大小", () => {
    expect(formatRuntimeBytes(0)).toBe("0 MiB");
    expect(formatRuntimeBytes(1024 * 1024)).toBe("1.0 MiB");
    expect(formatRuntimeBytes(37_903_167)).toBe("36.1 MiB");
  });

  it("下载阶段渲染确定进度条与实际百分比", () => {
    const markup = renderProgress({ phase: "downloading", loaded: 25, total: 100 });
    expect(markup).toContain('role="progressbar"');
    expect(markup).toContain('aria-valuenow="25"');
    expect(markup).toContain('class="container-startup-bar is-determinate"');
    expect(markup).toContain('style="width:25%"');
  });

  it("启动与失败阶段渲染不定进度条和可访问状态", () => {
    const starting = renderProgress({ phase: "starting" });
    expect(starting).toContain('class="container-startup-bar is-indeterminate"');
    expect(starting).toContain('aria-valuetext="Starting"');
    expect(starting).not.toContain('style="width:');

    const failed = renderProgress({ phase: "error", message: "Download failed" });
    expect(failed).toContain('class="container-startup-bar is-indeterminate"');
    expect(failed).toContain('aria-valuetext="Loading failed"');
    expect(failed).toContain("Download failed");
  });

  it("复用同一进度框显示语言运行时预取", () => {
    const markup = renderToStaticMarkup(createElement(
      I18nProvider,
      { initialLocale: "en" },
      createElement(ContainerStartupProgress, {
        kind: "runtime",
        progress: { phase: "downloading", loaded: 512, total: 1024 },
      }),
    ));
    expect(markup).toContain("Loading the WASM runtime");
    expect(markup).toContain("50%");
    expect(markup).toContain('aria-valuenow="50"');
  });
});

describe("弱网下载的速率与剩余时间估算", () => {
  it("按最近窗口的平均速率换算剩余时间", () => {
    const samples = [{ at: 0, loaded: 0 }, { at: 2_000, loaded: 2_000_000 }];
    expect(estimateSpeed(samples)).toBe(1_000_000);
    expect(estimateRemainingMs(samples, 3_000_000)).toBe(1_000);
    expect(estimateRemainingMs(samples, 2_000_000)).toBe(0);
  });

  it("样本不足、跨度过短或没有增量时不给数字，避免抖动显示", () => {
    expect(estimateSpeed([{ at: 0, loaded: 0 }])).toBe(0);
    expect(estimateSpeed([{ at: 0, loaded: 100 }, { at: 100, loaded: 900 }])).toBe(0);
    expect(estimateRemainingMs([{ at: 0, loaded: 0 }, { at: 2_000, loaded: 0 }], 1_000)).toBeNull();
    expect(estimateRemainingMs([{ at: 0, loaded: 0 }, { at: 2_000, loaded: 2_000 }], 0)).toBeNull();
  });

  it("速率文本在低于 1 MiB/s 时用 KiB/s 表达", () => {
    expect(formatSpeed(320 * 1024)).toBe("320 KiB/s");
    expect(formatSpeed(2.5 * 1024 * 1024)).toBe("2.5 MiB/s");
    expect(formatSpeed(0)).toBe("0 KiB/s");
  });
});
