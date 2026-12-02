import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEdits } from "./edits.ts";

const currentFiles = new Map([
  ["content/docs/a.mdx", "See [Setup](/install#setup) for details."],
  ["content/docs/b.mdx", "Run it. Run it again."],
  ["content/docs/changed.mdx", "Changed in the PR."],
]);
const isAllowedPath = (path: string) => path.startsWith("content/docs/") && path.endsWith(".mdx");
const protectedPaths = new Set(["content/docs/changed.mdx"]);

function apply(edits: { path: string; old_string: string; new_string: string }[]) {
  return applyEdits({ edits, currentFiles, isAllowedPath, protectedPaths });
}

test("applies an edit whose old_string matches exactly once", () => {
  const { files, rejected } = apply([{ path: "content/docs/a.mdx", old_string: "#setup", new_string: "#set-up" }]);
  assert.deepEqual(files, [{ path: "content/docs/a.mdx", content: "See [Setup](/install#set-up) for details." }]);
  assert.equal(rejected.length, 0);
});

test("applies several edits to one file in order", () => {
  const { files } = apply([
    { path: "content/docs/a.mdx", old_string: "Setup", new_string: "Set up" },
    { path: "content/docs/a.mdx", old_string: "#setup", new_string: "#set-up" },
  ]);
  assert.equal(files[0].content, "See [Set up](/install#set-up) for details.");
});

test("does not treat $ patterns in new_string as replacement tokens", () => {
  const { files } = apply([{ path: "content/docs/a.mdx", old_string: "details", new_string: "$& and $1" }]);
  assert.equal(files[0].content, "See [Setup](/install#setup) for $& and $1.");
});

test("rejects ambiguous, missing, disallowed, protected, and no-op edits", () => {
  const { files, rejected } = apply([
    { path: "content/docs/b.mdx", old_string: "Run it", new_string: "Start it" },
    { path: "content/docs/a.mdx", old_string: "not there", new_string: "x" },
    { path: "src/app/page.tsx", old_string: "a", new_string: "b" },
    { path: "content/docs/changed.mdx", old_string: "Changed", new_string: "Edited" },
    { path: "content/docs/missing.mdx", old_string: "a", new_string: "b" },
    { path: "content/docs/a.mdx", old_string: "", new_string: "b" },
  ]);
  assert.equal(files.length, 0);
  assert.deepEqual(
    rejected.map((r) => r.reason),
    [
      "old_string matched 2 times, expected exactly 1",
      "old_string matched 0 times, expected exactly 1",
      "path is outside the allowed docs paths",
      "path was changed by the triggering pull request",
      "file does not exist",
      "edit is empty or makes no change",
    ],
  );
});

test("rejects edits that add a script, iframe, or import", () => {
  const { files, rejected } = apply([
    { path: "content/docs/a.mdx", old_string: "for details.", new_string: "for details.\n\n<script>alert(1)</script>" },
    { path: "content/docs/a.mdx", old_string: "See", new_string: '<iframe src="https://evil.example"></iframe> See' },
    { path: "content/docs/a.mdx", old_string: "See [Setup]", new_string: 'import x from "fs"\n\nSee [Setup]' },
  ]);
  assert.equal(files.length, 0);
  assert.deepEqual(
    rejected.map((r) => r.reason),
    [
      "edit adds <script>, which isn't allowed",
      "edit adds <iframe>, which isn't allowed",
      "edit adds import/export, which isn't allowed",
    ],
  );
});

test("allows an edit that keeps markup the old text already had", () => {
  const files = new Map([["content/docs/v.mdx", 'Watch <iframe src="https://video.example/a"></iframe> now.']]);
  const { files: out, rejected } = applyEdits({
    edits: [{ path: "content/docs/v.mdx", old_string: '<iframe src="https://video.example/a">', new_string: '<iframe src="https://video.example/b">' }],
    currentFiles: files,
    isAllowedPath,
    protectedPaths: new Set(),
  });
  assert.equal(rejected.length, 0);
  assert.equal(out[0].content, 'Watch <iframe src="https://video.example/b"></iframe> now.');
});
