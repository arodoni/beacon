import { test } from "node:test";
import assert from "node:assert/strict";
import type { NavGroup } from "../../content/nav.config.ts";
import { buildDocTree, fileNameToDocPath, hrefToDocPath, OTHER_PAGES_TITLE } from "./editor-doc-tree.ts";

const file = (name: string) => ({ name, path: `content/docs/${name}` });

test("hrefToDocPath maps nav hrefs to top-level files", () => {
  assert.equal(hrefToDocPath("/"), "content/docs/introduction.mdx");
  assert.equal(hrefToDocPath("/quickstart"), "content/docs/quickstart.mdx");
  assert.equal(hrefToDocPath("/dashboard/editor"), null);
  assert.equal(hrefToDocPath("/../package"), null);
});

test("fileNameToDocPath accepts only editable file names", () => {
  assert.equal(fileNameToDocPath("quickstart.mdx"), "content/docs/quickstart.mdx");
  for (const name of ["../nav.config.ts", "sub/page.mdx", "CLAUDE.md", ""]) {
    assert.equal(fileNameToDocPath(name), null, name);
  }
});

test("buildDocTree follows the navigation and lists the rest under Other Pages", () => {
  const nav: NavGroup[] = [
    { title: "Get Started", href: "/", items: [{ title: "Overview", href: "/" }, { title: "Quickstart", href: "/quickstart" }] },
    {
      title: "User Guide",
      href: "/prepare",
      items: [
        { title: "Prepare", href: "/prepare" },
        { title: "Write Content", href: "/create-content", children: [{ title: "Format", href: "/format" }] },
        { title: "Missing", href: "/missing" },
      ],
    },
    { title: "Release Notes", href: "/release-notes", items: [] },
    { title: "Tools", href: "/dashboard/editor", items: [{ title: "Editor", href: "/dashboard/editor" }] },
  ];
  const files = ["introduction.mdx", "quickstart.mdx", "prepare.mdx", "create-content.mdx", "format.mdx", "release-notes.mdx", "orphan.mdx"].map(file);

  assert.deepEqual(buildDocTree(nav, files), [
    {
      title: "Get Started",
      path: undefined,
      children: [
        { title: "Overview", path: "content/docs/introduction.mdx", children: [] },
        { title: "Quickstart", path: "content/docs/quickstart.mdx", children: [] },
      ],
    },
    {
      title: "User Guide",
      path: undefined,
      children: [
        { title: "Prepare", path: "content/docs/prepare.mdx", children: [] },
        {
          title: "Write Content",
          path: "content/docs/create-content.mdx",
          children: [{ title: "Format", path: "content/docs/format.mdx", children: [] }],
        },
      ],
    },
    { title: "Release Notes", path: "content/docs/release-notes.mdx", children: [] },
    { title: OTHER_PAGES_TITLE, children: [{ title: "orphan.mdx", path: "content/docs/orphan.mdx", children: [] }] },
  ]);
});
