import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// classic 编辑器只读写课程 JSON 与课程媒体（经 API 上传），不再引用仓库根美术素材
// 或媒体索引；因此构建与 dev server 都不再复制/托管这些文件。
export default defineConfig({
  base: process.env.VITE_EDITOR_BASE || "/",
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  },
  preview: {
    port: 5175,
    strictPort: true,
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  },
  build: {
    outDir: process.env.VITE_EDITOR_BASE === "/editor/" ? "../../apps/web/dist/editor" : "dist",
    emptyOutDir: process.env.VITE_EDITOR_BASE !== "/editor/",
    assetsInlineLimit: 0,
  },
  worker: { format: "es" },
});
