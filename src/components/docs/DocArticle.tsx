import Link from "next/link";
import { Mdx } from "./Mdx";
import { TableOfContents } from "./TableOfContents";
import { getHeadings } from "../../lib/toc";
import { fileNameToDocPath } from "../../lib/editor-doc-tree";

export const articleClassName =
  "prose prose-slate max-w-3xl flex-1 dark:prose-invert prose-a:font-normal prose-a:no-underline prose-a:text-blue-600 dark:prose-a:text-blue-400 prose-p:my-3 prose-p:leading-7 prose-h1:mb-4 prose-h2:mt-8 prose-h2:mb-3 prose-h3:mt-6 prose-h3:mb-2 prose-ul:my-3 prose-ol:my-3 prose-li:my-1 prose-pre:my-4";

/**
 * Renders a documentation page. `editFile` is the page's file in
 * content/docs/, such as "quickstart.mdx". When it's set and the build found a
 * GitHub repository, the page shows an Edit This Page button that opens it in
 * the Editor.
 */
export async function DocArticle({ content, editFile }: { content: string; editFile?: string }) {
  const headings = getHeadings(content);
  const canEdit = Boolean(process.env.DOCS_REPO && editFile && fileNameToDocPath(editFile));

  return (
    <div className="flex flex-1 gap-8">
      <div className="max-w-3xl flex-1">
        {canEdit && (
          <div className="mb-2 flex justify-end">
            <Link
              href={`/dashboard/editor/?page=${encodeURIComponent(editFile!)}`}
              className="rounded-lg border border-slate-900/15 px-3 py-1 text-sm font-semibold text-slate-700 transition hover:bg-slate-900/5 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/5"
            >
              Edit This Page
            </Link>
          </div>
        )}
        <article className={articleClassName}>
          <Mdx source={content} />
        </article>
      </div>
      <TableOfContents items={headings} />
    </div>
  );
}
