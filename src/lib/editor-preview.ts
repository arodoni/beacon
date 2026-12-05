import customVariables from "../../content/variables.json";
import { stripFrontmatter } from "./github-editor";
import { mdxToMarkdown } from "./mdx-to-markdown";
import { productName, projectName } from "./site";

/**
 * Turns an opened page's raw MDX into Markdown the Editor's react-markdown
 * preview can render: drops the frontmatter, fills in docs variables, and
 * converts MDX components such as Callout to their Markdown equivalents.
 * It's an approximation of the published page, not the full MDX render.
 */

const VARIABLES: Record<string, string> = {
  productName,
  projectName,
  ...(customVariables as Record<string, string>),
};

const basePath = process.env.BASE_PATH ?? "";

/** Same syntax as content.ts: {{name}}, with \{{name}} for the literal text. Unknown names stay as typed. */
export function applyPreviewVariables(text: string): string {
  return text.replace(/(\\?)\{\{(\w+)\}\}/g, (match, escape: string, name: string) => {
    if (escape) return `{{${name}}}`;
    return Object.hasOwn(VARIABLES, name) ? VARIABLES[name] : match;
  });
}

function previewMediaUrl(src: string): string {
  if (/^(https?:)?\/\//.test(src) || src.startsWith("data:")) return src;
  const relative = src.replace(/^\/?(media\/)?/, "");
  return `${basePath}/media/${relative.split("/").map(encodeURIComponent).join("/")}`;
}

export function mdxToPreview(source: string): string {
  return mdxToMarkdown(applyPreviewVariables(stripFrontmatter(source)), {
    mediaUrl: previewMediaUrl,
    siteLink: (href) => `${basePath}${href}`,
  });
}
