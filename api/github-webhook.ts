import type { IncomingMessage, ServerResponse } from "node:http";
import { loadConfig, isWatchedPath } from "./_lib/config.js";
import { verifySignature } from "./_lib/verify-signature.js";
import { createGithubClient, getChangedFiles, getFileContent, listMdxFiles } from "./_lib/github.js";
import { formatUsage, maxInputCharsFromEnv, runDriftCheck } from "./_lib/drift.js";
import { suggestionAlreadyExists, writeSuggestion } from "./_lib/blob.js";
import type { PullRequestWebhookPayload, StoredSuggestion } from "./_lib/types.js";

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function respond(res: ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const config = loadConfig();
  if (!config.automationEnabled) {
    respond(res, 200, { ok: true, skipped: "doc update automation disabled" });
    return;
  }

  if (!config.githubRepoOwner || !config.githubRepoName) {
    console.error("GITHUB_REPO_OWNER or GITHUB_REPO_NAME is not configured");
    respond(res, 500, { error: "server misconfigured" });
    return;
  }

  const rawBody = await readRawBody(req);

  const webhookSecret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("GITHUB_WEBHOOK_SECRET is not configured");
    respond(res, 500, { error: "server misconfigured" });
    return;
  }

  const signature = req.headers["x-hub-signature-256"];
  const signatureHeader = Array.isArray(signature) ? signature[0] : signature;
  if (!verifySignature(rawBody, signatureHeader, webhookSecret)) {
    respond(res, 401, { error: "invalid signature" });
    return;
  }

  const eventHeader = req.headers["x-github-event"];
  const event = Array.isArray(eventHeader) ? eventHeader[0] : eventHeader;

  if (event === "ping") {
    respond(res, 200, { ok: true, message: "pong" });
    return;
  }

  if (event !== "pull_request") {
    respond(res, 200, { ok: true, skipped: "not a pull_request event" });
    return;
  }

  let payload: PullRequestWebhookPayload;
  try {
    payload = JSON.parse(rawBody.toString("utf-8"));
  } catch {
    respond(res, 400, { error: "invalid JSON body" });
    return;
  }

  if (payload.action !== "closed" || !payload.pull_request.merged || payload.pull_request.base.ref !== "main") {
    respond(res, 200, { ok: true, skipped: "not a merge to main" });
    return;
  }

  if (
    payload.repository.owner.login !== config.githubRepoOwner ||
    payload.repository.name !== config.githubRepoName
  ) {
    respond(res, 200, { ok: true, skipped: "repository does not match configured watch target" });
    return;
  }

  const anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  const githubReadToken = process.env.GITHUB_READ_TOKEN;
  if (!anthropicApiKey || !githubReadToken) {
    console.error("ANTHROPIC_API_KEY or GITHUB_READ_TOKEN is not configured");
    respond(res, 500, { error: "server misconfigured" });
    return;
  }

  const octokit = createGithubClient(githubReadToken);
  const owner = payload.repository.owner.login;
  const repo = payload.repository.name;
  const prNumber = payload.pull_request.number;
  const baseSha = payload.pull_request.base.sha;
  const mergeSha = payload.pull_request.merge_commit_sha;

  const changedFiles = await getChangedFiles(octokit, owner, repo, baseSha, mergeSha);

  if (!changedFiles.some((file) => isWatchedPath(file.path, config))) {
    respond(res, 200, { ok: true, skipped: "no watched paths changed" });
    return;
  }

  if (await suggestionAlreadyExists(prNumber)) {
    respond(res, 200, { ok: true, skipped: "suggestion already generated for this PR" });
    return;
  }

  const [allDocPaths, navConfigContent, docsClaudeMd] = await Promise.all([
    listMdxFiles(octokit, owner, repo, config.watchedDocsFolder, mergeSha),
    getFileContent(octokit, owner, repo, config.watchedNavConfigPath, mergeSha),
    getFileContent(octokit, owner, repo, `${config.watchedDocsFolder}/CLAUDE.md`, mergeSha),
  ]);

  const docs = new Map<string, string>();
  await Promise.all(
    allDocPaths.map(async (path) => {
      const content = await getFileContent(octokit, owner, repo, path, mergeSha);
      if (content !== null) docs.set(path, content);
    }),
  );

  const outcome = await runDriftCheck({
    mode: "merged",
    config,
    apiKey: anthropicApiKey,
    pr: { number: prNumber, title: payload.pull_request.title },
    changedFiles,
    docs,
    navConfigContent,
    docsClaudeMd,
    maxInputChars: maxInputCharsFromEnv(),
  });

  if (outcome.status === "skipped") {
    console.log(`[doc-update] PR #${prNumber}: skipped - ${outcome.reason}`);
    respond(res, 200, { ok: true, skipped: outcome.reason });
    return;
  }

  console.log(`[doc-update] PR #${prNumber}: ${formatUsage(outcome.usage)}`);

  if (outcome.status === "clean") {
    console.log(`[doc-update] PR #${prNumber}: no update needed. ${outcome.summary}`);
    respond(res, 200, { ok: true, needsUpdate: false, summary: outcome.summary });
    return;
  }

  for (const { edit, reason } of outcome.rejected) {
    console.log(`[doc-update] PR #${prNumber}: rejected edit to ${edit.path}: ${reason}`);
  }

  if (outcome.files.length === 0 && outcome.navConfigContent === null) {
    console.log(`[doc-update] PR #${prNumber}: drift found but no edit applied cleanly - treating as no-op. ${outcome.summary}`);
    respond(res, 200, { ok: true, needsUpdate: false, summary: outcome.summary });
    return;
  }

  const suggestion: StoredSuggestion = {
    sourcePrNumber: prNumber,
    sourcePrUrl: payload.pull_request.html_url,
    sourcePrTitle: payload.pull_request.title,
    summary: outcome.summary,
    files: outcome.files,
    navConfigContent: outcome.navConfigContent,
    generatedAt: new Date().toISOString(),
    status: "pending",
  };

  const blobUrl = await writeSuggestion(prNumber, suggestion);

  console.log(`[doc-update] PR #${prNumber}: suggestion written to ${blobUrl}`);
  console.log(`[doc-update] Summary: ${outcome.summary}`);

  respond(res, 200, { ok: true, needsUpdate: true, blobUrl, summary: outcome.summary });
}
