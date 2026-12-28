#!/usr/bin/env bash
# Stop hook: runs the unit tests when Claude finishes a turn, if the files they
# cover changed since the last pass. Exit 2 sends Claude back to work. Exit 1
# only shows the user an error and lets Claude stop.
#
# A failure blocks at most twice per turn. It doesn't block again if nothing
# changed since the last failure, so Claude can stop and report a failure that
# it shouldn't fix.

set -uo pipefail

input=$(cat)
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 1

for tool in git jq npm shasum; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Unit tests didn't run: $tool isn't installed." >&2; exit 1; }
done
[ -d node_modules ] || { echo "Unit tests didn't run: run npm install first." >&2; exit 1; }

session=$(jq -r '.session_id // "unknown"' <<<"$input" | tr -cd 'A-Za-z0-9_-')
retry=$(jq -r '.stop_hook_active // false' <<<"$input")
state="$(git rev-parse --git-dir)/unit-tests-stop" || exit 1
mkdir -p "$state" || exit 1
passed="$state/passed"
failed="$state/failed-$session"
tries="$state/tries-$session"
find "$state" -type f -mtime +7 -delete 2>/dev/null

paths=(src scripts content package.json package-lock.json tsconfig.json)
# HEAD, tracked changes, and untracked files (names and content).
# Returns non-zero if git fails, instead of hashing partial output.
fingerprint() {
  local head diff untracked
  head=$(git rev-parse HEAD) || return 1
  diff=$(git diff --no-ext-diff --no-textconv --binary HEAD -- "${paths[@]}") || return 1
  untracked=$(git ls-files --others --exclude-standard -z -- "${paths[@]}" | xargs -0 shasum -a 256 -- /dev/null) || return 1
  printf '%s\n%s\n%s\n' "$head" "$diff" "$untracked" | shasum -a 256 | cut -d' ' -f1
}
fp=$(fingerprint) || { echo "Unit tests didn't run: git couldn't read the changes." >&2; exit 1; }

[ "$(cat "$passed" 2>/dev/null)" = "$fp" ] && exit 0
# A new turn starts a new count.
[ "$retry" = "true" ] || rm -f "$tries"

if output=$(npm run --silent test:unit 2>&1); then
  echo "$fp" >"$passed"
  rm -f "$failed" "$tries"
  exit 0
fi

last_failed=$(cat "$failed" 2>/dev/null)
echo "$fp" >"$failed"
n=$(($(cat "$tries" 2>/dev/null || echo 0) + 1))
echo "$n" >"$tries"

if [ "$last_failed" = "$fp" ] || [ "$n" -ge 3 ]; then
  echo "Unit tests are still failing. Run npm run test:unit to see why." >&2
  exit 1
fi

{
  echo "Unit tests failed (npm run test:unit). If your changes caused this, fix it before you finish. If not, don't change anything: tell the user what fails."
  tail -n 60 <<<"$output"
} >&2
exit 2
