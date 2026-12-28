---
name: verify
description: Recipe for verifying a Beacon change in the running app - how to launch the dev server, drive it with Playwright, and exercise the Editor's GitHub flow without creating real branches or PRs. Use when running /verify on a Beacon change.
---

# Verify a Beacon change

Run the app and drive it in a headless browser. Don't run `npm run test:unit` or `npm run test:e2e` here: those are the regression suite, not verification.

## Launch

If Beacon is already running on port 3000, use that server in place of 3100 below, and don't stop it. Next.js allows only one dev server per project folder. Otherwise, start one on port 3100:

```bash
npm run dev -- -p 3100 > <scratchpad>/dev.log 2>&1 &
for i in $(seq 60); do
  curl -s -o /dev/null -w "%{http_code}" http://localhost:3100/ | grep -q 200 && break
  sleep 2
done
curl -s -o /dev/null http://localhost:3100/ || { echo "Dev server didn't start:"; tail -30 <scratchpad>/dev.log; }
```

If it doesn't come up within two minutes, read `dev.log`: the usual causes are another Beacon dev server already running, port 3100 already in use, or a failing `predev` step.

`predev` syncs media and the Markdown mirror first, so the first start takes a few seconds. When you're done, stop only that server: `lsof -ti:3100 -sTCP:LISTEN | xargs kill`. Stop the port 3100 server before running `npm run test:e2e`, because Playwright starts its own on port 3000.

## Drive

Write a one-off Playwright script in the scratchpad, not in `e2e/`. A script outside the repo can't resolve the project's `node_modules`, so import Playwright by absolute path. Get the repo root with `git rev-parse --show-toplevel` and put it in the import:

```js
import { chromium } from "<repo root>/node_modules/playwright/index.mjs";
```

Log `pageerror` and console errors, take screenshots, and read them as images. For locator tips, such as `.prose` matching more than one element, see the `browser-testing` skill.

## Flows worth driving

- **Doc pages:** `/<slug>/` with a trailing slash. Without it, the dev server redirects, and `curl` without `-L` sees an empty page.
- **Edit This Page:** the button on a doc page links to `/dashboard/editor/?page=<file>.mdx`.
- **Editor:** `/dashboard/editor/`. The page tree is `getByTestId("doc-tree")`, the opened file is `getByTestId("opened-doc")`, and the editor is `getByLabel("Markdown editor")`. The tree toggle is labeled **Open Page List** while a page is open.
- **Other Pages:** files in `content/docs/` that aren't in `content/nav.config.ts` belong under **Other Pages** in the tree. Every file in this repo is in the nav, so the group never shows with real data. To see it, intercept the `GET .../contents/content/docs` listing, add an extra `.mdx` entry to the real response, and check that it shows under **Other Pages**.
- **Unsaved edits:** with edits in the editor, a reload or tab close should show the browser's leave-page prompt. Playwright reports it as a `beforeunload` dialog.

## GitHub calls: real reads, intercepted writes

The Editor calls `api.github.com` from the browser. The repository comes from the git `origin` remote (`arodoni/beacon`, public). Never let a write reach GitHub, because it creates a real branch and PR. Use `page.route` on `https://api.github.com/**`:

- `GET /user`: fulfill with a fake login, so any token string signs in.
- Other GETs: `route.fetch()` with the `authorization` header removed, so the fake token doesn't cause a 401 on the public repo.
- POST, PUT and DELETE: record the request and fulfill it with a fake success, or with a 409 on the PUT to test the stale-edit path, which should then DELETE the new branch.

Before closing the context, call `await page.unrouteAll({ behavior: "ignoreErrors" })`. Otherwise an in-flight `route.fetch` throws "Request context disposed" and kills the script.

## Gotchas

- `getByRole("alert")` also matches Next.js's route announcer, which holds the page title. Scope it: `getByTestId("github-panel").getByRole("alert")`.
- `ControlOrMeta+End` doesn't move to the end of the editor textarea on macOS, so typed text lands mid-file. To append, read the value with `inputValue()` and write it back with `fill()`.
- Switching pages with unsaved edits opens a `window.confirm`. Handle it with `page.on("dialog", ...)`.
- The `/api-reference/<operation>/` pages are generated from `content/openapi.yaml`. Check them when a change touches the spec, `src/lib/openapi.ts`, or `src/components/docs/ApiOperation.tsx`.
