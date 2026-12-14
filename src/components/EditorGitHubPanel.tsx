"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { nav } from "../../content/nav.config";
import { buildDocTree, fileNameToDocPath } from "../lib/editor-doc-tree";
import {
  forkMessage,
  GitHubClient,
  GitHubError,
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
  "rounded-xl border border-slate-900/10 bg-white px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-blue-800/70 focus:ring-2 focus:ring-blue-800/20 dark:border-white/10 dark:bg-slate-900/90 dark:text-slate-100 dark:focus:border-blue-300/90 dark:focus:ring-blue-300/20";
const primaryButton =
  "rounded-xl bg-blue-300 h-8 px-4 text-sm font-semibold text-slate-950 transition hover:bg-blue-400 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-blue-200";
const secondaryButton =
  "rounded-xl border border-slate-900/15 h-8 px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-900/5 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/5";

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
  // Why a token saved in this tab couldn't be checked, such as a rate limit.
  // Kept apart from `error`, which the page list clears when it loads.
  const [sessionError, setSessionError] = useState<string | null>(null);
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
      let name: string | null = null;
      let rejected = false;
      if (saved) {
        try {
          name = await new GitHubClient(repo, saved).viewer();
        } catch (err) {
          // Only a 401 means the token is bad. Keep it through a rate limit or
          // a network error, so a later reload can sign in again.
          rejected = err instanceof GitHubError && err.status === 401;
          if (!rejected) {
            setSessionError(
              `The Editor couldn't check the token saved in this tab, so you're signed out for now. ${errorMessage(err)} Reload the page to try again, sign in, or click Forget Token to remove it from this tab.`,
            );
          }
        }
      }
      if (saved && name) {
        setToken(saved);
        setLogin(name);
      } else if (saved && rejected) {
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
    // Wait for both calls, and prefer the repository's own error: a private
    // repository fails both, and its message says to sign in.
    Promise.allSettled([client.repoInfo(), client.listDocs()])
      .then(([infoResult, listResult]) => {
        if (infoResult.status === "rejected") throw infoResult.reason;
        if (listResult.status === "rejected") throw listResult.reason;
        return [infoResult.value, listResult.value] as const;
      })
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
    // A new action replaces the saved-token message with its own result.
    setSessionError(null);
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
    setSessionError(null);
    setToken(candidate);
    setLogin(name);
    setTokenInput("");
  }

  /** Removes a saved token that couldn't be checked, without signing in. */
  function forgetToken() {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    setSessionError(null);
  }

  function signOut() {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    setSessionError(null);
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

  // With a page open, the token field sits above the PR fields. Without one, it
  // stays in the Repository row, because a private repository's page list only
  // loads after sign-in.
  const showPrForm = openedDoc !== null && !isFork;

  // The token field moves when a page opens, so React replaces the input. If
  // the old one had focus, give it to the new one so typing isn't lost.
  const refocusToken = useRef(false);
  const tokenInputRef = useCallback((node: HTMLInputElement | null) => {
    if (!node) return;
    if (refocusToken.current) {
      refocusToken.current = false;
      node.focus();
    }
    return () => {
      if (document.activeElement === node) refocusToken.current = true;
    };
  }, []);
  // Signing in with Enter unmounts the focused field too. That isn't a move,
  // so a later Sign Out shouldn't pull focus into the new field.
  useEffect(() => {
    if (login) refocusToken.current = false;
  }, [login]);

  const signInForm = (
    <form onSubmit={signIn} className="flex flex-wrap items-center gap-2">
      <input
        ref={tokenInputRef}
        type="password"
        value={tokenInput}
        onChange={(event) => setTokenInput(event.target.value)}
        placeholder="Fine-grained personal access token"
        aria-label="GitHub personal access token"
        autoComplete="off"
        className={`${inputClass} h-8 w-72`}
      />
      <button
        type="submit"
        className={primaryButton}
        disabled={busy !== null || !tokenInput.trim()}
      >
        {busy === "signin" ? "Signing In…" : "Sign In"}
      </button>
    </form>
  );

  return (
    <div
      data-testid="github-panel"
      className="mb-6 space-y-5 rounded-[2rem] border border-slate-900/10 bg-slate-50 p-6 shadow-xl dark:border-white/10 dark:bg-slate-950/80 dark:shadow-slate-950/40"
    >
      {/* Tighter gap above the Page row than the panel's usual space-y-5. */}
      <div
        className={`flex flex-wrap items-center justify-between gap-4 ${showPrForm ? "mb-2" : ""}`}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          <span className="font-semibold text-slate-900 dark:text-white">Repository:</span>{" "}
          <code>{fullRepo}</code>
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
          !showPrForm && signInForm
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
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p
                data-testid="opened-doc"
                className="text-sm text-slate-600 dark:text-slate-300"
              >
                <span className="font-semibold text-slate-900 dark:text-white">Page:</span>{" "}
                <code>{openedDoc.path}</code>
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
              </p>
              <button
                type="button"
                onClick={() => setTreeOpen((open) => !open)}
                className={primaryButton}
                aria-expanded={treeOpen}
                disabled={busy !== null}
              >
                {treeOpen ? "Close Page List" : "Open Page List"}
              </button>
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
            <div className="grid gap-3 border-t border-slate-900/10 pt-5 dark:border-white/10">
              {!login && (
                <div className="grid gap-1.5">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Sign In to Create a PR
                  </p>
                  {signInForm}
                </div>
              )}
              <form onSubmit={createPr} className="grid gap-3">
                <label className="grid gap-1.5">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    PR Title
                  </span>
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="PR title"
                    className={`${inputClass} h-8`}
                  />
                </label>
                <label className="grid gap-1.5">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    PR Description
                  </span>
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="Description (optional)"
                    rows={2}
                    className={inputClass}
                  />
                </label>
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
                  {login && !dirty && !createdPr && (
                    <span className="text-sm text-slate-600 dark:text-slate-300">
                      Edit the page to create a PR.
                    </span>
                  )}
                  {createdPr && (
                    <a
                      href={createdPr.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-semibold text-blue-700 underline dark:text-blue-300"
                    >
                      Opened PR #{createdPr.number}
                    </a>
                  )}
                </div>
              </form>
            </div>
          )}
        </>
      )}

      {sessionError && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {sessionError}
          </p>
          <button type="button" onClick={forgetToken} className={secondaryButton}>
            Forget Token
          </button>
        </div>
      )}
      {/* While the saved-token message shows, the page list's error is the
          same failure seen without a token, so it isn't shown twice. */}
      {error && !sessionError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
