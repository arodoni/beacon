import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { WatchConfig } from "./config.js";

/** Reads a file, or returns null if it doesn't exist. */
export function readIfExists(file: string): string | null {
  return existsSync(file) ? readFileSync(file, "utf-8") : null;
}

/**
 * Reads every `.mdx` page under the watched docs folder of a checkout at
 * `root`, nested folders included, keyed by repo-relative path. Only reads
 * files; nothing in the checkout is ever run.
 */
export function loadDocsFromDisk(root: string, config: WatchConfig): Map<string, string> {
  const docs = new Map<string, string>();
  const folder = path.join(root, config.watchedDocsFolder);
  if (!existsSync(folder)) return docs;
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".mdx")) continue;
    const absolute = path.join(entry.parentPath, entry.name);
    const repoPath = path.relative(root, absolute).split(path.sep).join("/");
    docs.set(repoPath, readFileSync(absolute, "utf-8"));
  }
  return docs;
}
