import { test } from "node:test";
import assert from "node:assert/strict";
import { fixBranchName, fixPrBody, fixPrTitle, shouldSkipSourcePr, type DriftFixArtifact } from "./fix-pr.ts";

const artifact: DriftFixArtifact = {
  sourcePr: { number: 42, title: "Rename Setup heading", url: "https://github.com/o/r/pull/42" },
  mergeSha: "abc123",
  summary: "- install.mdx renamed #setup",
  findings: [
    {
      changed_path: "content/docs/install.mdx",
      changed_line: 3,
      stale_path: "content/docs/quickstart.mdx",
      explanation: "Links to the old #setup anchor.",
    },
  ],
  edits: [{ path: "content/docs/quickstart.mdx", old_string: "#setup", new_string: "#set-up" }],
};

test("fixPrBody starts with the DRIFT CHECK PR marker on its own line", () => {
  const body = fixPrBody(artifact, ["content/docs/quickstart.mdx"], 0);
  assert.equal(body.split("\n")[0], "DRIFT CHECK PR");
  assert.match(body, /Source PR: #42 - Rename Setup heading/);
  assert.match(body, /`content\/docs\/quickstart.mdx`: Links to the old #setup anchor\./);
  assert.match(body, /only a human can merge it/);
  assert.doesNotMatch(body, /didn't apply cleanly/);
});

test("fixPrBody notes dropped edits", () => {
  assert.match(fixPrBody(artifact, [], 2), /2 suggested edit\(s\) didn't apply cleanly/);
});

test("fixPrTitle and fixBranchName use fixed templates", () => {
  assert.equal(fixPrTitle("Rename Setup heading"), "DRIFT CHECK PR: Rename Setup heading");
  assert.equal(fixBranchName(42), "drift-fix/pr-42");
});

test("shouldSkipSourcePr skips fix PRs and bot PRs, not human PRs", () => {
  assert.equal(shouldSkipSourcePr({ headRef: "drift-fix/pr-42", authorType: "User", authorLogin: "arodoni" }), true);
  assert.equal(shouldSkipSourcePr({ headRef: "x", authorType: "Bot", authorLogin: "beacon-drift-check[bot]" }), true);
  assert.equal(shouldSkipSourcePr({ headRef: "x", authorType: "User", authorLogin: "dependabot[bot]" }), true);
  assert.equal(shouldSkipSourcePr({ headRef: "docs-edits", authorType: "User", authorLogin: "arodoni" }), false);
});
