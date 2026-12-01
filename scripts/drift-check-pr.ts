/**
 * Pre-merge drift check, run by .github/workflows/drift-check.yml when a pull
 * request is opened, reopened, or marked ready for review.
 *
 * It reads the PR's diff from the GitHub API and the PR's doc pages from a
 * checkout at PR_CONTENT_DIR (never executed, only read), runs the shared drift
 * check, and posts any findings as one pull request review. Each finding is a
 * review thread anchored on the changed line that caused it, so "Require
 * conversation resolution before merging" blocks the merge until someone
 * resolves it.
 *
 * Its only GitHub write is that review, using the workflow's short-lived
 * GITHUB_TOKEN with pull-requests: write. It never pushes, approves, or merges.
 *
 * To try it locally without posting, set DRIFT_CHECK_DRY_RUN=true. It then
 * prints the review it would post.
 */
import { readFileSync, readdirSync, appendFileSync, existsSync } from "node:fs";
import path from "node:path";
import { Octokit } from "@octokit/rest";
import { WATCH_CONFIG, isWatchedPath, type WatchConfig } from "../src/drift/config.ts";
import { commentableLines, firstAddedLine } from "../src/drift/diff.ts";
import { formatUsage, maxInputCharsFromEnv, runDriftCheck, type ChangedFileInput } from "../src/drift/drift.ts";
import type { DocEdit, DriftFinding } from "../src/drift/types.ts";

const MARKER = "<!-- beacon-drift-check -->";

interface PullRequestEvent {
  pull_request: { number: number; title: string; head: { sha: string } };
  repository: { owner: { login: string }; name: string };
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function readIfExists(file: string): string | null {
  return existsSync(file) ? readFileSync(file, "utf-8") : null;
}

function loadDocsFromDisk(root: string, config: WatchConfig): Map<string, string> {
  const docs = new Map<string, string>();
  const folder = path.join(root, config.watchedDocsFolder);
  if (!existsSync(folder)) return docs;
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".mdx")) continue;
    const absolute = path.join(entry.parentPath, entry.name);
    const repoPath = path.relative(root, absolute).split(path.sep).join("/");
    docs.set(repoPath, readFileSync(absolute, "utf-8"));
  }
  return docs;
}

function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(longest + 1);
}

function formatEdit(edit: DocEdit): string {
  const diff = [
    ...edit.old_string.split("\n").map((line) => `- ${line}`),
    ...edit.new_string.split("\n").map((line) => `+ ${line}`),
  ].join("\n");
  const f = fence(diff);
  return `${f}diff\n${diff}\n${f}`;
}

function findingBody(finding: DriftFinding, edits: DocEdit[], anchoredElsewhere: boolean): string {
  const suggested = edits.filter((edit) => edit.path === finding.stale_path);
  const parts = [
    MARKER,
    `**Possible doc drift in \`${finding.stale_path}\`**`,
    finding.explanation,
  ];
  if (anchoredElsewhere) {
    parts.push(`_Caused by a change in \`${finding.changed_path}\`._`);
  }
  if (suggested.length > 0) {
    parts.push(`Suggested fix for \`${finding.stale_path}\`:`, ...suggested.map(formatEdit));
  }
  parts.push("Fix the page in this pull request, or resolve this conversation if no change is needed.");
  return parts.join("\n\n");
}

async function main(): Promise<void> {
  const config = WATCH_CONFIG;
  const event = JSON.parse(readFileSync(requireEnv("GITHUB_EVENT_PATH"), "utf-8")) as PullRequestEvent;
  const contentDir = requireEnv("PR_CONTENT_DIR");
  const octokit = new Octokit({ auth: requireEnv("GITHUB_TOKEN") });
  const owner = event.repository.owner.login;
  const repo = event.repository.name;
  const pr = event.pull_request;

  const prFiles = await octokit.paginate(octokit.pulls.listFiles, { owner, repo, pull_number: pr.number, per_page: 100 });
  const changedFiles: ChangedFileInput[] = prFiles.map((file) => ({ path: file.filename, patch: file.patch }));

  const outcome = await runDriftCheck({
    mode: "pre-merge",
    config,
    apiKey: requireEnv("ANTHROPIC_API_KEY"),
    pr: { number: pr.number, title: pr.title },
    changedFiles,
    docs: loadDocsFromDisk(contentDir, config),
    navConfigContent: readIfExists(path.join(contentDir, config.watchedNavConfigPath)),
    docsClaudeMd: readIfExists(path.join(contentDir, config.watchedDocsFolder, "CLAUDE.md")),
    maxInputChars: maxInputCharsFromEnv(),
  });

  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  const writeSummary = (text: string) => {
    console.log(text);
    if (summaryFile) appendFileSync(summaryFile, `${text}\n`);
  };

  if (outcome.status === "skipped") {
    writeSummary(`Drift check skipped: ${outcome.reason}.`);
    return;
  }

  console.log(`[drift-check] PR #${pr.number}: ${formatUsage(outcome.usage)}`);

  if (outcome.status === "clean") {
    writeSummary(`No doc drift found.\n\n${outcome.summary}`);
    return;
  }

  for (const { edit, reason } of outcome.rejected) {
    console.log(`[drift-check] Dropped edit to ${edit.path}: ${reason}`);
  }

  // Anchor each finding on the changed line that caused it. GitHub only accepts
  // review comments on lines inside the diff, so fall back to the first added
  // line of a changed watched file when Claude's line isn't one of those.
  const patches = new Map(changedFiles.map((file) => [file.path, file.patch]));
  const fallbackFile = changedFiles.find((file) => isWatchedPath(file.path, config) && firstAddedLine(file.patch) !== null);

  const existing = await octokit.paginate(octokit.pulls.listReviewComments, { owner, repo, pull_number: pr.number, per_page: 100 });
  const existingBodies = new Set(existing.filter((c) => c.body.includes(MARKER)).map((c) => c.body));

  const comments: { path: string; line: number; side: "RIGHT"; body: string }[] = [];
  const unanchored: string[] = [];

  for (const finding of outcome.findings) {
    const lines = commentableLines(patches.get(finding.changed_path));
    let anchorPath = finding.changed_path;
    let anchorLine = finding.changed_line !== null && lines.has(finding.changed_line) ? finding.changed_line : null;

    if (anchorLine === null && lines.size > 0) {
      anchorLine = firstAddedLine(patches.get(finding.changed_path)) ?? Math.min(...lines);
    }
    if (anchorLine === null && fallbackFile) {
      anchorPath = fallbackFile.path;
      anchorLine = firstAddedLine(fallbackFile.patch);
    }

    const body = findingBody(finding, outcome.edits, anchorPath !== finding.changed_path);
    if (existingBodies.has(body)) continue;

    if (anchorLine === null) {
      unanchored.push(body);
    } else {
      comments.push({ path: anchorPath, line: anchorLine, side: "RIGHT", body });
    }
  }

  if (comments.length === 0 && unanchored.length === 0) {
    writeSummary("Doc drift found, but every finding is already posted on this pull request.");
    return;
  }

  const reviewBody = [
    MARKER,
    "### Drift check",
    outcome.summary,
    ...unanchored,
  ].join("\n\n");

  if (process.env.DRIFT_CHECK_DRY_RUN === "true") {
    console.log(JSON.stringify({ body: reviewBody, comments }, null, 2));
    writeSummary("Dry run: review printed above, not posted.");
    return;
  }

  await octokit.pulls.createReview({
    owner,
    repo,
    pull_number: pr.number,
    commit_id: pr.head.sha,
    event: "COMMENT",
    body: reviewBody,
    comments,
  });

  writeSummary(`Doc drift found. Posted ${comments.length} review thread(s).\n\n${outcome.summary}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
