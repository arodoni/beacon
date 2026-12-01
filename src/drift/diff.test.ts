import { test } from "node:test";
import assert from "node:assert/strict";
import { commentableLines, firstAddedLine, isTrivialPatch } from "./diff.ts";

const patch = [
  "@@ -1,4 +1,5 @@",
  " ---",
  "-title: Old",
  "+title: New",
  "+description: Added",
  " ---",
  "@@ -10,2 +11,2 @@",
  " context",
  "-removed",
  "\\ No newline at end of file",
].join("\n");

test("commentableLines returns added and context lines on the new side", () => {
  assert.deepEqual([...commentableLines(patch)].sort((a, b) => a - b), [1, 2, 3, 4, 11]);
});

test("commentableLines is empty for a missing patch", () => {
  assert.equal(commentableLines(undefined).size, 0);
});

test("firstAddedLine finds the first + line", () => {
  assert.equal(firstAddedLine(patch), 2);
  assert.equal(firstAddedLine("@@ -1,1 +1,0 @@\n-gone"), null);
});

test("isTrivialPatch is true for a whitespace-only rewrap", () => {
  const rewrap = "@@ -1,2 +1,1 @@\n-Some text that\n-wraps.\n+Some  text that wraps.";
  assert.equal(isTrivialPatch(rewrap), true);
});

test("isTrivialPatch is false for a wording change or a missing patch", () => {
  assert.equal(isTrivialPatch(patch), false);
  assert.equal(isTrivialPatch(undefined), false);
});
