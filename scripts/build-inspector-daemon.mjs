#!/usr/bin/env node
// Build the static cq-inspector daemon and publish its compressed web asset.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = resolve(root, "scripts/containers/inspector");
const binary = resolve(sourceDir, "cq-inspector-linux-amd64");
const skipBuild = process.argv.includes("--skip-build");

if (!skipBuild || !existsSync(binary)) {
  console.log("building cq-inspector (linux/amd64)...");
  const result = spawnSync("podman", [
    "run", "--rm",
    "-v", `${sourceDir}:/src:Z`,
    "-w", "/src",
    "docker.io/library/golang:1.26-bookworm",
    "sh", "-c", 'gofmt -w main.go && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o cq-inspector-linux-amd64 .',
  ], { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`cq-inspector build failed: ${result.status}`);
}
chmodSync(binary, 0o755);
console.log(`daemon: ${binary} (${statSync(binary).size} bytes)`);
console.log("该二进制只用于构建镜像；镜像打包完成后可删除，仓库只保留源码。");
