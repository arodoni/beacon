import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeBase64Utf8,
  editorBranchName,
  editorPrBody,
  encodeBase64Utf8,
  explainGitHubError,
  isEditableDocPath,
  missingPageMessage,
  parseRepo,
  stripFrontmatter,
} from "./github-editor.ts";

test("only top-level content/docs .mdx files are editable", () => {
  assert.ok(isEditableDocPath("content/docs/quickstart.mdx"));
  assert.ok(isEditableDocPath("content/docs/release-notes.mdx"));
  for (const path of [
    "content/docs/CLAUDE.md",
    "content/nav.config.ts",
    "content/docs/sub/page.mdx",
    "content/docs/../../package.json",
    "content/docs/..mdx",
    ".github/workflows/deploy-gh-pages.yml",
    "/content/docs/quickstart.mdx",
    "content/docs/quickstart.mdx.js",
  ]) {
    assert.equal(isEditableDocPath(path), false, path);
  }
});

test("parseRepo accepts owner/repo only", () => {
  assert.deepEqual(parseRepo("arodoni/beacon"), { owner: "arodoni", repo: "beacon" });
  assert.deepEqual(parseRepo(" acme/docs.site "), { owner: "acme", repo: "docs.site" });
  for (const value of [undefined, "", "beacon", "a/b/c", "https://github.com/a/b", "a/b?x=1"]) {
    assert.equal(parseRepo(value), null, String(value));
  }
});

test("editorBranchName uses the file slug and a UTC timestamp", () => {
  const now = new Date(Date.UTC(2026, 11, 4, 15, 30, 12));
  assert.equal(editorBranchName("content/docs/quickstart.mdx", now), "editor/quickstart-20261204-153012");
  assert.equal(editorBranchName("content/docs/Doc_Updates.mdx", now), "editor/doc-updates-20261204-153012");
});

test("editorPrBody names the file and puts the description first", () => {
  const body = editorPrBody("content/docs/quickstart.mdx", "  Fix a typo.  ");
  assert.ok(body.startsWith("Fix a typo.\n\n"));
  assert.match(body, /`content\/docs\/quickstart\.mdx`/);
  assert.match(body, /opened from the Beacon Editor/);
  assert.ok(editorPrBody("content/docs/quickstart.mdx", "").startsWith("Edits "));
});

test("stripFrontmatter removes only a leading block", () => {
  assert.equal(stripFrontmatter("---\ntitle: A\n---\n# A\n\n---\nafter\n"), "# A\n\n---\nafter\n");
  assert.equal(stripFrontmatter("# No frontmatter\n"), "# No frontmatter\n");
});

test("base64 round-trips UTF-8", () => {
  const text = "Café – naïve ✓ {{productName}}\n".repeat(5000);
  assert.equal(decodeBase64Utf8(encodeBase64Utf8(text)), text);
  // GitHub wraps base64 content at 60 characters.
  const wrapped = encodeBase64Utf8("héllo").replace(/(.{4})/g, "$1\n");
  assert.equal(decodeBase64Utf8(wrapped), "héllo");
});

test("explainGitHubError points to the fix", () => {
  const repo = { owner: "arodoni", repo: "beacon" };
  assert.match(explainGitHubError(401, "Bad credentials", repo), /new one/);
  assert.match(explainGitHubError(404, "Not Found", repo, true), /Contents and Pull requests/);
  // Signed out, only the repository's own 404 suggests it may be private.
  assert.match(explainGitHubError(404, "Not Found", repo, false, true), /If the repository is private, sign in/);
  assert.equal(explainGitHubError(404, "Not Found", repo), "GitHub returned 404: Not Found");
  assert.match(explainGitHubError(409, "conflict", repo), /changed on the default branch/);
});

test("explainGitHubError tells a rate limit apart from a token problem", () => {
  const repo = { owner: "o", repo: "r" };
  const limited = "API rate limit exceeded for 203.0.113.5. (But here's the good news: Authenticated requests get a higher rate limit.)";
  // Signed out: GitHub's 403 for a rate limit suggests signing in, not token permissions.
  const signedOut = explainGitHubError(403, limited, repo);
  assert.match(signedOut, /rate limit was reached/);
  assert.match(signedOut, /Sign in with your GitHub token to get a higher limit/);
  assert.doesNotMatch(signedOut, /Contents and Pull requests/);
  // Signed in: signing in again wouldn't help.
  const signedIn = explainGitHubError(403, limited, repo, true);
  assert.match(signedIn, /rate limit was reached\. Try again later\./);
  assert.doesNotMatch(signedIn, /Sign in/);
  // Secondary rate limits can come back as 429.
  assert.match(explainGitHubError(429, "You have exceeded a secondary rate limit.", repo, true), /rate limit was reached/);
  // A 403 that isn't a rate limit still points to the token's permissions.
  assert.match(explainGitHubError(403, "Resource not accessible by personal access token", repo, true), /Contents and Pull requests/);
});

test("missingPageMessage names the file and branch", () => {
  assert.equal(
    missingPageMessage("content/docs/editor.mdx", "main"),
    "content/docs/editor.mdx isn't on the main branch on GitHub yet. A page can only be edited here after it's merged.",
  );
});
