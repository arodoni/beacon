/** Helpers for reading the unified-diff `patch` strings that GitHub returns per changed file. */

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function changedLines(patch: string): { removed: string[]; added: string[] } {
  const removed: string[] = [];
  const added: string[] = [];
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@") || line.startsWith("---") || line.startsWith("+++")) continue;
    if (line.startsWith("-")) removed.push(line.slice(1));
    else if (line.startsWith("+")) added.push(line.slice(1));
  }
  return { removed, added };
}

function normalizeWhitespace(lines: string[]): string {
  return lines.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * True when a patch changes only whitespace or line wrapping: the removed and
 * added text are identical once runs of whitespace are collapsed. A missing
 * patch (binary or too large) is never trivial, because we can't tell.
 */
export function isTrivialPatch(patch: string | undefined): boolean {
  if (patch === undefined) return false;
  const { removed, added } = changedLines(patch);
  return normalizeWhitespace(removed) === normalizeWhitespace(added);
}

/**
 * Line numbers (in the new version of the file) that a pull request review
 * comment can anchor to: added lines and unchanged context lines inside a hunk.
 * GitHub rejects review comments on any other line.
 */
export function commentableLines(patch: string | undefined): Set<number> {
  const lines = new Set<number>();
  if (patch === undefined) return lines;

  let next: number | null = null;
  for (const line of patch.split("\n")) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      next = Number(header[1]);
      continue;
    }
    if (next === null || line.startsWith("\\")) continue;
    if (line.startsWith("-")) continue;
    lines.add(next);
    next += 1;
  }
  return lines;
}

/** The first added line of a patch, used as a fallback anchor for a review comment. */
export function firstAddedLine(patch: string | undefined): number | null {
  if (patch === undefined) return null;
  let next: number | null = null;
  for (const line of patch.split("\n")) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      next = Number(header[1]);
      continue;
    }
    if (next === null || line.startsWith("\\") || line.startsWith("-")) continue;
    if (line.startsWith("+")) return next;
    next += 1;
  }
  return null;
}
