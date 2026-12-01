import type { DocEdit, ProposedFile } from "./types.js";

export interface RejectedEdit {
  edit: DocEdit;
  reason: string;
}

export interface AppliedEdits {
  /** Full new content for every file at least one edit changed. */
  files: ProposedFile[];
  rejected: RejectedEdit[];
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/**
 * Applies find-and-replace edits proposed by Claude, deterministically and in
 * order. Claude never writes a whole file: an edit is applied only when its
 * path is allowed, isn't protected, exists, and its `old_string` appears in the
 * file exactly once. Anything else is rejected with a reason, never guessed at.
 */
export function applyEdits(params: {
  edits: DocEdit[];
  currentFiles: Map<string, string>;
  isAllowedPath: (path: string) => boolean;
  protectedPaths: Set<string>;
}): AppliedEdits {
  const working = new Map<string, string>();
  const rejected: RejectedEdit[] = [];

  for (const edit of params.edits) {
    if (!params.isAllowedPath(edit.path)) {
      rejected.push({ edit, reason: "path is outside the allowed docs paths" });
      continue;
    }
    if (params.protectedPaths.has(edit.path)) {
      rejected.push({ edit, reason: "path was changed by the triggering pull request" });
      continue;
    }
    const content = working.get(edit.path) ?? params.currentFiles.get(edit.path);
    if (content === undefined) {
      rejected.push({ edit, reason: "file does not exist" });
      continue;
    }
    if (edit.old_string === "" || edit.old_string === edit.new_string) {
      rejected.push({ edit, reason: "edit is empty or makes no change" });
      continue;
    }
    const occurrences = countOccurrences(content, edit.old_string);
    if (occurrences !== 1) {
      rejected.push({ edit, reason: `old_string matched ${occurrences} times, expected exactly 1` });
      continue;
    }
    working.set(edit.path, content.replace(edit.old_string, () => edit.new_string));
  }

  const files = [...working.entries()]
    .filter(([path, content]) => content !== params.currentFiles.get(path))
    .map(([path, content]) => ({ path, content }));

  return { files, rejected };
}
