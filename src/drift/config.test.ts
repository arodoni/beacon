import { test } from "node:test";
import assert from "node:assert/strict";
import { isEditablePath, isWatchedPath } from "./config.ts";

test("isWatchedPath matches an .mdx file under the watched docs folder", () => {
  assert.equal(isWatchedPath("content/docs/configure.mdx"), true);
});

test("isWatchedPath matches an .mdx file in a nested folder", () => {
  assert.equal(isWatchedPath("content/docs/guides/configure.mdx"), true);
});

test("isWatchedPath matches the nav config path exactly", () => {
  assert.equal(isWatchedPath("content/nav.config.ts"), true);
});

test("isWatchedPath rejects a non-.mdx file under the docs folder", () => {
  assert.equal(isWatchedPath("content/docs/CLAUDE.md"), false);
});

test("isWatchedPath rejects an .mdx file outside the docs folder", () => {
  assert.equal(isWatchedPath("src/docs/configure.mdx"), false);
});

test("isWatchedPath rejects unrelated app code", () => {
  assert.equal(isWatchedPath("src/lib/seo.ts"), false);
});

test("isEditablePath allows doc pages but not the nav config", () => {
  assert.equal(isEditablePath("content/docs/guides/configure.mdx"), true);
  assert.equal(isEditablePath("content/nav.config.ts"), false);
});
