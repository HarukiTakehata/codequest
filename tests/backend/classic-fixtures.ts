import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{
  readdirSync(path: string, options: { withFileTypes: boolean }): Array<{
    name: string; isDirectory(): boolean;
  }>;
  readFileSync(path: string, encoding: string): string;
}>("node:fs");
const { join, relative } = builtin<{
  join(...parts: string[]): string;
  relative(from: string, to: string): string;
}>("node:path");
const { fileURLToPath } = builtin<{ fileURLToPath(url: URL): string }>("node:url");

export function classicDemoPack(): Record<string, string> {
  const root = fileURLToPath(new URL("../../courses/classic-demo/", import.meta.url));
  const files: Record<string, string> = {};
  const walk = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else files[relative(root, full).replace(/\\/g, "/")] = fs.readFileSync(full, "utf8");
    }
  };
  walk(root);
  return files;
}

export function classicJson<T = Record<string, unknown>>(
  pack: Record<string, string>, path: string,
): T {
  return JSON.parse(pack[path]!) as T;
}

export function putClassicJson(
  pack: Record<string, string>, path: string, value: unknown,
): void {
  pack[path] = JSON.stringify(value);
}
