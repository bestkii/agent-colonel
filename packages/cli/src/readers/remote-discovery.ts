import { promises as fs } from "node:fs";
import { posix, win32 } from "node:path";
import { githubRepo } from "../../../shared/src/model.js";
import { GitError, runGit, type GitRunner } from "./git.js";

type Reason = "path_not_allowlisted" | "git_remote_missing" | "non_github_remote";
type Discovery =
  | { path: string; repo: string; upstream: string | null; reason: null }
  | { path: string | null; repo: null; upstream: null; reason: Reason; gitError?: GitError["kind"] };

export function systemPath(input: string, platform = process.platform) {
  const value = input.normalize("NFC");
  if (platform !== "win32") return posix.normalize(value);
  const windows = value.replace(/^\/mnt\/([a-z])(?=\/|$)/i, "$1:/");
  return win32.normalize(windows);
}

export function pathKey(input: string, platform = process.platform) {
  const value = systemPath(input, platform);
  return (platform === "win32" ? value.replaceAll("\\", "/").toLowerCase() : value).replace(/\/+$/, "") || "/";
}

export function matchingRoot(path: string, roots: readonly string[], platform = process.platform) {
  const key = pathKey(path, platform);
  return roots.filter((root) => {
    const prefix = pathKey(root, platform);
    return key === prefix || key.startsWith(prefix.endsWith("/") ? prefix : prefix + "/");
  }).sort((a, b) => pathKey(b, platform).length - pathKey(a, platform).length)[0];
}

export async function allowWorkspace(input: string, roots: readonly string[]): Promise<string | null> {
  const path = systemPath(input);
  const pathApi = process.platform === "win32" ? win32 : posix;
  if (!pathApi.isAbsolute(path) || !matchingRoot(path, roots)) return null;
  try {
    const actual = await fs.realpath(path);
    const actualRoots = await Promise.all(roots.filter((root) => pathApi.isAbsolute(root)).map((root) =>
      fs.realpath(systemPath(root)).catch(() => null)));
    if (!matchingRoot(actual, actualRoots.filter((root) => root !== null))) return null;
    return actual;
  } catch {
    return null;
  }
}

export async function discoverRemote(input: string, roots: readonly string[], git: GitRunner = runGit): Promise<Discovery> {
  const path = await allowWorkspace(input, roots);
  if (!path) return { path: null, repo: null, upstream: null, reason: "path_not_allowlisted" };
  let origin: Buffer;
  try {
    origin = await git(path, ["remote", "get-url", "origin"], 3000);
  } catch (error) {
    return { path, repo: null, upstream: null, reason: "git_remote_missing", gitError: error instanceof GitError ? error.kind : "error" };
  }
  const repo = githubRepo(origin.toString("utf8"));
  if (!repo) return { path, repo: null, upstream: null, reason: "non_github_remote" };
  const remote = await git(path, ["remote", "get-url", "upstream"], 3000).catch(() => null);
  const upstream = remote && githubRepo(remote.toString("utf8"));
  return { path, repo, upstream: upstream === repo ? null : upstream, reason: null };
}
