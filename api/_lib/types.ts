export interface PullRequestWebhookPayload {
  action: string;
  pull_request: {
    number: number;
    merged: boolean;
    merge_commit_sha: string;
    html_url: string;
    base: { ref: string; sha: string };
    head: { ref: string; sha: string };
    user: { login: string };
    title: string;
    labels?: { name: string }[];
  };
  repository: {
    owner: { login: string };
    name: string;
  };
}

export interface ProposedFile {
  path: string;
  content: string;
}

/** One find-and-replace edit Claude proposes. Applied only by `applyEdits()`. */
export interface DocEdit {
  path: string;
  old_string: string;
  new_string: string;
}

/** One stale spot Claude found, tied to the change that caused it. */
export interface DriftFinding {
  /** The changed file in the pull request that caused the drift. */
  changed_path: string;
  /** Line in the new version of `changed_path` that caused the drift, or null if unknown. */
  changed_line: number | null;
  /** The other doc page (or nav config) that is now stale. */
  stale_path: string;
  explanation: string;
}

export interface ProposeDocUpdatesResult {
  needs_update: boolean;
  summary: string;
  findings: DriftFinding[];
  edits: DocEdit[];
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export type SuggestionStatus = "pending" | "accepted" | "dismissed";

export interface StoredSuggestion {
  sourcePrNumber: number;
  sourcePrUrl: string;
  sourcePrTitle: string;
  summary: string;
  files: ProposedFile[];
  navConfigContent: string | null;
  generatedAt: string;
  status: SuggestionStatus;
}
