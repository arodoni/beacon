import { test } from "node:test";
import assert from "node:assert/strict";
import { detectGithubRepo, repoFromGitUrl } from "./github-repo.mjs";

test("repoFromGitUrl reads github.com remotes only", () => {
  assert.equal(repoFromGitUrl("https://github.com/arodoni/beacon.git"), "arodoni/beacon");
  assert.equal(repoFromGitUrl("https://github.com/arodoni/beacon\n"), "arodoni/beacon");
  assert.equal(repoFromGitUrl("https://token@github.com/acme/docs.site.git"), "acme/docs.site");
  assert.equal(repoFromGitUrl("git@github.com:acme/docs.git"), "acme/docs");
  assert.equal(repoFromGitUrl("ssh://git@github.com/acme/docs.git"), "acme/docs");
  for (const url of ["", undefined, "https://gitlab.com/acme/docs.git", "https://github.com.evil.com/a/b", "https://github.com/a/b/c"]) {
    assert.equal(repoFromGitUrl(url), "", String(url));
  }
});

test("detectGithubRepo checks sources in order", () => {
  const origin = () => "git@github.com:local/origin.git";
  const vercel = { VERCEL_GIT_PROVIDER: "github", VERCEL_GIT_REPO_OWNER: "v", VERCEL_GIT_REPO_SLUG: "site" };
  // There's no override variable.
  assert.equal(detectGithubRepo({ GITHUB_REPO: "set/explicitly" }, origin), "local/origin");
  assert.equal(detectGithubRepo({ GITHUB_REPOSITORY: "actions/repo", ...vercel }, origin), "actions/repo");
  assert.equal(detectGithubRepo(vercel, origin), "v/site");
  assert.equal(detectGithubRepo({ ...vercel, VERCEL_GIT_PROVIDER: "gitlab" }, origin), "local/origin");
  assert.equal(detectGithubRepo({ REPOSITORY_URL: "https://github.com/netlify/site" }, origin), "netlify/site");
  assert.equal(detectGithubRepo({}, origin), "local/origin");
  assert.equal(detectGithubRepo({}, () => ""), "");
});
