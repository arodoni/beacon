---
name: npm-publish
description: Bump and publish the create-beacon-docs package to npm. Use when the user asks to publish, release, or bump create-beacon-docs, or says "npm publish", usually right after a PR that touched packages/create-beacon-docs/ was merged to main. Also use when `npm publish` fails with E404 or E401, which here means npm isn't logged in.
---

# Publish create-beacon-docs

`packages/create-beacon-docs/` is published to npm separately from Beacon.
Publish only code that's already merged to main. Never push to GitHub, and
never commit on main.

## 1. Check the starting state

```bash
git branch --show-current
git status --short
git fetch -q origin
[ "$(git rev-parse main)" = "$(git rev-parse origin/main)" ] && echo up-to-date
```

- The current branch must be `main` and match `origin/main`. If the merged
  feature branch is still checked out, run the `merged-to-main` skill first.

- If a `bump-create-beacon-docs-*` branch is checked out, or there are
  uncommitted changes, stop and show them. A leftover `package.json` version
  change usually means an earlier publish wasn't committed. Compare it with
  `npm view create-beacon-docs version` and ask the user what to do.

## 2. Choose the version bump

List the changes to shipped files since the last published version:

```bash
cd packages/create-beacon-docs
v=$(npm view create-beacon-docs version)
last=$(git log -1 --format=%H -S"\"version\": \"$v\"" main -- package.json)
git log --oneline "$last"..main -- index.js template package.json README.md
```

This finds the commit that set the published version, not a commit message,
because squash merges replace commit messages with the PR title.

- If `$last` is empty, the published version isn't on main yet, which
  usually means the previous bump PR hasn't merged. Say so and stop.

- If no commits are listed, there's nothing to publish. Say so and stop.

Otherwise, propose a bump type and wait for the user to confirm it:

- `patch`: fixes and template wording.
- `minor`: new CLI options.
- `major`: breaking CLI changes.

## 3. Check the npm login

```bash
npm whoami
```

If this fails with `E401`, ask the user to run `npm login` themselves. It
opens a browser, so Claude can't complete it. Without a login, `npm publish`
fails with a misleading `E404 Not Found - PUT`, not a 401.

## 4. Branch, bump, and preview

Work out the new version from the bump type, and create its branch before
changing `package.json`, because nothing is edited on main. The branch starts
from the up-to-date main, so the package still contains only merged code plus
the new version number.

```bash
git checkout -b bump-create-beacon-docs-<version> &&
  cd "$(git rev-parse --show-toplevel)/packages/create-beacon-docs" &&
  npm version <patch|minor|major> --no-git-tag-version &&
  npm publish --dry-run
```

If the branch already exists, an earlier attempt wasn't finished. Stop, show
what's on it, and ask the user what to do.

The `--dry-run` file list should contain only `index.js`, `template/`,
`package.json`, `README.md`, and `LICENSE`. If anything else shows up, stop and
check the `files` field in `package.json`.

Then run the `code-review` skill at `medium` effort and show the findings. A
hook blocks the commit in step 6 without a review, and a problem found after
publishing can't be taken back.

The only change here should be the version number. If the user accepts a fix to
anything else, don't publish: undo the bump, and get the fix merged through its
own PR first.

## 5. Publish

Show the new version and ask the user to confirm before publishing. Publishing
can't be undone: npm never allows a version number to be reused.

```bash
npm publish
npm view create-beacon-docs version
```

If it fails with `EOTP`, the account uses 2FA. Ask the user for the current
code and run `npm publish --otp=<code>`, or ask them to run `npm publish`
themselves.

The new version can take a few minutes to appear after a successful publish,
because npm holds it while it validates the package. During that time,
`npm view` still shows the old version, and a second `npm publish` fails with
`E409 Conflict ... Cannot publish over previously staged version`. Neither
means the publish failed. Don't retry the publish or bump to another version.
Wait a minute, then check again, bypassing the cache:

```bash
npm view create-beacon-docs dist-tags --prefer-online
```

Only if the version still hasn't appeared after several minutes, ask the user
to check the package page on npmjs.com, and consider bumping to the next
version.

## 6. Commit the version bump

Stage the bump and mark the review from step 4:

```bash
cd "$(git rev-parse --show-toplevel)"
git add packages/create-beacon-docs/package.json
.claude/hooks/code-review-gate.sh --mark
```

Then commit as a separate command, because the hook checks the mark before a
command runs:

```bash
git commit -m "Bump create-beacon-docs to <version>"
```

## 7. Report

In one or two lines, give the published version and the branch with the bump
commit. Then ask the user to push the branch and open a PR.
