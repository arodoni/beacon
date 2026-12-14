import { test, expect, errors, type Page, type Route } from "@playwright/test";

/**
 * The Editor talks to api.github.com from the browser. Every call is mocked
 * here; the dev server detects the fake repository test-owner/test-repo from
 * GITHUB_REPOSITORY (see playwright.config.ts).
 */

const api = "https://api.github.com";
const repo = `${api}/repos/test-owner/test-repo`;

const quickstart = [
  "---",
  "title: Quickstart",
  "description: Get started.",
  "---",
  "",
  "# Quickstart for {{productName}}",
  "",
  "Some text.",
  "",
  '<Callout type="tip">',
  "  Keep it short.",
  "</Callout>",
  "",
].join("\n");

const files = ["introduction.mdx", "quickstart.mdx", "release-notes.mdx", "orphan.mdx", "CLAUDE.md"];

type Call = { method: string; url: string; body: unknown };

async function mockGitHub(page: Page, { fork = false } = {}): Promise<Call[]> {
  const calls: Call[] = [];
  await page.route(`${api}/**`, async (route: Route) => {
    const request = route.request();
    const url = request.url().split("?")[0];
    const method = request.method();
    calls.push({ method, url, body: request.postDataJSON?.() ?? null });
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });

    if (url === `${api}/user`) return json({ login: "tester" });
    if (url === repo) return json({ default_branch: "main", fork });
    if (url === `${repo}/contents/content/docs`)
      return json(files.map((name) => ({ type: "file", name, path: `content/docs/${name}` })));
    if (url === `${repo}/contents/content/docs/unmerged.mdx`) return json({ message: "Not Found" }, 404);
    if (url.startsWith(`${repo}/contents/content/docs/`) && method === "GET")
      return json({ sha: "blob-sha", encoding: "base64", content: Buffer.from(quickstart).toString("base64") });
    if (url === `${repo}/git/ref/heads/main`) return json({ object: { sha: "main-sha" } });
    if (url === `${repo}/git/refs`) return json({}, 201);
    if (url.startsWith(`${repo}/contents/content/docs/`) && method === "PUT") return json({}, 200);
    if (url === `${repo}/pulls`)
      return json({ html_url: "https://github.com/test-owner/test-repo/pull/7", number: 7 }, 201);
    return route.fulfill({ status: 500, json: { message: `unexpected ${method} ${url}` } });
  });
  return calls;
}

/** Records each dialog's type and dismisses it. */
function recordDialogs(page: Page): string[] {
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.type());
    await dialog.dismiss();
  });
  return dialogs;
}

/**
 * Reloads when a beforeunload prompt is expected, and fails unless one
 * appears. Dismissing the prompt cancels the navigation, so the reload never
 * finishes: once the prompt has appeared, only that reload timeout is
 * expected, and any other error still fails the test.
 */
async function reloadExpectingPrompt(page: Page) {
  const prompt = page.waitForEvent("dialog", {
    predicate: (dialog) => dialog.type() === "beforeunload",
    timeout: 10_000,
  });
  const reload = page.reload({ timeout: 3000 }).catch((error) => {
    if (!(error instanceof errors.TimeoutError)) throw error;
  });
  await prompt;
  await reload;
}

test.describe("Editor", () => {
  test("shows the page tree and no editing panes until a page is open", async ({ page }) => {
    await mockGitHub(page);
    await page.goto("/dashboard/editor");

    const tree = page.getByTestId("doc-tree");
    await expect(tree.getByRole("button", { name: /Quickstart/ })).toBeVisible();
    await expect(tree.getByText("Get Started")).toBeVisible();
    // Files missing from the navigation are still listed; non-.mdx files aren't.
    await expect(tree.getByText("Other Pages")).toBeVisible();
    await expect(tree.getByRole("button", { name: "orphan.mdx" })).toBeVisible();
    await expect(tree.getByText("CLAUDE.md")).toHaveCount(0);

    await expect(page.getByLabel("Markdown editor")).toHaveCount(0);
    await expect(page.getByText("New Doc")).toHaveCount(0);
  });

  test("opens a page from the tree and previews it with typography styling", async ({ page }) => {
    await mockGitHub(page);
    await page.goto("/dashboard/editor");
    await page.getByTestId("doc-tree").getByRole("button", { name: /Quickstart/ }).click();
    await expect(page.getByTestId("opened-doc")).toContainText("content/docs/quickstart.mdx");
    await expect(page).toHaveURL(/[?&]page=quickstart\.mdx/);

    const preview = page.getByTestId("markdown-preview");
    const heading = preview.locator("h1");
    await expect(heading).toHaveText(/^Quickstart for /);
    await expect(heading).not.toContainText("{{");
    await expect(preview.locator("blockquote")).toContainText("Keep it short.");
    await expect(preview).not.toContainText("title: Quickstart");

    // Regression guard: a `not-prose` ancestor around the Editor page used to
    // suppress all Tailwind Typography styling inside the preview pane.
    const headingSize = await heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const paragraphSize = await preview
      .locator("p")
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(headingSize).toBeGreaterThan(paragraphSize);

    // The live preview follows the editor.
    await page.getByLabel("Markdown editor").fill("# Hello Test\n\n- item one\n- item two\n");
    await expect(preview.locator("h1")).toHaveText("Hello Test");
    await expect(preview.locator("li")).toHaveCount(2);
  });

  test("Edit This Page on a page opens it, and Create PR opens a pull request", async ({ page }) => {
    const calls = await mockGitHub(page);
    await page.goto("/quickstart");
    await page.getByRole("link", { name: "Edit This Page" }).click();
    await expect(page.getByTestId("opened-doc")).toContainText("content/docs/quickstart.mdx");

    await page.getByLabel("GitHub personal access token").fill("github_pat_test");
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page.getByText("@tester")).toBeVisible();

    const createPr = page.getByRole("button", { name: "Create PR" });
    await expect(createPr).toBeDisabled();
    await page.getByLabel("Markdown editor").fill(quickstart.replace("Keep it short.", "Keep it shorter."));
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    await createPr.click();

    await expect(page.getByRole("link", { name: "Opened PR #7" })).toBeVisible();
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.body).toMatchObject({ sha: "blob-sha", message: "Update quickstart.mdx" });
    expect((put?.body as { branch: string }).branch).toMatch(/^editor\/quickstart-\d{8}-\d{6}$/);
    const pr = calls.find((c) => c.url === `${repo}/pulls`);
    expect(pr?.body).toMatchObject({ base: "main", draft: false, title: "Update quickstart.mdx" });
  });

  test("asks before a reload drops unsaved edits", async ({ page }) => {
    await mockGitHub(page);
    await page.goto("/dashboard/editor/?page=quickstart.mdx");
    await expect(page.getByTestId("opened-doc")).toContainText("content/docs/quickstart.mdx");

    const dialogs = recordDialogs(page);

    // No edits: the reload goes through without a prompt.
    await page.reload();
    await expect(page.getByTestId("opened-doc")).toContainText("content/docs/quickstart.mdx");
    expect(dialogs).toEqual([]);

    // With edits, the browser asks first. Dismissing it keeps the edits.
    const editor = page.getByLabel("Markdown editor");
    await editor.fill(`${quickstart}\nAn unsaved line.\n`);
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    // Chromium only shows a beforeunload prompt after a user gesture on the page.
    await page.getByTestId("opened-doc").click();
    await reloadExpectingPrompt(page);
    await expect.poll(() => dialogs).toEqual(["beforeunload"]);
    await expect(editor).toHaveValue(/An unsaved line\./);

    // Back to the opened text: no prompt again.
    await editor.fill(quickstart);
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("opened-doc")).toContainText("content/docs/quickstart.mdx");
    expect(dialogs).toEqual(["beforeunload"]);
  });

  test("doesn't ask before a reload once the edits are in a pull request", async ({ page }) => {
    await mockGitHub(page);
    await page.goto("/dashboard/editor/?page=quickstart.mdx");
    // The token field moves above the PR fields once the page opens.
    await expect(page.getByTestId("opened-doc")).toContainText("content/docs/quickstart.mdx");
    await page.getByLabel("GitHub personal access token").fill("github_pat_test");
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page.getByText("@tester")).toBeVisible();

    const dialogs = recordDialogs(page);
    const editor = page.getByLabel("Markdown editor");
    await editor.fill(`${quickstart}\nSent in a PR.\n`);
    await page.getByRole("button", { name: "Create PR" }).click();
    await expect(page.getByRole("link", { name: "Opened PR #7" })).toBeVisible();
    await expect(page.getByTestId("opened-doc")).toContainText("Sent in PR #7");
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);

    await page.getByTestId("opened-doc").click();
    await page.reload();
    await expect(page.getByTestId("opened-doc")).toContainText("content/docs/quickstart.mdx");
    expect(dialogs).toEqual([]);
  });

  test("asks before an in-app link drops unsaved edits", async ({ page }) => {
    await mockGitHub(page);
    await page.goto("/dashboard/editor/?page=quickstart.mdx");
    await expect(page.getByTestId("opened-doc")).toContainText("content/docs/quickstart.mdx");

    const dialogs = recordDialogs(page);
    const editor = page.getByLabel("Markdown editor");
    await editor.fill(`${quickstart}\nAn unsaved line.\n`);

    // A link to the Editor itself, such as the sidebar's, doesn't ask, and
    // leaves the URL on the open page.
    await page.getByRole("link", { name: "Editor", exact: true }).first().click();
    await expect(page).toHaveURL(/[?&]page=quickstart\.mdx/);
    await expect(editor).toHaveValue(/An unsaved line\./);
    expect(dialogs).toEqual([]);

    // Cancelling the prompt keeps the Editor open with the edits.
    const releaseNotes = page.getByRole("link", { name: "Release Notes" }).first();
    await releaseNotes.click();
    await expect.poll(() => dialogs).toEqual(["confirm"]);
    await expect(page).toHaveURL(/\/dashboard\/editor\//);
    await expect(editor).toHaveValue(/An unsaved line\./);

    // Accepting it leaves the page.
    page.removeAllListeners("dialog");
    page.once("dialog", (dialog) => dialog.accept());
    await releaseNotes.click();
    await expect(page).toHaveURL(/\/release-notes/);
  });

  test("refuses a ?page= that isn't an editable file", async ({ page }) => {
    await mockGitHub(page);
    await page.goto("/dashboard/editor/?page=..%2Fnav.config.ts");
    await expect(page.getByText(/The Editor can't open/)).toBeVisible();
    await expect(page.getByLabel("Markdown editor")).toHaveCount(0);
  });

  test("explains a page that isn't on the default branch yet", async ({ page }) => {
    await mockGitHub(page);
    await page.goto("/dashboard/editor/?page=unmerged.mdx");
    await expect(page.getByText("content/docs/unmerged.mdx isn't on the main branch on GitHub yet.")).toBeVisible();
    await expect(page.getByText(/The token can't access/)).toHaveCount(0);
    await expect(page.getByLabel("Markdown editor")).toHaveCount(0);
  });

  test("drops a saved token on reload only when GitHub rejects it", async ({ page }) => {
    await mockGitHub(page);
    // Routes added later run first, so this decides how GET /user answers.
    let userAnswer: { status: number; message: string } | null = null;
    await page.route(`${api}/user`, (route) =>
      userAnswer
        ? route.fulfill({ status: userAnswer.status, json: { message: userAnswer.message } })
        : route.fulfill({ json: { login: "tester" } }),
    );
    const saved = () => page.evaluate(() => sessionStorage.getItem("beacon-github-token"));

    await page.goto("/dashboard/editor/");
    await page.evaluate(() => sessionStorage.setItem("beacon-github-token", "github_pat_test"));

    // A rate limit keeps the token and says why the user is signed out.
    userAnswer = { status: 403, message: "API rate limit exceeded for 203.0.113.5." };
    await page.reload();
    await expect(page.getByText(/couldn't check the token saved in this tab/)).toBeVisible();
    await expect(page.getByLabel("GitHub personal access token")).toBeVisible();
    expect(await saved()).toBe("github_pat_test");

    // Once GitHub answers again, a reload signs back in.
    userAnswer = null;
    await page.reload();
    await expect(page.getByText("@tester")).toBeVisible();

    // A 401 means the token is bad, so it's removed.
    userAnswer = { status: 401, message: "Bad credentials" };
    await page.reload();
    await expect(page.getByLabel("GitHub personal access token")).toBeVisible();
    await expect(page.getByText(/couldn't check the token/)).toHaveCount(0);
    expect(await saved()).toBeNull();

    // Forget Token removes a token that couldn't be checked.
    await page.evaluate(() => sessionStorage.setItem("beacon-github-token", "github_pat_test"));
    userAnswer = { status: 403, message: "API rate limit exceeded for 203.0.113.5." };
    await page.reload();
    await page.getByRole("button", { name: "Forget Token" }).click();
    await expect(page.getByText(/couldn't check the token/)).toHaveCount(0);
    expect(await saved()).toBeNull();
  });

  test("turns off editing on a fork", async ({ page }) => {
    await mockGitHub(page, { fork: true });
    await page.goto("/dashboard/editor/?page=quickstart.mdx");
    await expect(page.getByTestId("fork-blocked")).toContainText("is a fork");
    await expect(page.getByTestId("doc-tree")).toHaveCount(0);
    await expect(page.getByLabel("Markdown editor")).toHaveCount(0);
  });
});
