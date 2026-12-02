import type { DocEdit, DriftFinding } from "./types.js";

/**
 * Pure helpers for the post-merge fix PR (scripts/drift-fix-pr.ts). The PR
 * title, body marker, branch, and label come from fixed templates here, never
 * from Claude's output, so they always appear exactly as written.
 */

export const FIX_BRANCH_PREFIX = "drift-fix/";
export const FIX_PR_MARKER = "DRIFT CHECK PR";
export const FIX_PR_LABEL = "drift-check";

/** What the analyze job hands to the open-fix-pr job, as a workflow artifact. */
export interface DriftFixArtifact {
  sourcePr: { number: number; title: string; url: string };
  mergeSha: string;
  summary: string;
  findings: DriftFinding[];
  edits: DocEdit[];
}

export function fixBranchName(sourcePrNumber: number): string {
  return `${FIX_BRANCH_PREFIX}pr-${sourcePrNumber}`;
}

/**
 * True when a merged PR must not trigger a fix PR: it's a fix PR itself, or a
 * bot opened it. Without this guard, merging a fix PR would start another check.
 */
export function shouldSkipSourcePr(pr: { headRef: string; authorType: string; authorLogin: string }): boolean {
  return (
    pr.headRef.startsWith(FIX_BRANCH_PREFIX) ||
    pr.authorType === "Bot" ||
    pr.authorLogin.endsWith("[bot]")
  );
}

export function fixPrTitle(sourcePrTitle: string): string {
  return `${FIX_PR_MARKER}: ${sourcePrTitle}`;
}

export function fixCommitMessage(source: { number: number; title: string }): string {
  return `Fix doc drift from #${source.number}\n\nThe drift check found pages made stale by #${source.number} (${source.title}).`;
}

export function fixPrBody(artifact: DriftFixArtifact, changedPaths: string[], droppedEdits: number): string {
  const findings = artifact.findings
    .map((f) => `- \`${f.stale_path}\`: ${f.explanation}`)
    .join("\n");
  const files = changedPaths.map((p) => `- \`${p}\``).join("\n");
  const parts = [
    FIX_PR_MARKER,
    `Source PR: #${artifact.sourcePr.number} - ${artifact.sourcePr.title}`,
    `## Findings\n\n${findings}`,
    `## Files changed\n\n${files}`,
    `## Summary\n\n${artifact.summary}`,
  ];
  if (droppedEdits > 0) {
    parts.push(`${droppedEdits} suggested edit(s) didn't apply cleanly and were left out. Check the findings above for anything this PR doesn't fix.`);
  }
  parts.push("This PR was opened automatically by the drift check. It needs a human review, and only a human can merge it.");
  return parts.join("\n\n");
}
