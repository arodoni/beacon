"use client";

import type { DocTreeNode } from "../lib/editor-doc-tree";

type Props = {
  tree: DocTreeNode[];
  /** The file open in the Editor, highlighted in the tree. */
  currentPath: string | null;
  disabled: boolean;
  onPick: (path: string) => void;
};

function fileName(path: string): string {
  return path.replace(/^.*\//, "");
}

function Node({
  node,
  currentPath,
  disabled,
  onPick,
}: Omit<Props, "tree"> & { node: DocTreeNode }) {
  const current = node.path !== undefined && node.path === currentPath;
  const label = node.path ? (
    <button
      type="button"
      onClick={() => onPick(node.path!)}
      disabled={disabled}
      aria-current={current ? "page" : undefined}
      className={`flex w-full items-baseline justify-between gap-4 rounded-lg px-2 py-1 text-left text-sm transition hover:bg-blue-900/5 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-blue-300/10 ${
        current
          ? "bg-blue-900/10 font-semibold text-blue-900 dark:bg-blue-300/15 dark:text-blue-200"
          : "text-slate-800 dark:text-slate-100"
      }`}
    >
      <span>{node.title}</span>
      {node.title !== fileName(node.path) && (
        <code className="text-xs text-slate-500 dark:text-slate-400">
          {fileName(node.path)}
        </code>
      )}
    </button>
  ) : (
    <span className="block px-2 py-1 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
      {node.title}
    </span>
  );

  return (
    <li>
      {label}
      {node.children.length > 0 && (
        <ul className="ml-3 border-l border-slate-900/10 pl-2 dark:border-white/10">
          {node.children.map((child) => (
            <Node
              key={`${child.title}-${child.path}`}
              node={child}
              currentPath={currentPath}
              disabled={disabled}
              onPick={onPick}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** The Editor's page picker, laid out like the site navigation. */
export function EditorDocTree({ tree, currentPath, disabled, onPick }: Props) {
  return (
    <nav
      aria-label="Pages to open"
      data-testid="doc-tree"
      className="max-h-[36rem] overflow-y-auto"
    >
      <ul className="space-y-1">
        {tree.map((node) => (
          <Node
            key={`${node.title}-${node.path}`}
            node={node}
            currentPath={currentPath}
            disabled={disabled}
            onPick={onPick}
          />
        ))}
      </ul>
    </nav>
  );
}
