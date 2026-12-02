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

/**
 * Markup that MDX renders straight into the built page and that can run code
 * or load other sites. An edit may keep these where they already are, but may
 * never add one. (React already neutralizes `javascript:` URLs and `on*`
 * handlers, and next-mdx-remote strips `{...}` expressions and imports.)
 */
const UNSAFE_PATTERNS: { name: string; pattern: RegExp }[] = [
  { name: "<script>", pattern: /<\s*script\b/gi },
  { name: "<iframe>", pattern: /<\s*iframe\b/gi },
  { name: "<object>", pattern: /<\s*object\b/gi },
  { name: "<embed>", pattern: /<\s*embed\b/gi },
  { name: "<style>", pattern: /<\s*style\b/gi },
  { name: "<link>", pattern: /<\s*link\b/gi },
  { name: "<meta>", pattern: /<\s*meta\b/gi },
  { name: "<base>", pattern: /<\s*base\b/gi },
  { name: "<form>", pattern: /<\s*form\b/gi },
  { name: "import/export", pattern: /^\s*(?:import|export)\s/gm },
];

/** The first unsafe construct `new_string` adds beyond what `old_string` already had, if any. */
export function addedUnsafeMarkup(edit: DocEdit): string | null {
  for (const { name, pattern } of UNSAFE_PATTERNS) {
    const before = edit.old_string.match(pattern)?.length ?? 0;
    const after = edit.new_string.match(pattern)?.length ?? 0;
    if (after > before) return name;
  }
  return null;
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
 * path is allowed, isn't protected, exists, its `old_string` appears in the
 * file exactly once, and it adds no unsafe markup (see UNSAFE_PATTERNS).
 * Anything else is rejected with a reason, never guessed at.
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
    const unsafe = addedUnsafeMarkup(edit);
    if (unsafe !== null) {
      rejected.push({ edit, reason: `edit adds ${unsafe}, which isn't allowed` });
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
