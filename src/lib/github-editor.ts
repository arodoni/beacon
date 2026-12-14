/**
 * Browser-side GitHub client for the Editor's Open Page List and Create PR flow.
 * Beacon is a static export with no server, so every call goes straight from
 * the browser to api.github.com with the reviewer's own fine-grained personal
 * access token. The token never leaves the browser except in those calls.
 *
 * Only files that match DOC_PATH_PATTERN can be read for editing or written.
 * The PR title the user types is used as given, but the branch name and the
 * PR body template come from fixed helpers here.
 */

const API = "https://api.github.com";

/** Top-level .mdx files in content/docs/, the only files the Editor may write. */
export const DOC_PATH_PATTERN = /^content\/docs\/[A-Za-z0-9][A-Za-z0-9._-]*\.mdx$/;

export const EDITOR_BRANCH_PREFIX = "editor/";

/** sessionStorage key for the token, so it clears when the tab closes. */
export const TOKEN_STORAGE_KEY = "beacon-github-token";

export interface RepoRef {
  owner: string;
  repo: string;
}

export interface DocFile {
  path: string;
  name: string;
}

export interface OpenedDoc {
  path: string;
  /** Blob sha of the file when it was opened, sent back on commit so a stale edit fails. */
  sha: string;
  content: string;
}

export interface RepoInfo {
  defaultBranch: string;
  fork: boolean;
}

export function forkMessage(repo: RepoRef): string {
  return `${repo.owner}/${repo.repo} is a fork. The Editor doesn't open pages or create PRs on forks. Use the Editor on the original repository's site instead.`;
}

export function isEditableDocPath(path: string): boolean {
  return DOC_PATH_PATTERN.test(path) && !path.includes("..");
}

/** Parses "owner/repo". Returns null for anything else, which turns the GitHub features off. */
export function parseRepo(value: string | undefined): RepoRef | null {
  const match = value?.trim().match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  return match ? { owner: match[1], repo: match[2] } : null;
}

/** Branch for one edit, such as editor/quickstart-20261204-153012. */
export function editorBranchName(path: string, now: Date): string {
  const slug = path
    .replace(/^.*\//, "")
    .replace(/\.mdx$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "page";
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-` +
    `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  return `${EDITOR_BRANCH_PREFIX}${slug}-${stamp}`;
}

export function editorPrBody(path: string, description: string): string {
  const parts = [];
  if (description.trim()) parts.push(description.trim());
  parts.push(`Edits \`${path}\`.`);
  parts.push(
    "This pull request was opened from the Beacon Editor. It needs a human review, " +
      "including a grammar and style check, because browser edits don't run the local docs review.",
  );
  return parts.join("\n\n");
}

/** Removes a leading YAML frontmatter block, for the preview. */
export function stripFrontmatter(source: string): string {
  return source.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, "");
}

export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Message for a page that GitHub doesn't have, such as one that exists only
 * on an unmerged branch. Shown instead of the token message, because the
 * repository itself answered.
 */
export function missingPageMessage(path: string, branch: string): string {
  return `${path} isn't on the ${branch} branch on GitHub yet. A page can only be edited here after it's merged.`;
}

/**
 * Turns a GitHub error status into a message that says what to do next.
 * `signedIn` says whether the request carried a token, which changes the advice
 * for a rate limit. `repoRequest` says whether the call was for the repository
 * itself: only then does a signed-out 403 or 404 mean it may be private.
 */
export function explainGitHubError(
  status: number,
  githubMessage: string,
  repo: RepoRef,
  signedIn = false,
  repoRequest = false,
): string {
  const full = `${repo.owner}/${repo.repo}`;
  if (status === 401) return "GitHub rejected the token. It may have expired or been revoked. Sign out and paste a new one.";
  // GitHub answers a rate limit with 403 (or 429), which would otherwise read
  // as a token permission problem.
  if ((status === 403 || status === 429) && /rate limit/i.test(githubMessage)) {
    return signedIn
      ? "GitHub's API rate limit was reached. Try again later."
      : "GitHub's API rate limit was reached. Without a token, GitHub allows 60 requests an hour from your network. Sign in with your GitHub token to get a higher limit, or try again later.";
  }
  if ((status === 403 || status === 404) && !signedIn) {
    // Without a token, a missing file or folder isn't a permissions problem.
    if (!repoRequest) return `GitHub returned ${status}: ${githubMessage}`;
    return `GitHub didn't let the Editor read ${full} without a token. If the repository is private, sign in with a token that can access it. (${githubMessage})`;
  }
  if (status === 403 || status === 404) {
    return `The token can't access ${full}, or lacks a permission. It needs Contents and Pull requests set to Read and write for this repository. (${githubMessage})`;
  }
  if (status === 409) {
    return "The file changed on the default branch after you opened it. Copy your edits, open the page again, and reapply them.";
  }
  return `GitHub returned ${status}: ${githubMessage}`;
}

export class GitHubClient {
  constructor(
    readonly repo: RepoRef,
    private readonly token: string | null,
  ) {}

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    const signedIn = Boolean(this.token);
    if (signedIn) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const response = await fetch(`${API}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    if (!response.ok) {
      let githubMessage = response.statusText;
      try {
        githubMessage = ((await response.json()) as { message?: string }).message ?? githubMessage;
      } catch {
        // Keep the status text.
      }
      throw new GitHubError(explainGitHubError(response.status, githubMessage, this.repo, signedIn, path === this.repoPath), response.status);
    }
    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  private get repoPath() {
    return `/repos/${this.repo.owner}/${this.repo.repo}`;
  }

  /** The signed-in user's login, which also confirms the token works. */
  async viewer(): Promise<string> {
    return (await this.request<{ login: string }>("GET", "/user")).login;
  }

  async repoInfo(): Promise<RepoInfo> {
    const repo = await this.request<{ default_branch: string; fork: boolean }>("GET", this.repoPath);
    return { defaultBranch: repo.default_branch, fork: repo.fork };
  }

  async listDocs(): Promise<DocFile[]> {
    const entries = await this.request<{ type: string; path: string; name: string }[]>(
      "GET",
      `${this.repoPath}/contents/content/docs`,
    );
    return entries
      .filter((entry) => entry.type === "file" && isEditableDocPath(entry.path))
      .map(({ path, name }) => ({ path, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async openDoc(path: string): Promise<OpenedDoc> {
    if (!isEditableDocPath(path)) throw new Error(`The Editor can only open content/docs/*.mdx files, not ${path}.`);
    let file: { sha: string; content: string; encoding: string };
    try {
      file = await this.request("GET", `${this.repoPath}/contents/${path}`);
    } catch (error) {
      // A 404 here usually means the file isn't on the default branch, not a
      // token problem. If the repository answers, say so instead. If it
      // doesn't, its own error explains why better than the file's 404.
      if (!(error instanceof GitHubError) || error.status !== 404) throw error;
      const info = await this.repoInfo();
      throw new GitHubError(missingPageMessage(path, info.defaultBranch), 404);
    }
    return { path, sha: file.sha, content: decodeBase64Utf8(file.content) };
  }

  /**
   * Creates a branch from the default branch, commits the edited file to it,
   * and opens a pull request ready for review. Deletes the branch again if
   * the commit fails, so a stale edit doesn't leave an empty branch behind.
   */
  async createPullRequest(input: {
    doc: OpenedDoc;
    content: string;
    title: string;
    description: string;
  }): Promise<{ url: string; number: number; branch: string }> {
    const { doc, content, title, description } = input;
    if (!isEditableDocPath(doc.path)) throw new Error(`The Editor can only write content/docs/*.mdx files, not ${doc.path}.`);
    if (!title.trim()) throw new Error("Enter a PR title.");

    const info = await this.repoInfo();
    if (info.fork) throw new Error(forkMessage(this.repo));
    const base = info.defaultBranch;
    const head = await this.request<{ object: { sha: string } }>(
      "GET",
      `${this.repoPath}/git/ref/heads/${encodeURIComponent(base)}`,
    );
    const branch = editorBranchName(doc.path, new Date());
    await this.request("POST", `${this.repoPath}/git/refs`, { ref: `refs/heads/${branch}`, sha: head.object.sha });

    try {
      await this.request("PUT", `${this.repoPath}/contents/${doc.path}`, {
        message: title.trim(),
        content: encodeBase64Utf8(content),
        sha: doc.sha,
        branch,
      });
    } catch (error) {
      await this.request("DELETE", `${this.repoPath}/git/refs/heads/${branch}`).catch(() => {});
      throw error;
    }

    const pr = await this.request<{ html_url: string; number: number }>("POST", `${this.repoPath}/pulls`, {
      title: title.trim(),
      head: branch,
      base,
      body: editorPrBody(doc.path, description),
      draft: false,
    });
    return { url: pr.html_url, number: pr.number, branch };
  }
}
