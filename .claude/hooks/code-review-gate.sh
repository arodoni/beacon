#!/usr/bin/env bash
# Blocks `git commit` when code changed but hasn't been through /code-review.
# "Code" is every changed file except the docs pages that docs-review-gate.sh
# covers (content/**/*.mdx) and media. Other Markdown, such as AGENTS.md,
# README.md, and skills, counts as code, because it changes how agents behave.
#
# After the review and any approved fixes, run this script with --mark, which
# records a fingerprint of the current code changes. Any later edit to those
# files changes the fingerprint and re-arms the gate.
#
#   code-review-gate.sh          PreToolUse hook mode (reads hook JSON on stdin)
#   code-review-gate.sh --mark   record the current changes as reviewed
#   code-review-gate.sh --list   print the changed code files
#
# Every Bash command passes through this hook, so it only ever blocks a
# commit. A command that isn't a commit is always allowed, even when jq or git
# is missing, so the agent can still fix the problem. A commit fails closed:
# if the hook can't check it, it exits 2, which blocks the commit. Git aliases
# for commit (such as `git ci`) aren't detected.

set -uo pipefail

fail() {
  echo "code-review-gate.sh: $1." >&2
  exit 2
}

# Called only once the command is known to be a commit (or for --mark/--list).
setup() {
  for tool in git jq shasum; do
    command -v "$tool" >/dev/null 2>&1 || fail "$tool isn't installed, so the commit is blocked"
  done
  # fingerprint's git calls are checked where it's called, not by this trap.
  set -e
  trap 'fail "it failed on line $LINENO, so the commit is blocked"' ERR
  repo_root=$(git rev-parse --show-toplevel)
  cd "$repo_root"
  marker="$(git rev-parse --git-dir)/code-review-ok"
}

pathspec=(. ':(exclude,glob)content/**/*.mdx' ':(exclude)content/media' ':(exclude)public/media')

# Tracked changes (staged or not) plus untracked files, so `git add ... &&
# git commit` and `git commit -a` in one command are covered too.
changed_files() {
  {
    git diff --name-only HEAD -- "${pathspec[@]}"
    git ls-files --others --exclude-standard -- "${pathspec[@]}"
  } | sort -u
}

# Hashes the file list too, so adding, renaming, or moving an untracked file
# (even an empty one) after --mark re-arms the gate. --binary puts the content
# of changed binary files in the diff, so a second edit to one re-arms it too.
# Returns non-zero if git fails, instead of hashing partial output.
fingerprint() {
  local list diff untracked
  list=$(changed_files) || return 1
  diff=$(git diff --binary HEAD -- "${pathspec[@]}") || return 1
  untracked=$(git ls-files --others --exclude-standard -z -- "${pathspec[@]}" | { xargs -0 cat -- 2>/dev/null || true; } | shasum -a 256) || return 1
  printf '%s\n%s\n%s\n' "$list" "$diff" "$untracked" | shasum -a 256 | cut -d' ' -f1
}

# A value after a global option: one shell word, which may include quoted
# parts with spaces, such as "dir with space" or x.y="a b".
value="([^[:space:]\"']|\"[^\"]*\"|'[^']*')+"
# Long global options that take no value. Any other long option without =
# might take one, such as `--opt value commit`, so it's treated as unknown.
known_flag="--(no-pager|paginate|bare|no-replace-objects|literal-pathspecs|glob-pathspecs|noglob-pathspecs|icase-pathspecs|no-optional-locks|no-advice|no-lazy-fetch)"
# Git's global options that may come before the subcommand, such as
# -C <path>, -c key=value, --git-dir <dir>, --git-dir=<dir>, or --no-pager.
global_opt="(-[Cc][[:space:]]+${value}|--(git-dir|work-tree|namespace|super-prefix|config-env|exec-path|attr-source)([[:space:]]+|=)${value}|--[A-Za-z-]+(=${value})?|-[A-Za-z])[[:space:]]+"

# True when the shell command runs `git commit`. Each git invocation in the
# command (after ;, &&, |, a newline, a backtick, or a parenthesis, with or
# without a path such as /usr/bin/git) is checked on its own:
# - `commit` is the subcommand, after optional global options: a commit.
# - The first word after git is a plain word other than commit, such as
#   `git log --grep commit`: not a commit.
# - Anything this can't parse, such as an unknown option, with the word commit
#   in it: treated as a commit, to be safe.
is_commit() {
  local cmd=$1 segment rest prefix
  # An optional separator, an optional path (greedy, so /usr/local/git/bin/git
  # strips up to the last /), then git and the rest of the invocation.
  local invocation='^[^[:alnum:]_.~/-]?([^[:space:]]*/)?git[[:space:]]+(.*)$'
  # Join backslash-continued lines.
  cmd=${cmd//$'\\\n'/ }
  while IFS= read -r segment; do
    [ -z "$segment" ] && continue
    [[ $segment =~ $invocation ]] || continue
    rest=${BASH_REMATCH[2]}
    # Skip the global options, so the subcommand comes first.
    prefix=$(grep -oE "^(${global_opt})*" <<<"$rest" || true)
    rest=${rest#"$prefix"}
    if grep -Eq "^commit([[:space:]]|\$)" <<<"$rest"; then
      return 0
    fi
    # Unparsed options, or an unknown long option that may have eaten a
    # value, with the word commit after them: treat it as a commit.
    if grep -Eq "(^|[[:space:]])commit([[:space:]]|\$)" <<<"$rest"; then
      if grep -Eq "^[-\"']" <<<"$rest"; then
        return 0
      fi
      if grep -oE -- "--[A-Za-z-]+([[:space:]]|\$)" <<<"$prefix" | grep -Evq "^${known_flag}([[:space:]]|\$)"; then
        return 0
      fi
    fi
  done < <(grep -oE "(^|[^[:alnum:]_.-])([^[:space:];&|\`()]*/)?git[[:space:]][^;&|\`()]*" <<<"$cmd")
  return 1
}

case "${1:-}" in
  --mark)
    setup
    fp=$(fingerprint) || fail "git couldn't read the changes, so nothing was marked"
    echo "$fp" >"$marker"
    echo "Marked current code changes as reviewed."
    exit 0
    ;;
  --list)
    setup
    changed_files
    exit 0
    ;;
esac

input=$(cat)
# Without jq, search the raw hook JSON instead, so a commit is still caught.
if command -v jq >/dev/null 2>&1; then
  command=$(jq -r '.tool_input.command // empty' <<<"$input" 2>/dev/null) || command=$input
else
  command=$input
fi

is_commit "$command" || exit 0

setup

files=$(changed_files)
[ -z "$files" ] && exit 0

fp=$(fingerprint) || fail "git couldn't read the changes, so the commit is blocked"
if [ -f "$marker" ] && [ "$(cat "$marker")" = "$fp" ]; then
  exit 0
fi

reason="These code files changed but haven't been through a code review:
$files
Run the code-review skill at medium effort (high for changes to src/lib/github-editor.ts, src/drift/, or .github/workflows/). Show the findings to the user and apply only the fixes they approve. Then run .claude/hooks/code-review-gate.sh --mark as its own command, and commit in a separate command."

jq -n --arg reason "$reason" '{
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: $reason
  }
}'
