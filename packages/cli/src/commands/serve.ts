import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { isAbsolute, resolve } from "node:path";
import type { SnapshotError, Store } from "../../../shared/src/model.js";
import { LocalConfigSchema, type LocalConfig } from "../../../shared/src/schema/config.js";
import { DashboardSnapshotSchema, type DashboardSnapshot } from "../../../shared/src/schema/snapshot.js";
import { assembleSnapshot, emptySnapshot, explicitBinding, type Binding } from "../../../shared/src/engine/snapshot.js";
import type { RepoEvidence } from "../../../shared/src/engine/linker.js";
import { GitHubClient } from "../github/client.js";
import { emptyRepository, fetchRepository, githubAhead, recordError } from "../github/repository.js";
import { readHub } from "../readers/hub-reader.js";
import { LegacyGitReader } from "../readers/legacy-git-reader.js";
import { GitError, type GitRunner } from "../readers/git.js";
import { LocalGitProbe, emptyProbe } from "../readers/local-git-probe.js";
import { allowWorkspace, discoverRemote, pathKey, systemPath } from "../readers/remote-discovery.js";
import { dateNow, diagnostic, errorCode, limitConcurrency, readJson, relativeToConfig } from "../runtime.js";
import { localWebIndex, readWebAssets, type WebAsset } from "../web-assets.js";

const host = "127.0.0.1";
const refreshSeconds = 30;
const csp = "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; form-action 'none'; frame-ancestors 'none'";

type Options = { client?: GitHubClient; git?: GitRunner; print?: (line: string) => void; now?: () => string };
type CachedRepo = {
  remote?: RepoEvidence;
  workspace?: string;
  local?: RepoEvidence["snapshot"]["local_git"];
};

export async function loadLocalConfig(path: string): Promise<LocalConfig> {
  const config = LocalConfigSchema.parse(await readJson(path));
  const localPath = (input: string) => {
    const normalized = systemPath(input);
    return isAbsolute(normalized) ? normalized : relativeToConfig(path, normalized);
  };
  return { ...config,
    source: { ...config.source, path: localPath(config.source.path) },
    allowed_roots: config.allowed_roots.map(localPath),
    workspace_map: Object.fromEntries(Object.entries(config.workspace_map).map(([key, repo]) => [pathKey(localPath(key)), repo])),
    repos: Object.fromEntries(Object.entries(config.repos).map(([key, opts]) => [key.toLowerCase(), opts])),
  };
}

export async function serve(config: LocalConfig, options: Options = {}) {
  const { index, assets } = await readWebAssets();
  const page = localWebIndex(index);
  const now = options.now ?? dateNow;
  const token = randomBytes(32).toString("hex");
  const legacy = config.source.kind === "legacy_collab_brain" ? new LegacyGitReader(config.source.path, options.git) : null;
  const hub = config.source.hub_repo?.toLowerCase() ?? null;
  const source = { kind: config.source.kind, commit: null, hub_repo: hub };
  const credential = process.env.GITHUB_TOKEN;
  const first = emptySnapshot(now(), source, "local", refreshSeconds);
  let body = JSON.stringify(DashboardSnapshotSchema.parse(first));
  let port = config.port;
  const server = createServer((req, res) => respond(req, res, port, token, body, page, assets));

  for (;;) {
    try {
      await new Promise<void>((ready, fail) => {
        server.once("error", fail);
        server.listen(port, host, () => { server.off("error", fail); ready(); });
      });
      port = (server.address() as AddressInfo).port;
      break;
    } catch (error) {
      if (errorCode(error) !== "EADDRINUSE" || port >= 65535) throw error;
      port++;
    }
  }
  const url = "http://" + host + ":" + port + "/?t=" + token;
  (options.print ?? console.log)(url);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let snapshot = first;
  function publish(value: DashboardSnapshot) {
    if (stopped) return;
    snapshot = value;
    body = encodeLocalSnapshot(value, credential);
  }

  const client = options.client ?? new GitHubClient(process.env.GITHUB_TOKEN);
  const probes = new Map<string, LocalGitProbe>();
  const evidenceCache = new Map<string, CachedRepo>();
  let active: Promise<void> | undefined;
  const refresh = () => {
    if (active) return active;
    clearTimeout(timer);
    if (stopped) return Promise.resolve();
    const started = performance.now();
    active = (async () => {
      const stamp = now();
      const read = await legacy?.read(stamp);
      const store = read?.store ?? await readHub(config.source.path, stamp);
      const base = emptySnapshot(stamp, { ...source, commit: read?.commit ?? null }, "local", refreshSeconds);
      await refreshLocal(base, store, config, client, probes, evidenceCache, options.git, publish);
    })().catch((reason: unknown) => {
      const timeout = reason instanceof GitError && reason.kind === "timeout";
      publish({ ...snapshot, errors: [...snapshot.errors.filter((issue) => issue.scope !== "task-store"),
        diagnostic(timeout ? "GIT_PROBE_TIMEOUT" : legacy ? "GIT_PROBE_ERROR" : "MALFORMED_FILE",
          "task-store", "Task-store refresh failed.", now(), "error")] });
    }).finally(() => {
      active = undefined;
      if (!stopped) timer = setTimeout(() => { void refresh(); },
        Math.max(0, (24 + Math.random() * 12) * 1000 - (performance.now() - started)));
    });
    return active;
  };
  const ready = refresh();
  return { port, url, ready, refresh, close: async () => {
    stopped = true;
    clearTimeout(timer);
    await new Promise<void>((done, fail) => server.close((error) => error ? fail(error) : done()));
  } };
}

async function refreshLocal(base: DashboardSnapshot, store: Store, config: LocalConfig, client: GitHubClient,
  probes: Map<string, LocalGitProbe>, evidenceCache: Map<string, CachedRepo>, git: GitRunner | undefined,
  publish: (snapshot: DashboardSnapshot) => void) {
  const now = base.generated_at;
  const errors: SnapshotError[] = [];
  const discoveryCap = limitConcurrency(3);
  const discoveries = new Map<string, ReturnType<typeof discoverRemote>>();
  const mapped = new Map(Object.entries(config.workspace_map).map(([path, repo]) => [pathKey(path), repo.toLowerCase()]));
  const resolved = await Promise.all(store.tasks.map(async (task): Promise<{ binding: Binding; path: string | null; upstream: string | null }> => {
    const explicit = explicitBinding(task, store.projects);
    const workspace = task.workspace_path;
    if (!workspace) return { binding: explicit, path: null, upstream: null };
    const key = pathKey(workspace);
    const mapping = mapped.get(key);
    if (explicit.repo || mapping) {
      const binding: Binding = explicit.repo ? explicit :
        { repo: mapping!, repo_source: "workspace_map", unassigned_reason: null };
      return { binding, path: await allowWorkspace(workspace, config.allowed_roots) ? workspace : null, upstream: null };
    }
    let found = discoveries.get(key);
    if (!found) {
      found = discoveryCap(() => discoverRemote(workspace, config.allowed_roots, git));
      discoveries.set(key, found);
    }
    const result = await found;
    const binding: Binding = { repo: result.repo, repo_source: result.repo ? "git_remote" : "unassigned", unassigned_reason: result.reason };
    if (result.reason === "path_not_allowlisted") errors.push(diagnostic("PATH_NOT_ALLOWLISTED", task.id, "Workspace is outside allowed roots.", now));
    if (result.reason === "non_github_remote") errors.push(diagnostic("NON_GITHUB_REMOTE", task.id, "Workspace origin is outside github.com.", now));
    if (result.reason === "git_remote_missing") errors.push(diagnostic(result.gitError === "timeout" ? "GIT_PROBE_TIMEOUT" : "GIT_PROBE_ERROR",
      task.id, "Git origin lookup did not succeed.", now));
    return { binding, path: result.path ? workspace : null, upstream: result.upstream };
  }));

  const workspaces = new Map<string, string>();
  const repoNames = new Set([...store.projects.flatMap((item) => item.repos), ...Object.keys(config.repos)]);
  for (const [index, { binding, path, upstream }] of resolved.entries()) {
    if (binding.repo) {
      repoNames.add(binding.repo);
      if (path && !workspaces.has(binding.repo)) workspaces.set(binding.repo, path);
      if (upstream) repoNames.add(upstream);
    } else {
      errors.push(diagnostic("UNMAPPED_TASK", store.tasks[index].id, "Task has no repository binding.", now));
    }
  }
  const repos = new Map([...repoNames].sort().map((name) =>
    [name, emptyRepository(name, store.projects.find((item) => item.repos.includes(name))?.slug ?? null)]));
  const exclude = new Set(config.exclude_repos.map((repo) => repo.toLowerCase()));
  if (base.source.hub_repo) exclude.add(base.source.hub_repo);
  for (const [name, path] of workspaces) {
    if (pathKey(path) === pathKey(config.source.path)) exclude.add(name);
  }

  for (const { binding, upstream } of resolved) {
    const evidence = binding.repo ? repos.get(binding.repo) : undefined;
    if (evidence && upstream) {
      evidence.snapshot.fork_suspected = true;
      evidence.snapshot.upstream_repo = upstream;
    }
  }
  async function refreshRepository(name: string, evidence: RepoEvidence, tasks: Store["tasks"]) {
    const previous = evidenceCache.get(name);
    await fetchRepository(client, evidence, tasks, now, errors, { publicMode: false, excludeFromDrift: exclude.has(name) });
    const { fetch_error, rate_limited, rate_limit_reset_at, project_slug } = evidence.snapshot;
    if (fetch_error && previous?.remote) {
      repos.set(name, { ...previous.remote, snapshot: { ...previous.remote.snapshot,
        fetch_error, rate_limited, rate_limit_reset_at, project_slug } });
    }
    const workspace = workspaces.get(name);
    const local = workspace && workspace === previous?.workspace ? previous.local : undefined;
    evidenceCache.set(name, { remote: fetch_error ? previous?.remote : { ...evidence, snapshot: { ...evidence.snapshot } },
      workspace, local });
  }
  await Promise.all([...repos].map(([name, evidence]) => refreshRepository(name, evidence,
    store.tasks.filter((_, index) => resolved[index].binding.repo === name))));
  for (const upstream of new Set([...repos.values()].map((repo) => repo.snapshot.upstream_repo))) {
    if (!upstream || repos.has(upstream)) continue;
    const evidence = emptyRepository(upstream, null);
    repos.set(upstream, evidence);
    await refreshRepository(upstream, evidence, []);
  }
  const bindings = resolved.map(({ binding }) => binding);
  const publishCurrent = () => publish(assembleSnapshot(base, store, bindings, repos, errors,
    { ...config, exclude_repos: [...exclude] }));
  for (const name of evidenceCache.keys()) if (!repos.has(name)) evidenceCache.delete(name);
  for (const [name] of workspaces) repos.get(name)!.snapshot.local_git = evidenceCache.get(name)?.local ?? emptyProbe();
  publishCurrent();

  await Promise.all([...workspaces].map(async ([name, path]) => {
    const current = await allowWorkspace(path, config.allowed_roots);
    if (!current) {
      errors.push(diagnostic("PATH_NOT_ALLOWLISTED", name, "Workspace is outside allowed roots.", now));
      return;
    }
    let probe = probes.get(current);
    if (!probe) { probe = new LocalGitProbe(current, git); probes.set(current, probe); }
    const repo = repos.get(name)!;
    const state = await probe.probe(now, config.repos[name]?.untracked === "normal",
      async (ref, sha, upstreamAhead, countAhead) => {
        try {
          return await githubAhead(client, repo, ref, sha, upstreamAhead, countAhead);
        } catch (error) {
          recordError(repo.snapshot, errors, now, error);
          return null;
        }
      });
    repo.snapshot.local_git = state;
    evidenceCache.get(name)!.local = state;
    if (state.probe_status === "timeout" || state.probe_status === "backoff") {
      errors.push(diagnostic("GIT_PROBE_TIMEOUT", name, "Workspace probe timed out or is backing off.", now));
    }
    if (state.probe_status === "error") errors.push(diagnostic("GIT_PROBE_ERROR", name, "Workspace probe failed.", now));
  }));
  publishCurrent();
}

function respond(req: IncomingMessage, res: ServerResponse, port: number, token: string, body: string,
  page: string, assets: ReadonlyMap<string, WebAsset>) {
  res.setHeader("Content-Security-Policy", csp);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  if (req.headersDistinct.host?.length !== 1 ||
      ![host + ":" + port, "localhost:" + port].includes(req.headers.host ?? "")) {
    res.writeHead(403).end("Forbidden host.");
    return;
  }
  const target = req.url ?? "/";
  if (!target.startsWith("/") || /^\/[\\/]/.test(target)) {
    res.writeHead(400).end("Invalid request target.");
    return;
  }
  const url = new URL("http://" + host + target);
  const cookies = (req.headers.cookie ?? "").split(";").map((part) => part.trim()).filter((part) => part.startsWith("colonel_session="));
  if (url.pathname.startsWith("/api/") &&
      (cookies.length !== 1 || !matches(cookies[0].slice("colonel_session=".length), token))) {
    res.writeHead(401).end("Session required.");
    return;
  }
  if (req.method !== "GET") {
    res.writeHead(405, { Allow: "GET" }).end("Method not allowed.");
    return;
  }
  if (url.pathname === "/" && url.searchParams.has("t")) {
    const tokens = url.searchParams.getAll("t");
    if (tokens.length !== 1 || !matches(tokens[0], token)) {
      res.writeHead(401).end("Invalid launch token.");
      return;
    }
    res.writeHead(302, { "Set-Cookie": "colonel_session=" + token + "; HttpOnly; SameSite=Strict; Path=/", Location: "/" }).end();
    return;
  }
  if (url.pathname === "/api/snapshot") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(body);
  } else if (url.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page);
  } else {
    const asset = assets.get(url.pathname);
    if (asset) res.writeHead(200, { "Content-Type": asset.contentType }).end(asset.body);
    else res.writeHead(404).end("Not found.");
  }
}

function matches(value: string, token: string) {
  return /^[a-f0-9]{64}$/.test(value) && timingSafeEqual(Buffer.from(value), Buffer.from(token));
}

function encodeLocalSnapshot(value: DashboardSnapshot, credential: string | undefined) {
  return JSON.stringify(value, (_key, field: unknown) => {
    if (typeof field !== "string") return field;
    const text = credential ? field.replaceAll(credential, "[redacted]") : field;
    return text.replace(/\b(?:ghp_|github_pat_|gho_|ghu_|ghs_)[A-Za-z0-9_]+/g, "[redacted]");
  });
}

export function resolveLocalConfig(path: string | undefined) {
  return resolve(path ?? "agent-colonel.local.json");
}
