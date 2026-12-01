import { test } from "node:test";
import assert from "node:assert/strict";
import { WATCH_CONFIG } from "./config.ts";
import { runDriftCheck, type DriftInput } from "./drift.ts";
import type { ProposeDocUpdatesResult } from "./types.ts";

const config = WATCH_CONFIG;
const usage = { inputTokens: 100, outputTokens: 10 };

function input(overrides: Partial<DriftInput>, result?: ProposeDocUpdatesResult): DriftInput {
  return {
    mode: "pre-merge",
    config,
    apiKey: "test",
    pr: { number: 1, title: "Rename heading" },
    changedFiles: [{ path: "content/docs/install.mdx", patch: "@@ -1 +1 @@\n-## Setup\n+## Set up" }],
    docs: new Map([
      ["content/docs/install.mdx", "## Set up"],
      ["content/docs/guide/next.mdx", "See [Setup](/install#setup)."],
    ]),
    navConfigContent: "export const nav = [];",
    docsClaudeMd: null,
    propose: async () => ({
      result: result ?? { needs_update: false, summary: "- nothing", findings: [], edits: [] },
      usage,
    }),
    ...overrides,
  };
}

test("skips when no watched path changed, without calling Claude", async () => {
  let called = false;
  const outcome = await runDriftCheck(
    input({
      changedFiles: [{ path: "src/app/page.tsx", patch: "@@ -1 +1 @@\n-a\n+b" }],
      propose: async () => {
        called = true;
        throw new Error("should not be called");
      },
    }),
  );
  assert.deepEqual(outcome, { status: "skipped", reason: "no watched paths changed" });
  assert.equal(called, false);
});

test("skips whitespace-only changes", async () => {
  const outcome = await runDriftCheck(
    input({ changedFiles: [{ path: "content/docs/install.mdx", patch: "@@ -1 +1 @@\n-a  b\n+a b" }] }),
  );
  assert.equal(outcome.status, "skipped");
});

test("skips loudly instead of truncating when over the input budget", async () => {
  const outcome = await runDriftCheck(input({ maxInputChars: 10 }));
  assert.equal(outcome.status, "skipped");
  assert.match((outcome as { reason: string }).reason, /over the 10-character budget/);
});

test("returns clean when Claude finds nothing", async () => {
  const outcome = await runDriftCheck(input({}));
  assert.equal(outcome.status, "clean");
});

test("returns drift with applied edits for a nested page and drops edits to changed files", async () => {
  const outcome = await runDriftCheck(
    input({}, {
      needs_update: true,
      summary: "- anchor renamed",
      findings: [
        {
          changed_path: "content/docs/install.mdx",
          changed_line: 1,
          stale_path: "content/docs/guide/next.mdx",
          explanation: "Links to the old anchor.",
        },
      ],
      edits: [
        { path: "content/docs/guide/next.mdx", old_string: "#setup", new_string: "#set-up" },
        { path: "content/docs/install.mdx", old_string: "Set up", new_string: "Setup" },
      ],
    }),
  );
  assert.equal(outcome.status, "drift");
  if (outcome.status !== "drift") return;
  assert.deepEqual(outcome.files, [{ path: "content/docs/guide/next.mdx", content: "See [Setup](/install#set-up)." }]);
  assert.equal(outcome.navConfigContent, null);
  assert.equal(outcome.rejected.length, 1);
  assert.equal(outcome.edits.length, 1);
});
