import type { Metadata } from "next";
import Link from "next/link";
import { MarkdownWorkspace } from "../../../../components/MarkdownWorkspace";

export const metadata: Metadata = {
  title: "Editor",
  description: "Open an existing documentation page, edit it with a live preview, and create a pull request with your changes.",
};

export default function EditorPage() {
  return (
    <div>
      <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">
        Editor
      </h1>
      <p className="mt-2 text-slate-600 dark:text-slate-300">
        Choose an existing documentation page, edit it with a live preview,
        and create a GitHub pull request (PR) with your changes. You can&apos;t create new
        pages here. See{" "}
        <Link
          href="/editor"
          className="text-blue-700 underline dark:text-blue-300"
        >
          Update Pages in the Editor
        </Link>
        .
      </p>
      <p className="mt-2 text-slate-600 dark:text-slate-300">
        To create a PR in GitHub, you need a fine-grained GitHub personal
        access token. To get one, see{" "}
        <Link
          href="/editor#before-you-begin"
          className="text-blue-700 underline dark:text-blue-300"
        >
          Before you begin
        </Link>
        .
      </p>
      <div className="mt-6">
        <MarkdownWorkspace />
      </div>
    </div>
  );
}
