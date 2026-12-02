export interface WatchConfig {
  watchedDocsFolder: string;
  watchedNavConfigPath: string;
}

/** The paths the drift check watches. A change to any of these triggers a check. */
export const WATCH_CONFIG: WatchConfig = {
  watchedDocsFolder: "content/docs",
  watchedNavConfigPath: "content/nav.config.ts",
};

/**
 * Paths the drift check may edit: doc pages only. The nav config is watched,
 * and drift in it is still reported, but it's TypeScript that runs at build
 * time, so the drift check never edits it.
 */
export function isEditablePath(path: string, config: WatchConfig = WATCH_CONFIG): boolean {
  return path.startsWith(`${config.watchedDocsFolder}/`) && path.endsWith(".mdx");
}

export function isWatchedPath(path: string, config: WatchConfig = WATCH_CONFIG): boolean {
  const docsPrefix = `${config.watchedDocsFolder}/`;
  return (path.startsWith(docsPrefix) && path.endsWith(".mdx")) || path === config.watchedNavConfigPath;
}
