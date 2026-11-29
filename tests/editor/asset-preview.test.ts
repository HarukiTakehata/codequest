import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = resolve(directory, name);
    return statSync(path).isDirectory() ? sources(path) : [path];
  });
}

describe("编辑器素材预览", () => {
  it("独立 PNG 直接显示，图块集卡预览首块，无独立 PNG 才裁剪固定 42×42", () => {
    const panel = read("apps/editor/src/components/AssetPanel.tsx");
    const css = read("apps/editor/src/styles.css");
    expect(panel).toContain("isSheetAsset(asset, media)");
    expect(panel).toContain("preferredSliceImage(previewSlice, media, mediaBase)");
    expect(panel).toContain("firstSliceOfSheet(media, asset.path)");
    expect(panel).toContain("atlasThumbStyle(asset, media, mediaBase, 42, 42)");
    expect(panel).toContain('<img src={previewSource} alt="" loading="lazy" />');
    expect(panel).not.toContain("const standalonePng = thumbnail && !sheetAsset");
    expect(css).toMatch(/\.asset-atlas-thumb \{[^}]*width: 42px;[^}]*height: 42px;[^}]*flex: none/s);
    expect(css).toMatch(/\.asset-thumb img \{[^}]*width: 42px;[^}]*height: 42px;[^}]*object-fit: contain;[^}]*image-rendering: pixelated/s);
    expect(css).toMatch(/\.asset-thumb, \.tile-swatch-frame \{[^}]*--canvas-check/s);
  });

  it("调色板固定 36×36 独立 PNG，裁剪 style 只留给合成切片且挂在 tile-swatch 上", () => {
    const panel = read("apps/editor/src/components/AssetPanel.tsx");
    const css = read("apps/editor/src/styles.css");
    expect(panel).toContain('const standalone = asset ? preferredSliceImage(asset, media, mediaBase) : null;');
    expect(panel).toContain('<img className="tile-swatch" src={standalone} alt="" />');
    expect(panel).toContain('<span className="tile-swatch" style={style} />');
    expect(panel).toContain('<span className="tile-swatch-frame" aria-hidden="true">');
    expect(panel).not.toContain("style={style ?? undefined}");
    expect(panel).toContain("atlasThumbStyle(asset, media, mediaBase, 36, 36)");
    expect(css).toMatch(/\.tile-swatch-frame \{[^}]*width: 36px;[^}]*height: 36px;[^}]*flex: none/s);
    expect(css).not.toMatch(/\.tile-swatch-frame \{[^}]*max-width: 36px/s);
    expect(css).toMatch(/\.tile-swatch \{[^}]*width: 36px;[^}]*height: 36px;[^}]*flex: none/s);
    expect(css).not.toMatch(/\.tile-swatch \{[^}]*repeating-linear-gradient/s);
    expect(css).toMatch(/\.tile-swatch\.is-placeholder \{[^}]*repeating-linear-gradient/s);
  });

  it("编辑器源码不含本机绝对路径或写死的本地服务地址", () => {
    for (const file of sources(resolve(process.cwd(), "apps/editor/src"))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/localhost|127\.0\.0\.1|\/home\//);
    }
  });
});
