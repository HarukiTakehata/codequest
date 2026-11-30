import { copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const mediaIndexPath = resolve(repositoryRoot, "assets/media-index.json");
const kenneyDir = resolve(repositoryRoot, "assets/kenney");

const mediaTypes: Record<string, string> = {
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ttf": "font/ttf",
  ".svg": "image/svg+xml",
};

/**
 * The editor resolves the media index and thumbnails against document.baseURI
 * ("/" standalone, "/editor/" when embedded in the Worker). Ship the reviewed
 * Kenney tree beside every build so those same-origin requests resolve, and
 * serve the same files from the repository during Vite dev.
 */
function editorMediaAssets(): Plugin {
  let outDir = "";

  const inDirectory = (parent: string, candidate: string): boolean =>
    candidate === parent || candidate.startsWith(`${parent}${sep}`);

  return {
    name: "codequest-editor-media-assets",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
        let file: string | null = null;
        if (/^(?:\/editor)?\/assets\/media-index\.json$/.test(pathname)) {
          file = mediaIndexPath;
        } else {
          const match = /^(?:\/editor)?\/kenney\/(.+)$/.exec(pathname);
          if (match) {
            const candidate = resolve(kenneyDir, match[1]);
            if (!inDirectory(kenneyDir, candidate)) {
              response.statusCode = 403;
              response.end("forbidden");
              return;
            }
            file = candidate;
          }
        }
        if (!file || !existsSync(file) || !statSync(file).isFile()) {
          next();
          return;
        }
        response.setHeader("Content-Type", mediaTypes[extname(file).toLowerCase()] ?? "application/octet-stream");
        response.setHeader("Cache-Control", "no-cache");
        createReadStream(file).pipe(response);
      });
    },
    buildStart() {
      // Embedded builds keep outDir between runs; drop only the files we own.
      rmSync(resolve(outDir, "assets/media-index.json"), { force: true });
      rmSync(resolve(outDir, "kenney"), { recursive: true, force: true });
    },
    closeBundle() {
      if (!existsSync(mediaIndexPath)) {
        console.warn("[editor-media] 缺少 assets/media-index.json，素材面板将降级。");
        return;
      }
      mkdirSync(resolve(outDir, "assets"), { recursive: true });
      copyFileSync(mediaIndexPath, resolve(outDir, "assets/media-index.json"));
      if (existsSync(kenneyDir)) {
        cpSync(kenneyDir, resolve(outDir, "kenney"), { recursive: true });
      } else {
        console.warn("[editor-media] 缺少 assets/kenney，素材预览将不可用。");
      }
    },
  };
}

export default defineConfig({
  base: process.env.VITE_EDITOR_BASE || "/",
  plugins: [react(), editorMediaAssets()],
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
