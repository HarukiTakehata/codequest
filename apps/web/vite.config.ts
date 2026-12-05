import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * 主样式表不阻塞首帧：先让 index.html 里的内联骨架绘制，CSS 加载完成后再切回 all。
 * 内联主题脚本负责在 DOMContentLoaded 时启用带 data-defer-css 的样式表。
 */
function deferMainCss(): Plugin {
  return {
    name: "codequest-defer-main-css",
    enforce: "post",
    generateBundle(_options, bundle) {
      const html = bundle["index.html"];
      if (!html || html.type !== "asset") return;
      html.source = String(html.source).replace(
        /<link rel="stylesheet"([^>]*?)>/g,
        '<link rel="stylesheet"$1 media="print" data-defer-css>',
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), deferMainCss()],
  // container2wasm 常驻会话需要 SharedArrayBuffer → 跨源隔离。
  // 生产由 public/_headers 提供，本地 vite dev/preview 在此提供同一组头。
  server: {
    port: 5173,
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      // The classic editor embeds /preview/classic from localhost:5175 in dev,
      // so the learner document must be embeddable cross-origin there.
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
    proxy: {
      "/api": { target: "http://localhost:8787", changeOrigin: true },
      // c2w wasm 由 Worker 从 R2 提供，不走静态资源。
      "/runtime": { target: "http://localhost:8787", changeOrigin: true },
    },
  },
  preview: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // @webvirt/c2w 的 worker 内联成 data URL 后无法解析裸模块 comlink，
    // 导致 createContainer() 永久挂起、根本不会发起 wasm 请求。
    assetsInlineLimit: 0,
  },
  worker: { format: "es" },
});
