import { execFileSync } from "node:child_process";

/**
 * Finds the GitHub repository the docs are pushed to, as "owner/repo", at
 * build time. The Editor opens pages from it and sends pull requests to it.
 * Used by next.config.mjs. There's deliberately no setting to point the
 * Editor anywhere else.
 *
 * Checked in order: GITHUB_REPOSITORY (GitHub Actions), Vercel's repo
 * variables, Netlify's REPOSITORY_URL, and the local git origin remote. Each
 * names the repository the site is built from. Only github.com remotes count.
 * Returns "" when nothing matches, which turns the Editor and the Edit This
 * Page buttons off.
 *
 * A fork's build detects the fork. The Editor refuses to work on forks at
 * runtime, after asking GitHub whether the repository is one.
 */

/** "owner/repo" from a github.com remote URL (https or ssh), or "" for anything else. */
export function repoFromGitUrl(url) {
  const match = String(url ?? "")
    .trim()
    .match(/^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/);
  return match ? `${match[1]}/${match[2]}` : "";
}

function gitOrigin() {
  try {
    return execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

/**
 * @param {Record<string, string | undefined>} [env]
 * @param {() => string} [readOrigin]
 * @returns {string}
 */
export function detectGithubRepo(env = process.env, readOrigin = gitOrigin) {
  if (env.GITHUB_REPOSITORY) return env.GITHUB_REPOSITORY.trim();
  if (env.VERCEL_GIT_PROVIDER === "github" && env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG) {
    return `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}`;
  }
  return repoFromGitUrl(env.REPOSITORY_URL) || repoFromGitUrl(readOrigin());
}
