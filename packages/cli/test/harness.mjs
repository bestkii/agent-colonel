import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { request } from "node:http";
import { GitHubClient } from "../../../dist/cli/src/github/client.js";
import { init } from "../../../dist/cli/src/commands/init.js";
import { LocalConfigSchema, SyncConfigSchema } from "../../../dist/shared/src/schema/config.js";

export const now = "2099-01-09T00:00:00Z";
export const created = "2099-01-01T00:00:00Z";
export const demo = "example-labs/demo";
export const hubName = "example-labs/hub";
export const digest = "ab".repeat(20);
export const silent = () => {};
const bin = fileURLToPath(new URL("../../../dist/cli/src/main.js", import.meta.url));

export function cli(args) {
  return spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", windowsHide: true });
}
export async function temporary(t) {
  const root = await fs.mkdtemp(join(tmpdir(), "colonel-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}
export async function put(root, name, content) {
  const path = join(root, name);
  await fs.mkdir(dirname(path), { recursive: true });
  await fs.writeFile(path, typeof content === "string" ? content : JSON.stringify(content), "utf8");
  return path;
}
export function sample(overrides = {}) {
  return {
    protocol: "agent-colonel/1", id: "T-20990101-demo-0001", revision: 1, status: "todo",
    assignee: "builder", claimed_by: null, claimed_at: null, return_to: "reviewer", title: "Synthetic task",
    goal: "Verify a synthetic workspace.", acceptance_criteria: [], constraints: [], repo: demo,
    project_slug: "demo", created_at: created, updated_at: created, created_by: "builder",
    handoff_log: [{ ts: created, actor: "builder", action: "create", note: "Synthetic entry." }], ...overrides,
  };
}
export async function hubFixture(root) {
  await init(root, false, silent);
  await put(root, "tasks/example.json", sample());
  return root;
}
export function git(root, ...args) {
  return execFileSync("git", ["--no-optional-locks", "-c", "user.name=Synthetic Fixture",
    "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", "-C", root, ...args],
  { encoding: "utf8", windowsHide: true });
}
export async function commitFixture(root) {
  await fs.mkdir(root, { recursive: true });
  git(root, "init", "-b", "main");
  git(root, "add", ".");
  git(root, "commit", "-m", "Synthetic fixture");
}
export async function legacyFixture(root, task = {}) {
  await put(root, "data/roster.json", { agents: { builder: { display_name: "Demo Builder", role: "Builder",
    author_email: "fixture@example.invalid" } } });
  await put(root, "data/projects/demo.json", { slug: "demo", repo_url: "https://github.com/" + demo + ".git" });
  await put(root, "data/tasks/example.json", sample({ id: "T-20990101-01", repo: null, ...task,
    applied_ops: { "synthetic-op": { request_fingerprint: "fixture-fingerprint" } } }));
  await put(root, ".state/checkpoint", "Synthetic state");
  await commitFixture(root);
}
export function local(root, options = {}) {
  return LocalConfigSchema.parse({ source: { kind: "hub_local", path: root, hub_repo: hubName }, ...options });
}
export function publicConfig(root) {
  return SyncConfigSchema.parse({ hub_path: root, hub_repo: hubName });
}
export function rest({ visibility = {}, route, token, calls = [] } = {}) {
  return new GitHubClient(token, async (url, init) => {
    const segments = url.pathname.split("/");
    const repo = segments.slice(2, 4).join("/");
    const path = "/" + segments.slice(4).join("/");
    calls.push({ repo, path, url, init });
    const override = await route?.(repo, path, url, init);
    if (override instanceof Response) return override;
    if (override !== undefined) return Response.json(override);
    if (path === "/") return Response.json({ visibility: visibility[repo] ?? "public", default_branch: "main" });
    if (path === "/commits") return Response.json([{ sha: digest, html_url: "https://github.com/" + repo + "/commit/" + digest,
      commit: { message: "Synthetic commit", committer: { date: created } } }]);
    if (path === "/pulls") return Response.json([]);
    if (path.endsWith("/check-runs")) return Response.json({ check_runs: [] });
    if (path.endsWith("/status")) return Response.json({ state: "success", total_count: 1 });
    if (path.startsWith("/branches/")) return Response.json({ commit: { sha: digest } });
    return new Response(null, { status: 404 });
  });
}
export const api = (runtime, path, headers = {}) => new Promise((resolve, reject) => {
  const req = request({ host: "127.0.0.1", port: runtime.port, path, headers }, (res) => {
    const chunks = [];
    res.on("data", (chunk) => chunks.push(chunk));
    res.on("error", reject);
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
  });
  req.on("error", reject);
  req.end();
});
export async function session(runtime) {
  const response = await api(runtime, "/?" + new URL(runtime.url).searchParams.toString());
  assert.equal(response.status, 302);
  return response.headers["set-cookie"][0].split(";")[0];
}
export async function getSnapshot(runtime, cookie) {
  const response = await api(runtime, "/api/snapshot", { Cookie: cookie });
  assert.equal(response.status, 200);
  return JSON.parse(response.body);
}
export async function fingerprint(root) {
  const tree = async (dir, prefix = "") => {
    const contents = {};
    for (const item of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = prefix + item.name;
      const target = join(dir, item.name);
      contents[relative] = item.isDirectory() ? "directory" : (await fs.readFile(target)).toString("base64");
      if (item.isDirectory()) Object.assign(contents, await tree(target, relative + "/"));
    }
    return contents;
  };
  return { head: git(root, "rev-parse", "HEAD"), status: git(root, "status", "--porcelain", "--untracked-files=all"),
    mtime: (await fs.stat(join(root, ".git", "index"), { bigint: true })).mtimeNs, files: await tree(root) };
}
