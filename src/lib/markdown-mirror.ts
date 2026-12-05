import { getAllDocsMeta, type Doc } from "./content";
import { resolveMediaSrc } from "./media";
import { getApiReferenceDocs } from "./openapi";
import { siteUrl } from "./site";
import { mdxToMarkdown as convertMdx } from "./mdx-to-markdown";

/**
 * Plain Markdown versions of docs pages, served next to each page as
 * /<slug>.md (and /index.md for the introduction) for AI tools and
 * readers that want the source text without the site's HTML.
 */

/** URL of a doc's Markdown mirror, relative to the site root. */
export function markdownMirrorHref(doc: Doc): string {
  return doc.href === "/" ? "/index.md" : `${doc.href}.md`;
}

const siteOrigin = new URL(siteUrl).origin;

function absoluteMediaUrl(src: string): string {
  const resolved = resolveMediaSrc(src);
  return resolved.startsWith("/") ? `${siteOrigin}${resolved}` : resolved;
}

/**
 * Converts a doc's MDX body to plain Markdown with absolute links and media
 * URLs. The conversion itself lives in ./mdx-to-markdown.ts, which lists the
 * components it handles.
 */
export function mdxToMarkdown(mdx: string): string {
  return convertMdx(mdx, {
    mediaUrl: absoluteMediaUrl,
    siteLink: (href) => `${siteUrl}${href}`,
  });
}

/** A doc's full Markdown mirror: frontmatter with its canonical URL, then the converted body. */
export function docToMarkdown(doc: Doc): string {
  const yamlString = (value: string) => JSON.stringify(value);
  return [
    "---",
    `title: ${yamlString(doc.frontmatter.title)}`,
    `description: ${yamlString(doc.frontmatter.description)}`,
    `url: ${siteUrl}${doc.href}`,
    "---",
    "",
    mdxToMarkdown(doc.content),
  ].join("\n");
}

/** Every doc's mirror, keyed by its path relative to the site root, such as "quickstart.md". */
export function buildMarkdownMirrors(): Map<string, string> {
  return new Map(
    [...getAllDocsMeta(), ...getApiReferenceDocs()].map((doc) => [markdownMirrorHref(doc).slice(1), docToMarkdown(doc)])
  );
}
