import { spawn } from "node:child_process";

export type GitRunner = (path: string, args: readonly string[], timeout: number, input?: Buffer) => Promise<Buffer>;
export class GitError extends Error {
  constructor(readonly kind: "timeout" | "error") {
    super(kind === "timeout" ? "Git command timed out." : "Git command failed.");
  }
}

export const runGit: GitRunner = (path, args, timeout, input) => new Promise((resolve, reject) => {
  // Discard inherited Git overrides that could redirect the selected repository or override its safety settings.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")));
  const child = spawn("git", ["--no-optional-locks", "-c", "core.fsmonitor=false",
    "-c", "core.hooksPath=/dev/null", "-C", path, ...args], {
    env: { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0",
      GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", LC_ALL: "C" },
    windowsHide: true, shell: false, stdio: [input ? "pipe" : "ignore", "pipe", "ignore"],
  });
  const chunks: Buffer[] = [];
  let bytes = 0;
  let failure: GitError | undefined;
  const timer = setTimeout(() => {
    failure = new GitError("timeout");
    child.kill("SIGKILL");
  }, timeout);

  child.stdout?.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes <= 32 * 1024 * 1024) chunks.push(chunk);
    else {
      failure = new GitError("error");
      child.kill("SIGKILL");
    }
  });
  child.stdin?.on("error", () => { /* Child exit reports failure. */ });
  if (input) child.stdin?.end(input);
  child.on("error", () => {
    clearTimeout(timer);
    reject(new GitError("error"));
  });
  child.on("close", (code) => {
    clearTimeout(timer);
    if (failure || code !== 0) reject(failure ?? new GitError("error"));
    else resolve(Buffer.concat(chunks));
  });
});
