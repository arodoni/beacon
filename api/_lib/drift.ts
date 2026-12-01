import { isWatchedPath, type WatchConfig } from "./config.js";
import { isTrivialPatch } from "./diff.js";
import { applyEdits, type RejectedEdit } from "./edits.js";
import { buildSystemPrompt, buildUserContent, type DriftMode } from "./prompt.js";
import { proposeDocUpdates } from "./claude.js";
import type { DocEdit, DriftFinding, ProposedFile, TokenUsage } from "./types.js";

/**
 * The shared drift check, used by both the pre-merge GitHub Action
 * (scripts/drift-check-pr.ts) and the post-merge webhook (api/github-webhook.ts).
 * It takes what changed and the current docs, and returns findings plus fixed
 * file contents. It does no I/O of its own besides the one Claude call, so the
 * two entry points can't drift apart in how they judge staleness.
 */

/** About 100k input tokens at ~4 characters per token. Override with DRIFT_MAX_INPUT_CHARS. */
export const DEFAULT_MAX_INPUT_CHARS = 400_000;

export interface ChangedFileInput {
  path: string;
  patch?: string;
}

export interface DriftInput {
  mode: DriftMode;
  config: WatchConfig;
  apiKey: string;
  pr: { number: number; title: string };
  changedFiles: ChangedFileInput[];
  /** Every current doc page (path to content), including the changed ones. */
  docs: Map<string, string>;
  navConfigContent: string | null;
  docsClaudeMd: string | null;
  maxInputChars?: number;
  /** Injected for tests. Defaults to the real Claude call. */
  propose?: typeof proposeDocUpdates;
}

export type DriftOutcome =
  | { status: "skipped"; reason: string }
  | { status: "clean"; summary: string; usage: TokenUsage }
  | {
      status: "drift";
      summary: string;
      findings: DriftFinding[];
      /** Fixed full contents of stale doc pages (never the nav config). */
      files: ProposedFile[];
      navConfigContent: string | null;
      edits: DocEdit[];
      rejected: RejectedEdit[];
      usage: TokenUsage;
    };

export function maxInputCharsFromEnv(env: Record<string, string | undefined> = process.env): number {
  const parsed = Number(env.DRIFT_MAX_INPUT_CHARS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_INPUT_CHARS;
}

export async function runDriftCheck(input: DriftInput): Promise<DriftOutcome> {
  const { config } = input;
  const triggering = input.changedFiles.filter((file) => isWatchedPath(file.path, config));

  if (triggering.length === 0) {
    return { status: "skipped", reason: "no watched paths changed" };
  }
  if (triggering.every((file) => isTrivialPatch(file.patch))) {
    return { status: "skipped", reason: "only whitespace or line-wrapping changes" };
  }

  const triggeringPaths = new Set(triggering.map((file) => file.path));
  const otherDocs = [...input.docs.entries()]
    .filter(([path]) => !triggeringPaths.has(path))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, content]) => ({ path, content }));

  const systemPrompt = buildSystemPrompt(config, input.docsClaudeMd ?? "(no CLAUDE.md found)", input.mode);
  const userContent = buildUserContent({
    mode: input.mode,
    sourcePrNumber: input.pr.number,
    sourcePrTitle: input.pr.title,
    triggeringDiffs: triggering.map((file) => ({ path: file.path, patch: file.patch })),
    otherDocs,
    navConfigContent: input.navConfigContent ?? `(${config.watchedNavConfigPath} not found)`,
  });

  // Never truncate silently: a partial doc set would hide drift. Skip loudly instead.
  const maxInputChars = input.maxInputChars ?? DEFAULT_MAX_INPUT_CHARS;
  const inputChars = systemPrompt.length + userContent.length;
  if (inputChars > maxInputChars) {
    return {
      status: "skipped",
      reason: `input is ${inputChars} characters, over the ${maxInputChars}-character budget (DRIFT_MAX_INPUT_CHARS)`,
    };
  }

  const propose = input.propose ?? proposeDocUpdates;
  const { result, usage } = await propose({ apiKey: input.apiKey, systemPrompt, userContent });

  if (!result.needs_update || result.findings.length === 0) {
    return { status: "clean", summary: result.summary, usage };
  }

  const currentFiles = new Map(input.docs);
  if (input.navConfigContent !== null) currentFiles.set(config.watchedNavConfigPath, input.navConfigContent);

  const { files, rejected } = applyEdits({
    edits: result.edits,
    currentFiles,
    isAllowedPath: (path) => isWatchedPath(path, config),
    protectedPaths: triggeringPaths,
  });

  const navFile = files.find((file) => file.path === config.watchedNavConfigPath);

  return {
    status: "drift",
    summary: result.summary,
    findings: result.findings,
    files: files.filter((file) => file.path !== config.watchedNavConfigPath),
    navConfigContent: navFile?.content ?? null,
    edits: result.edits.filter((edit) => !rejected.some((r) => r.edit === edit)),
    rejected,
    usage,
  };
}

export function formatUsage(usage: TokenUsage): string {
  return `input_tokens=${usage.inputTokens} output_tokens=${usage.outputTokens}`;
}
