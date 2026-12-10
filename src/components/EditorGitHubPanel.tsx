"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { nav } from "../../content/nav.config";
import { buildDocTree, fileNameToDocPath } from "../lib/editor-doc-tree";
import {
  forkMessage,
  GitHubClient,
  TOKEN_STORAGE_KEY,
  type DocFile,
  type OpenedDoc,
  type RepoRef,
} from "../lib/github-editor";
import { EditorDocTree } from "./EditorDocTree";

type Props = {
  repo: RepoRef;
  /** The page open in the Editor, or null before one is chosen. */
  openedDoc: OpenedDoc | null;
  content: string;
  onOpen: (doc: OpenedDoc) => void;
};

/** Query parameter that the Edit This Page button on each page sets, such as ?page=quickstart.mdx. */
export const PAGE_PARAM = "page";

const inputClass =
  "rounded-xl border border-slate-900/10 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-800/70 focus:ring-2 focus:ring-blue-800/20 dark:border-white/10 dark:bg-slate-900/90 dark:text-slate-100 dark:focus:border-blue-300/90 dark:focus:ring-blue-300/20";
const primaryButton =
  "rounded-xl bg-blue-800 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-300 dark:text-slate-950 dark:hover:bg-blue-200";
const secondaryButton =
  "rounded-xl border border-slate-900/15 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-900/5 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/5";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The Editor's GitHub controls: sign in with a fine-grained personal access
 * token, pick an existing page from content/docs/ in a tree laid out like the
 * site navigation, and create a pull request with the edits. There's no way
 * to create a new file. All calls go from the browser to GitHub (see
 * src/lib/github-editor.ts).
 */
export function EditorGitHubPanel({ repo, openedDoc, content, onOpen }: Props) {
  const [token, setToken] = useState<string | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [docs, setDocs] = useState<DocFile[] | null>(null);
  const [treeOpen, setTreeOpen] = useState(false);
  // True once a token saved in this tab has been checked (or there wasn't one),
  // so the first GitHub calls go out with the right credentials.
  const [sessionReady, setSessionReady] = useState(false);
  const openedFromUrl = useRef(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState<null | "signin" | "open" | "pr">(null);
  const [error, setError] = useState<string | null>(null);
  const [createdPr, setCreatedPr] = useState<{
    url: string;
    number: number;
  } | null>(null);
  const [isFork, setIsFork] = useState(false);
  // The editor text that the last Create PR sent, so edits already in a pull
  // request don't count as unsaved.
  const [sentContent, setSentContent] = useState<string | null>(null);

  const client = useMemo(() => new GitHubClient(repo, token), [repo, token]);
  const fullRepo = `${repo.owner}/${repo.repo}`;
  const dirty = openedDoc !== null && content !== openedDoc.content;
  const unsaved = dirty && content !== sentContent;
  const tree = useMemo(() => (docs ? buildDocTree(nav, docs) : null), [docs]);
  const showTree = !openedDoc || treeOpen;

  // Ask before leaving throws away unsaved edits, the same way switching
  // pages asks first (see confirmDiscard). A reload or tab close gets the
  // browser's own prompt. A click on an in-app link, such as the header or
  // sidebar, navigates client-side without beforeunload, so a capture-phase
  // click listener asks first and stops Next.js from navigating if the user
  // cancels.
  useEffect(() => {
    if (!unsaved) return;
    // Set for a moment after the user confirms leaving through a link, so a
    // link that does a full page load doesn't ask again through
    // beforeunload. It clears itself, so if the navigation stalls and the
    // user stays, a later reload or tab close still asks.
    let leaveConfirmed = false;
    let confirmTimer: number | undefined;
    function warn(event: BeforeUnloadEvent) {
      if (leaveConfirmed) return;
      event.preventDefault();
      // Older browsers only show the prompt when returnValue is set.
      event.returnValue = "";
    }
    function guardLink(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement)) return;
      if (link.target && link.target !== "_self") return;
      if (link.hasAttribute("download") || link.origin !== window.location.origin) return;
      // A link to the Editor itself (trailing slashes ignored) would only
      // change the URL, such as dropping ?page= or naming another page, while
      // the same page stays open. Keep the Editor and its URL as they are.
      // An #anchor on the current URL still scrolls.
      const trim = (path: string) => path.replace(/\/+$/, "");
      if (trim(link.pathname) === trim(window.location.pathname)) {
        if (link.search === window.location.search && link.hash) return;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (window.confirm("Discard your unsaved edits to this page?")) {
        leaveConfirmed = true;
        window.clearTimeout(confirmTimer);
        confirmTimer = window.setTimeout(() => {
          leaveConfirmed = false;
        }, 1000);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLink, true);
    return () => {
      window.clearTimeout(confirmTimer);
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLink, true);
    };
  }, [unsaved]);

  // Restore a token from this tab's session.
  useEffect(() => {
    async function restore() {
      const saved = sessionStorage.getItem(TOKEN_STORAGE_KEY);
      const name = saved
        ? await new GitHubClient(repo, saved).viewer().catch(() => null)
        : null;
      if (saved && name) {
        setToken(saved);
        setLogin(name);
      } else if (saved) {
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      }
      setSessionReady(true);
    }
    void restore();
  }, [repo]);

  // Check for a fork and load the page list. A private repository only
  // answers after sign-in, so this runs again when the token changes. The
  // Editor doesn't work on forks, and Create PR checks again before it writes.
  useEffect(() => {
    if (!sessionReady) return;
    let cancelled = false;
    Promise.all([client.repoInfo(), client.listDocs()])
      .then(([info, list]) => {
        if (cancelled) return;
        setIsFork(info.fork);
        setDocs(list);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [client, sessionReady]);

  // Open the page named in ?page=, from a page's Edit This Page button.
  useEffect(() => {
    // Wait for the page list, which also means the fork check has answered.
    if (docs === null || isFork || openedFromUrl.current) return;
    openedFromUrl.current = true;
    const name = new URLSearchParams(window.location.search).get(PAGE_PARAM);
    if (name) void openByName(name);
    // openPath only uses the current client, which is ready here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, isFork]);

  async function run<T>(
    kind: NonNullable<typeof busy>,
    task: () => Promise<T>,
  ): Promise<T | undefined> {
    setBusy(kind);
    setError(null);
    try {
      return await task();
    } catch (err) {
      setError(errorMessage(err));
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    const candidate = tokenInput.trim();
    if (!candidate) return;
    const name = await run("signin", () =>
      new GitHubClient(repo, candidate).viewer(),
    );
    if (!name) return;
    sessionStorage.setItem(TOKEN_STORAGE_KEY, candidate);
    setToken(candidate);
    setLogin(name);
    setTokenInput("");
  }

  function signOut() {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setLogin(null);
    setCreatedPr(null);
    // Without the PR link, edits shouldn't look sent: show them as unsaved.
    setSentContent(null);
  }

  function confirmDiscard(): boolean {
    return !unsaved || window.confirm("Discard your unsaved edits to this page?");
  }

  async function openByName(name: string) {
    const path = fileNameToDocPath(name);
    if (path) return openPath(path);
    setError(`The Editor can't open "${name}". Choose a page below.`);
  }

  async function openPath(path: string) {
    if (!confirmDiscard()) return;
    const doc = await run("open", () => client.openDoc(path));
    if (!doc) return;
    onOpen(doc);
    const name = doc.path.replace(/^.*\//, "");
    setTitle(`Update ${name}`);
    setDescription("");
    setCreatedPr(null);
    setSentContent(null);
    setTreeOpen(false);
    // Keep the page in the URL, so a reload or a shared link reopens it.
    const url = new URL(window.location.href);
    url.searchParams.set(PAGE_PARAM, name);
    window.history.replaceState(null, "", url);
  }

  async function createPr(event: React.FormEvent) {
    event.preventDefault();
    if (!openedDoc) return;
    const sent = content;
    const pr = await run("pr", () =>
      client.createPullRequest({ doc: openedDoc, content: sent, title, description }),
    );
    if (pr) {
      setCreatedPr(pr);
      setSentContent(sent);
    }
  }

  return (
    <div
      data-testid="github-panel"
      className="mb-6 space-y-5 rounded-[2rem] border border-slate-900/10 bg-slate-50 p-6 shadow-xl dark:border-white/10 dark:bg-slate-950/80 dark:shadow-slate-950/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Repository: <code className="font-semibold">{fullRepo}</code>
          {login && (
            <>
              {" "}
              · Signed in as <span className="font-semibold">@{login}</span>
            </>
          )}
        </p>
        {login ? (
          <button type="button" onClick={signOut} className={secondaryButton}>
            Sign Out
          </button>
        ) : (
          <form onSubmit={signIn} className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              value={tokenInput}
              onChange={(event) => setTokenInput(event.target.value)}
              placeholder="Fine-grained personal access token"
              aria-label="GitHub personal access token"
              autoComplete="off"
              className={`${inputClass} w-72`}
            />
            <button
              type="submit"
              className={primaryButton}
              disabled={busy !== null || !tokenInput.trim()}
            >
              {busy === "signin" ? "Signing In…" : "Sign In"}
            </button>
          </form>
        )}
      </div>

      {isFork ? (
        <p
          data-testid="fork-blocked"
          className="text-sm font-semibold text-amber-700 dark:text-amber-300"
        >
          {forkMessage(repo)}
        </p>
      ) : (
        <>
          {openedDoc && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setTreeOpen((open) => !open)}
                className={secondaryButton}
                aria-expanded={treeOpen}
                disabled={busy !== null}
              >
                {treeOpen ? "Close Page List" : "Open Doc"}
              </button>
              <span
                data-testid="opened-doc"
                className="text-sm text-slate-600 dark:text-slate-300"
              >
                Editing <code>{openedDoc.path}</code>
                {unsaved && (
                  <span className="ml-2 font-semibold text-amber-700 dark:text-amber-300">
                    Unsaved changes
                  </span>
                )}
                {dirty && !unsaved && createdPr && (
                  <span className="ml-2 font-semibold text-emerald-700 dark:text-emerald-300">
                    Sent in PR #{createdPr.number}
                  </span>
                )}
              </span>
            </div>
          )}

          {showTree && (
            <div className="rounded-2xl border border-slate-900/10 bg-white p-4 dark:border-white/10 dark:bg-slate-900/90">
              <p className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
                {openedDoc ? "Open another page" : "Choose a page to edit"}
              </p>
              {tree ? (
                <EditorDocTree
                  tree={tree}
                  currentPath={openedDoc?.path ?? null}
                  disabled={busy !== null}
                  onPick={(path) => void openPath(path)}
                />
              ) : (
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {error ? "The page list couldn't load." : "Loading pages…"}
                </p>
              )}
            </div>
          )}

          {openedDoc && (
            <form
              onSubmit={createPr}
              className="grid gap-3 border-t border-slate-900/10 pt-5 dark:border-white/10"
            >
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                aria-label="Pull request title"
                placeholder="Pull request title"
                className={inputClass}
              />
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                aria-label="Pull request description"
                placeholder="Description (optional)"
                rows={2}
                className={inputClass}
              />
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  className={primaryButton}
                  disabled={
                    busy !== null ||
                    !login ||
                    !dirty ||
                    !title.trim() ||
                    createdPr !== null
                  }
                >
                  {busy === "pr" ? "Creating PR…" : "Create PR"}
                </button>
                {!login && (
                  <span className="text-sm text-slate-600 dark:text-slate-300">
                    Sign in to create a pull request.
                  </span>
                )}
                {login && !dirty && !createdPr && (
                  <span className="text-sm text-slate-600 dark:text-slate-300">
                    Edit the page to create a pull request.
                  </span>
                )}
                {createdPr && (
                  <a
                    href={createdPr.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold text-blue-700 underline dark:text-blue-300"
                  >
                    Opened pull request #{createdPr.number}
                  </a>
                )}
              </div>
            </form>
          )}
        </>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
