/**
 * The MDX-to-Markdown converter, kept free of Node APIs so the Editor can run
 * it in the browser for its preview. src/lib/markdown-mirror.ts wraps it with
 * absolute URLs for the .md mirrors, /llms-full.txt, and the REST API.
 */

export interface MdxToMarkdownOptions {
  /** Maps a media reference (an Image or Video src, or a Markdown image path) to a URL. */
  mediaUrl?: (src: string) => string;
  /** Maps a site-relative link such as "/quickstart" to a URL. */
  siteLink?: (href: string) => string;
}

function attr(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)')`));
  return match ? (match[1] ?? match[2]) : undefined;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Rewrites site links and content/media/ images with the given options.
 * Inline code is left as is.
 */
function rewriteLinks(line: string, options: Required<MdxToMarkdownOptions>): string {
  return line
    .split(/(`+[^`]*`+)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/!\[([^\]]*)\]\((?!https?:|\/\/|data:)([^)\s]+)\)/g, (_m, alt: string, src: string) => `![${alt}](${options.mediaUrl(src)})`)
            .replace(/\]\((\/[^)\s]*)\)/g, (_m, href: string) => `](${options.siteLink(href)})`)
    )
    .join("");
}

type Frame = {
  kind: "steps" | "step" | "callout";
  /** Source indentation stripped from lines inside this frame. */
  from: number;
  /** Text that replaces it in the output. */
  prefix: string;
  /** Next step number, for a "steps" frame. */
  count: number;
};

/**
 * Converts a doc's MDX body to plain Markdown. Rewrites the components
 * registered in src/components/docs/Mdx.tsx (Callout, Steps, Step, Image,
 * Video) as their Markdown equivalents, and rewrites site links and media
 * URLs through `options` (left unchanged by default).
 * Components only convert when their tag is on a line of its own, which is
 * how the docs write them, and code blocks pass through untouched.
 */
export function mdxToMarkdown(mdx: string, options: MdxToMarkdownOptions = {}): string {
  const opts: Required<MdxToMarkdownOptions> = {
    mediaUrl: options.mediaUrl ?? ((src) => src),
    siteLink: options.siteLink ?? ((href) => href),
  };
  const root: Frame = { kind: "steps", from: 0, prefix: "", count: 1 };
  const stack: Frame[] = [root];
  const out: string[] = [];
  let fence: string | null = null;

  const top = () => stack[stack.length - 1];

  /** Re-indents a source line for the current frame. */
  const place = (line: string, frame = top()) => {
    if (line.trim() === "") return frame.prefix.trimEnd();
    const indent = line.length - line.trimStart().length;
    return frame.prefix + line.slice(Math.min(indent, frame.from));
  };

  /** Opens a frame whose tag sits at `indent` in the source. */
  const open = (kind: Frame["kind"], indent: number, marker: string, extra = "") => {
    const tagPrefix = place(" ".repeat(indent) + "x").slice(0, -1);
    out.push(tagPrefix + marker);
    stack.push({ kind, from: indent + 2, prefix: tagPrefix + extra, count: 1 });
  };

  const close = (kind: Frame["kind"]) => {
    if (top().kind === kind && stack.length > 1) stack.pop();
  };

  for (const line of mdx.split("\n")) {
    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fence) {
      out.push(place(line));
      if (fenceMatch && trimmed.startsWith(fence)) fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      out.push(place(line));
      continue;
    }

    if (/^<Steps>$/.test(trimmed)) {
      // Steps adds no output of its own; its Step children align with it.
      stack.push({ kind: "steps", from: indent + 2, prefix: place(" ".repeat(indent) + "x").slice(0, -1), count: 1 });
      continue;
    }
    if (trimmed === "</Steps>") {
      close("steps");
      continue;
    }
    if (/^<Step\b[^>]*>$/.test(trimmed)) {
      const parent = top();
      const marker = `${parent.kind === "steps" ? parent.count++ : 1}. `;
      const title = attr(trimmed, "title");
      open("step", indent, `${marker}${title ? `**${title}**` : ""}`, " ".repeat(marker.length));
      out.push(top().prefix.trimEnd());
      continue;
    }
    if (trimmed === "</Step>") {
      close("step");
      out.push("");
      continue;
    }

    const oneLineCallout = trimmed.match(/^<Callout\b([^>]*)>(.*)<\/Callout>$/);
    if (oneLineCallout) {
      const label = capitalize(attr(oneLineCallout[1], "type") ?? "note");
      out.push(place(`${" ".repeat(indent)}> **${label}:** ${oneLineCallout[2].trim()}`));
      continue;
    }
    if (/^<Callout\b[^>]*>$/.test(trimmed)) {
      const label = capitalize(attr(trimmed, "type") ?? "note");
      open("callout", indent, `> **${label}**`, "> ");
      out.push(top().prefix.trimEnd());
      continue;
    }
    if (trimmed === "</Callout>") {
      close("callout");
      continue;
    }

    if (/^<(Image|Video)\b[^>]*\/>$/.test(trimmed)) {
      const src = attr(trimmed, "src");
      if (src) {
        const url = opts.mediaUrl(src);
        const text = trimmed.startsWith("<Image")
          ? `![${attr(trimmed, "alt") ?? ""}](${url})`
          : `[Video: ${attr(trimmed, "title") ?? src}](${url})`;
        const caption = attr(trimmed, "caption");
        out.push(place(" ".repeat(indent) + text));
        if (caption) out.push(place(" ".repeat(indent) + `*${caption}*`));
      }
      continue;
    }

    out.push(rewriteLinks(place(line), opts));
  }

  // Drop the blank lines the removed tags leave behind.
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}
