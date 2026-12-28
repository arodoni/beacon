# AGENTS.md

## Project status

- Beacon is a Next.js 16 project using the App Router.
- The home page is `src/app/(site)/page.tsx`. The Editor page is `src/app/(site)/dashboard/editor/page.tsx`, with the Markdown workspace in `src/components/MarkdownWorkspace.tsx`.
- Styling is implemented using Tailwind CSS v4 and app-level CSS in `src/app/globals.css`.

## Guidance for AI coding agents

- Treat this as a frontend-first docs editor project.
- Preserve the existing Next.js App Router layout and the client-side Markdown editing experience.
- Use `react-markdown` with `remark-gfm` for rendering Markdown.
- In server-rendered API routes that require sign-in, use the auth helper, because it refreshes expired tokens. The `/api/v1/` routes are public and static, so don't add auth to them.
- Follow the [Google developer documentation style guide](https://developers.google.com/style) for prose written in docs content or UI copy.
- Use Title Case for UI labels (e.g. nav items, buttons, pane titles). Note this overrides the Google style guide's usual sentence-case preference for headings.
- Use Sentence case for in-page section titles (H2/H3 headings within docs content), matching the Google style guide's usual preference.
- Write one paragraph per topic or idea, in docs content, the README, UI copy, and responses. When a paragraph starts covering a second idea, split it into its own paragraph.
- Always ask and get explicit acceptance before applying a suggested fix or change. Don't implement it as part of surfacing the suggestion.

## When expanding features

- Keep the live editor and preview tightly integrated in `src/components/MarkdownWorkspace.tsx`.
- Add new UI components under `src/components/`.
- Avoid changing the repository layout unless you also update the app entrypoint and README.
- When you add a component to `src/components/docs/Mdx.tsx`, add a matching conversion to `mdxToMarkdown()` in `src/lib/mdx-to-markdown.ts`. Without one, the component's raw JSX tags leak into the `.md` mirrors, `/llms-full.txt`, the REST API's `markdown` field, and the Editor's preview. Convert it to the closest plain Markdown equivalent, the way `Callout` becomes a blockquote, list it in the converter's doc comment, and add a sample for it in `src/lib/markdown-mirror.test.ts`. That test fails if a registered component has no sample or if any mirror contains raw component tags.
- When you implement a new feature, don't add an entry to `content/docs/release-notes.mdx` on your own. Ask the user whether the feature needs a release note, and add a dated entry only if they say yes.
- When you implement a new feature, update `IMPLEMENTATION.md` to describe how it works, including the implementation files list and the architecture diagram if they're affected. This file is gitignored, so the update won't appear in the diff or the PR.

## create-beacon-docs package

- `packages/create-beacon-docs/` is published to npm separately. When a change touches a file it ships (`index.js`, `template/`, `package.json`, or `README.md`), remind the user to bump its version and republish: run `npm version patch|minor|major` and then `npm publish` in that directory, after the PR merges. Use patch for fixes and template wording, minor for new options, and major for breaking CLI changes.
- The scaffolder relies on parts of Beacon: the `projectName` line in `src/lib/site.ts`, `.env.example`, `content/docs/*.mdx`, and `content/nav.config.ts`. If a change renames or moves any of these, flag that `packages/create-beacon-docs/index.js` may need updating, followed by a version bump.
- Changes to the rest of Beacon don't need a version bump, because the scaffolder downloads the latest `main` from GitHub.

## Committing docs changes

A PreToolUse hook blocks `git commit` until the current `.mdx` changes under `content/` have been reviewed and marked:

- Run the `docs-review` skill first. It runs as a separate forked agent that only reads and reports, so it judges the text instead of what its author meant. Show its findings to the user, and apply only the fixes they accept. To see which files need a review, run `.claude/hooks/docs-review-gate.sh --list`.

- After the approved fixes are in, mark the review with `.claude/hooks/docs-review-gate.sh --mark`. This saves a fingerprint of the current `.mdx` changes, and any later edit to those files invalidates it, so mark last, right before committing.

- Run `--mark` and `git commit` as two separate commands. The hook checks before a command runs, so `--mark && git commit` in one line still gets blocked.

## Committing code changes

A second PreToolUse hook blocks `git commit` until the current code changes have been through `/code-review` and been marked. Code is every changed file except docs pages (`content/**/*.mdx`) and media. Other Markdown, such as this file, `README.md`, and skills, counts as code. A commit with both code and docs pages needs both reviews.

- Run the `code-review` skill at `medium` effort. Use `high` for changes to `src/lib/github-editor.ts`, `src/drift/`, or `.github/workflows/`, which handle tokens and repository writes. Don't use `max` or `ultra` unless the user asks. To see which files need a review, run `.claude/hooks/code-review-gate.sh --list`.

- Show the findings to the user and apply only the fixes they accept.

- After the approved fixes are in, mark the review with `.claude/hooks/code-review-gate.sh --mark`, as its own command right before `git commit`. Like the docs mark, any later edit to the code invalidates it, including adding or renaming a file.

- The hook only ever blocks a commit. If it can't check one, such as when `jq` is missing, it blocks the commit, but other commands still run. It doesn't recognize Git aliases for `commit`, such as `git ci`, so use `git commit`. A command that only mentions `git commit` in its text, such as an edit script, can also be blocked. Run such text from a file instead.

## Git / PR workflow

- When updating code or docs, use the current branch. Don't create a new branch, even if the change seems unrelated to the branch's existing work.
- If the current branch is `main`, pull the latest `main`, then create a new feature branch and make the update there. Never commit directly to the `main` branch.
- Never push commits directly to GitHub. Always open a pull request instead.
- Never merge a pull request.

See `content/docs/CLAUDE.md` for AI retrieval optimization guidance (frontmatter, heading structure, canonical URLs) that applies when editing docs content.
