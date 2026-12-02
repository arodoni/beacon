/**
 * Post-merge drift fix, run by .github/workflows/drift-fix-pr.yml when a pull
 * request merges into main. It runs as two commands in two separate jobs, so
 * Claude never runs with write access:
 *
 *   analyze  Job with read-only GITHUB_TOKEN. Runs the shared drift check on
 *            the merge commit and, if drift remains, writes the findings and
 *            edits to RESULT_PATH (uploaded as a workflow artifact). Claude
 *            gets no tools.
 *   open     Job with a short-lived GitHub App token and no Claude call.
 *            Re-validates every edit with applyEdits() against the merge
 *            commit, then pushes drift-fix/pr-<n> and opens (or updates) a
 *            PR into main whose description starts with "DRIFT CHECK PR".
 *
 * Neither command approves or merges anything. The main ruleset requires a
 * human review, and only a human can merge the fix PR.
 *
 * To try either command locally without writing anything, set
 * DRIFT_CHECK_DRY_RUN=true.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Octokit } from "@octokit/rest";
import { WATCH_CONFIG, isWatchedPath } from "../src/drift/config.ts";
import { loadDocsFromDisk, readIfExists } from "../src/drift/disk.ts";
import { formatUsage, maxInputCharsFromEnv, runDriftCheck } from "../src/drift/drift.ts";
import { applyEdits } from "../src/drift/edits.ts";
import {
  FIX_PR_LABEL,
  fixBranchName,
  fixCommitMessage,
  fixPrBody,
  fixPrTitle,
  shouldSkipSourcePr,
  type DriftFixArtifact,
} from "../src/drift/fix-pr.ts";

interface MergedPullRequestEvent {
  pull_request: {
    number: number;
    title: string;
    html_url: string;
    merged: boolean;
    merge_commit_sha: string;
    base: { ref: string };
    head: { ref: string };
    user: { login: string; type: string };
  };
  repository: { owner: { login: string }; name: string };
}

const config = WATCH_CONFIG;
const dryRun = process.env.DRIFT_CHECK_DRY_RUN === "true";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function writeSummary(text: string): void {
  console.log(text);
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `${text}\n`);
}

function setOutput(name: string, value: string): void {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `${name}=${value}\n`);
}

async function changedPaths(octokit: Octokit, owner: string, repo: string, prNumber: number) {
  const files = await octokit.paginate(octokit.pulls.listFiles, { owner, repo, pull_number: prNumber, per_page: 100 });
  return files.map((file) => ({ path: file.filename, patch: file.patch }));
}

function currentFiles(contentDir: string): { docs: Map<string, string>; nav: string | null; all: Map<string, string> } {
  const docs = loadDocsFromDisk(contentDir, config);
  const nav = readIfExists(path.join(contentDir, config.watchedNavConfigPath));
  const all = new Map(docs);
  if (nav !== null) all.set(config.watchedNavConfigPath, nav);
  return { docs, nav, all };
}

async function analyze(): Promise<void> {
  setOutput("drift", "false");
  const event = JSON.parse(readFileSync(requireEnv("GITHUB_EVENT_PATH"), "utf-8")) as MergedPullRequestEvent;
  const pr = event.pull_request;
  const owner = event.repository.owner.login;
  const repo = event.repository.name;

  if (!pr.merged) {
    writeSummary("Drift fix skipped: the pull request was closed without merging.");
    return;
  }
  if (shouldSkipSourcePr({ headRef: pr.head.ref, authorType: pr.user.type, authorLogin: pr.user.login })) {
    writeSummary("Drift fix skipped: the pull request is a drift fix PR or was opened by a bot.");
    return;
  }

  const octokit = new Octokit({ auth: requireEnv("GITHUB_TOKEN") });
  const contentDir = requireEnv("CONTENT_DIR");
  const changedFiles = await changedPaths(octokit, owner, repo, pr.number);
  const { docs, nav } = currentFiles(contentDir);

  const outcome = await runDriftCheck({
    mode: "merged",
    config,
    apiKey: requireEnv("ANTHROPIC_API_KEY"),
    pr: { number: pr.number, title: pr.title },
    changedFiles,
    docs,
    navConfigContent: nav,
    docsClaudeMd: readIfExists(path.join(contentDir, config.watchedDocsFolder, "CLAUDE.md")),
    maxInputChars: maxInputCharsFromEnv(),
  });

  if (outcome.status === "skipped") {
    writeSummary(`Drift fix skipped: ${outcome.reason}.`);
    return;
  }
  console.log(`[drift-fix] PR #${pr.number}: ${formatUsage(outcome.usage)}`);
  if (outcome.status === "clean") {
    writeSummary(`No doc drift left after #${pr.number} merged.\n\n${outcome.summary}`);
    return;
  }
  for (const { edit, reason } of outcome.rejected) {
    console.log(`[drift-fix] Dropped edit to ${edit.path}: ${reason}`);
  }
  if (outcome.files.length === 0 && outcome.navConfigContent === null) {
    writeSummary(`Doc drift found, but no suggested edit applied cleanly, so no fix PR was opened.\n\n${outcome.summary}`);
    return;
  }

  const artifact: DriftFixArtifact = {
    sourcePr: { number: pr.number, title: pr.title, url: pr.html_url },
    mergeSha: pr.merge_commit_sha,
    summary: outcome.summary,
    findings: outcome.findings,
    edits: outcome.edits,
  };
  writeFileSync(requireEnv("RESULT_PATH"), JSON.stringify(artifact, null, 2));
  setOutput("drift", "true");
  writeSummary(`Doc drift found after #${pr.number} merged. A fix PR will be opened.\n\n${outcome.summary}`);
}

async function open(): Promise<void> {
  const artifact = JSON.parse(readFileSync(requireEnv("RESULT_PATH"), "utf-8")) as DriftFixArtifact;
  const [owner, repo] = requireEnv("GITHUB_REPOSITORY").split("/");
  const base = process.env.BASE_BRANCH || "main";
  const octokit = new Octokit({ auth: requireEnv("GITHUB_TOKEN") });
  const contentDir = requireEnv("CONTENT_DIR");

  // Re-validate in this job: never trust the artifact's edits blindly. Only
  // watched paths the source PR didn't change, with an exact single match.
  const protectedPaths = new Set(
    (await changedPaths(octokit, owner, repo, artifact.sourcePr.number)).map((file) => file.path),
  );
  const { files, rejected } = applyEdits({
    edits: artifact.edits,
    currentFiles: currentFiles(contentDir).all,
    isAllowedPath: (p) => isWatchedPath(p, config),
    protectedPaths,
  });
  for (const { edit, reason } of rejected) {
    console.log(`[drift-fix] Dropped edit to ${edit.path}: ${reason}`);
  }
  if (files.length === 0) {
    writeSummary("No suggested edit applied cleanly, so no fix PR was opened.");
    return;
  }

  const branch = fixBranchName(artifact.sourcePr.number);
  const title = fixPrTitle(artifact.sourcePr.title);
  const body = fixPrBody(artifact, files.map((f) => f.path), rejected.length);

  if (dryRun) {
    console.log(JSON.stringify({ branch, base, title, body, files: files.map((f) => f.path) }, null, 2));
    writeSummary("Dry run: fix PR printed above, not opened.");
    return;
  }

  // Build one commit on top of the merge commit with the Git Data API, so no
  // git credentials are ever written to disk.
  const { data: mergeCommit } = await octokit.git.getCommit({ owner, repo, commit_sha: artifact.mergeSha });
  const { data: tree } = await octokit.git.createTree({
    owner,
    repo,
    base_tree: mergeCommit.tree.sha,
    tree: files.map((file) => ({ path: file.path, mode: "100644" as const, type: "blob" as const, content: file.content })),
  });
  const { data: commit } = await octokit.git.createCommit({
    owner,
    repo,
    message: fixCommitMessage(artifact.sourcePr),
    tree: tree.sha,
    parents: [artifact.mergeSha],
  });

  try {
    await octokit.git.updateRef({ owner, repo, ref: `heads/${branch}`, sha: commit.sha, force: true });
  } catch (err: unknown) {
    if ((err as { status?: number }).status !== 422 && (err as { status?: number }).status !== 404) throw err;
    await octokit.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: commit.sha });
  }

  const { data: existing } = await octokit.pulls.list({ owner, repo, state: "open", head: `${owner}:${branch}`, base });
  let prNumber: number;
  let prUrl: string;
  if (existing.length > 0) {
    const { data } = await octokit.pulls.update({ owner, repo, pull_number: existing[0].number, title, body });
    prNumber = data.number;
    prUrl = data.html_url;
  } else {
    const { data } = await octokit.pulls.create({ owner, repo, base, head: branch, title, body });
    prNumber = data.number;
    prUrl = data.html_url;
  }

  try {
    await octokit.issues.addLabels({ owner, repo, issue_number: prNumber, labels: [FIX_PR_LABEL] });
  } catch (err: unknown) {
    console.warn(`[drift-fix] Couldn't add the ${FIX_PR_LABEL} label: ${(err as Error).message}`);
  }

  writeSummary(`Opened fix PR #${prNumber} for drift from #${artifact.sourcePr.number}: ${prUrl}`);
}

const command = process.argv[2];
const run = command === "analyze" ? analyze : command === "open" ? open : null;
if (!run) {
  console.error("Usage: drift-fix-pr.ts <analyze|open>");
  process.exit(2);
}
run().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
