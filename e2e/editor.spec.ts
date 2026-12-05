import { test, expect, type Page, type Route } from "@playwright/test";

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

    await expect(page.getByRole("link", { name: "Opened pull request #7" })).toBeVisible();
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.body).toMatchObject({ sha: "blob-sha", message: "Update quickstart.mdx" });
    expect((put?.body as { branch: string }).branch).toMatch(/^editor\/quickstart-\d{8}-\d{6}$/);
    const pr = calls.find((c) => c.url === `${repo}/pulls`);
    expect(pr?.body).toMatchObject({ base: "main", draft: false, title: "Update quickstart.mdx" });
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

  test("turns off editing on a fork", async ({ page }) => {
    await mockGitHub(page, { fork: true });
    await page.goto("/dashboard/editor/?page=quickstart.mdx");
    await expect(page.getByTestId("fork-blocked")).toContainText("is a fork");
    await expect(page.getByTestId("doc-tree")).toHaveCount(0);
    await expect(page.getByLabel("Markdown editor")).toHaveCount(0);
  });
});
