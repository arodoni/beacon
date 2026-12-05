import type { NavGroup, NavItem } from "../../content/nav.config";
import { isEditableDocPath, type DocFile } from "./github-editor";

/**
 * Builds the Editor's page tree from the site navigation, so pages appear
 * with the same groups, nesting, and titles as the sidebar. Only files that
 * exist in the repository's content/docs/ become pickable. Files that the
 * navigation doesn't list go in a final "Other Pages" group, and nav entries
 * with no file (such as /dashboard/editor) are left out.
 */

export interface DocTreeNode {
  title: string;
  /** The file to open, or undefined for a group heading that isn't a page itself. */
  path?: string;
  children: DocTreeNode[];
}

export const OTHER_PAGES_TITLE = "Other Pages";

/** The page whose URL is "/" is content/docs/introduction.mdx, as in src/lib/content.ts. */
const INTRODUCTION_FILE = "introduction.mdx";

/** content/docs/ path for a nav href, or null when the href isn't a top-level page. */
export function hrefToDocPath(href: string): string | null {
  if (href === "/") return `content/docs/${INTRODUCTION_FILE}`;
  const path = `content/docs/${href.replace(/^\//, "")}.mdx`;
  return isEditableDocPath(path) ? path : null;
}

/** content/docs/ path for a file name such as "quickstart.mdx", or null if it isn't editable. */
export function fileNameToDocPath(name: string): string | null {
  const path = `content/docs/${name}`;
  return isEditableDocPath(path) ? path : null;
}

export function buildDocTree(nav: NavGroup[], files: DocFile[]): DocTreeNode[] {
  const existing = new Set(files.map((file) => file.path));
  const used = new Set<string>();

  const pathFor = (href: string): string | undefined => {
    const path = hrefToDocPath(href);
    if (!path || !existing.has(path) || used.has(path)) return undefined;
    used.add(path);
    return path;
  };

  const itemNode = (item: NavItem): DocTreeNode | null => {
    const path = pathFor(item.href);
    const children = (item.children ?? []).map(itemNode).filter((n): n is DocTreeNode => n !== null);
    return path || children.length ? { title: item.title, path, children } : null;
  };

  const tree: DocTreeNode[] = [];
  for (const group of nav) {
    // Items first, so a group whose href repeats its first item (Get Started
    // and Overview both point to "/") lists the page once, under the item.
    const children = group.items.map(itemNode).filter((n): n is DocTreeNode => n !== null);
    const path = pathFor(group.href);
    if (path || children.length) tree.push({ title: group.title, path, children });
  }

  const others = files
    .filter((file) => !used.has(file.path))
    .map((file) => ({ title: file.name, path: file.path, children: [] }));
  if (others.length) tree.push({ title: OTHER_PAGES_TITLE, children: others });

  return tree;
}
