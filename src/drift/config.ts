export interface WatchConfig {
  watchedDocsFolder: string;
  watchedNavConfigPath: string;
}

/** The paths the drift check watches. A change to any of these triggers a check. */
export const WATCH_CONFIG: WatchConfig = {
  watchedDocsFolder: "content/docs",
  watchedNavConfigPath: "content/nav.config.ts",
};

export function isWatchedPath(path: string, config: WatchConfig = WATCH_CONFIG): boolean {
  const docsPrefix = `${config.watchedDocsFolder}/`;
  return (path.startsWith(docsPrefix) && path.endsWith(".mdx")) || path === config.watchedNavConfigPath;
}
