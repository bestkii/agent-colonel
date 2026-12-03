import { promises as fs } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { SyncConfigSchema, type SyncConfig } from "../../../shared/src/schema/config.js";
import type { ColonelTask, SnapshotError, Store } from "../../../shared/src/model.js";
import { assembleSnapshot, emptySnapshot, explicitBinding } from "../../../shared/src/engine/snapshot.js";
import { serializePublicSnapshot } from "../../../shared/src/engine/serialize-public.js";
import { readHub } from "../readers/hub-reader.js";
import { GitHubClient } from "../github/client.js";
import { emptyRepository, fetchRepository, getMetadata, recordError } from "../github/repository.js";
import { dateNow, diagnostic, errorCode, readJson, relativeToConfig } from "../runtime.js";
import { readWebAssets } from "../web-assets.js";

export async function loadSyncConfig(path: string) {
  const config = SyncConfigSchema.parse(await readJson(path));
  return { ...config, hub_path: relativeToConfig(path, config.hub_path) };
}

export async function sync(config: SyncConfig, options: {
  output: string; siteDir?: string; dryRun?: boolean; client?: GitHubClient; print?: (line: string) => void; now?: () => string;
}) {
  const client = options.client ?? new GitHubClient(process.env.GITHUB_TOKEN);
  const now = (options.now ?? dateNow)();
  const hub = config.hub_repo.toLowerCase();
  const store = await readHub(config.hub_path, now, true);
  // A missing or invalid roster cannot identify a Hub safely.
  if (store.errors.some((issue) => issue.scope === "roster.json")) throw new Error("Public sync requires a valid Hub roster.");
  const bindings = store.tasks.map((task) => explicitBinding(task, store.projects));
  if (options.dryRun) {
    const requests = estimateBudget(hub, store, bindings.map((item) => item.repo));
    (options.print ?? console.log)("Estimated upper-bound API requests per sync: " + requests +
      ". Hourly budgets: Actions GITHUB_TOKEN 1,000 per repository, PAT 5,000, unauthenticated 60.");
    return;
  }

  const details = await getMetadata(client, hub).catch(() => null);
  if (details?.visibility !== "public") throw new Error("Public sync requires confirmed public visibility for the Hub.");

  const reported: SnapshotError[] = [];
  const exclusions = new Set([...config.exclude_repos.map((repo) => repo.toLowerCase()), hub]);
  const names = repoNames(store, bindings.map((item) => item.repo));
  const entries = await Promise.all(names.map(async (name) => {
    const evidence = emptyRepository(name, store.projects.find((project) => project.repos.includes(name))?.slug ?? null);
    const known = name === hub ? details : await getMetadata(client, name).catch((error: unknown) => {
      recordError(evidence.snapshot, reported, now, error);
      return null;
    });
    if (known?.visibility === "public") {
      const tasks = store.tasks.filter((_, index) => bindings[index].repo === name);
      await fetchRepository(client, evidence, tasks, now, reported,
        { publicMode: true, known, excludeFromDrift: exclusions.has(name) });
      if (!evidence.snapshot.fetch_error) return [name, evidence] as const;
    }
    const reason = known?.visibility === "public" ? "Repository was excluded because its GitHub fetch failed." :
      "Repository was excluded because public visibility could not be confirmed.";
    reported.push(diagnostic("PRIVACY_EXCLUDED", name, reason, now));
    return null;
  }));

  const repos = new Map(entries.filter((entry) => entry !== null));
  const permitted = (repo: string | null) => repo === null || repos.has(repo);
  const visibleTasks = store.tasks.filter((_, index) => permitted(bindings[index].repo));
  const visibleIds = new Set(visibleTasks.map((task) => task.id.toLowerCase()));
  const privateIds = new Set(store.tasks.filter((task) => !visibleIds.has(task.id.toLowerCase())).map((task) => task.id.toLowerCase()));
  const projects = store.projects.filter((item) => !item.repos.length || item.repos.some(permitted)).map((item) => ({
    ...item, repos: item.repos.filter(permitted),
  }));
  const visibleSlugs = new Set(projects.map((item) => item.slug));
  const publicStore: Store = {
    agents: store.agents,
    projects,
    tasks: visibleTasks.map((task) => ({
      ...task,
      project_slug: task.project_slug && visibleSlugs.has(task.project_slug) ? task.project_slug : null,
      superseded_by: task.superseded_by && privateIds.has(task.superseded_by.toLowerCase()) ? null : task.superseded_by,
    })),
    errors: store.errors.map((issue) => ({ ...issue, scope: "hub" })),
  };
  visibleTasks.forEach((task) => {
    if (!explicitBinding(task, store.projects).repo) {
      reported.push(diagnostic("UNMAPPED_TASK", task.id, "Task has no repository binding.", now));
    }
  });
  const safeErrors = reported.map((issue) => names.includes(issue.scope) && !permitted(issue.scope) ?
    { ...issue, scope: "repositories" } : issue);
  const base = emptySnapshot(now, { kind: "hub_github", commit: null, hub_repo: hub }, "public_static", config.expected_refresh_seconds);
  const snapshot = assembleSnapshot(base, publicStore, bindings.filter((item) => permitted(item.repo)), repos,
    safeErrors, { ...config, exclude_repos: [...exclusions] });
  const encoded = serializePublicSnapshot(snapshot);
  if (options.siteDir) {
    const { index, assets } = await readWebAssets();
    const files = [...assets].map(([path, asset]) => [join(options.siteDir!, path.slice(1)), asset.body] as const);
    const snapshotFile = join(options.siteDir, "snapshot.json");
    const indexFile = join(options.siteDir, "index.html");
    for (const path of [...files.map(([asset]) => asset), snapshotFile, indexFile]) {
      await rejectStorePath(dirname(path), basename(path), config.hub_path);
    }
    for (const [path, data] of files) await writeOutput(path, config.hub_path, data);
    await writeOutput(snapshotFile, config.hub_path, encoded);
    await writeOutput(indexFile, config.hub_path, index);
    (options.print ?? console.log)("Public dashboard site written.");
  } else {
    await writeOutput(options.output, config.hub_path, encoded);
    (options.print ?? console.log)("Public snapshot written.");
  }
}

function repoNames(store: Store, bindings: readonly (string | null)[]) {
  return [...new Set([...store.projects.flatMap((item) => item.repos), ...bindings.filter((item) => item !== null)])].sort();
}

function estimateBudget(hub: string, store: Store, bindings: readonly (string | null)[]) {
  const sum = (tasks: readonly ColonelTask[]) => {
    const prs = new Set(tasks.flatMap((task) => task.explicit_pr_number ?? []));
    const shas = new Set(tasks.flatMap((task) => task.explicit_commit_sha ?? []));
    const branches = new Set(tasks.flatMap((task) => task.branch ?? []));
    return 46 + prs.size * 3 + shas.size * 2 + branches.size;
  };
  const names = repoNames(store, bindings);
  return (names.includes(hub) ? 0 : 1) +
    names.reduce((total, name) => total + sum(store.tasks.filter((_, index) => bindings[index] === name)), 0);
}

async function writeOutput(output: string, root: string, data: string | Uint8Array) {
  const parent = dirname(resolve(output));
  await rejectStorePath(parent, basename(output), root);
  await fs.mkdir(parent, { recursive: true });
  const actualParent = await fs.realpath(parent);
  await rejectStorePath(actualParent, basename(output), root);
  const target = join(actualParent, basename(output));
  const temp = join(actualParent, ".colonel-" + randomBytes(12).toString("hex") + ".tmp");
  try {
    await fs.writeFile(temp, data, { flag: "wx" });
    await fs.rename(temp, target);
  } finally {
    await fs.unlink(temp).catch((error: unknown) => {
      if (errorCode(error) !== "ENOENT") throw error;
    });
  }
}

async function rejectStorePath(parent: string, name: string, root: string) {
  const actualRoot = await fs.realpath(root);
  let ancestor = resolve(parent);
  let suffix = name;
  for (;;) {
    const actual = await fs.realpath(ancestor).catch((error: unknown) => {
      if (errorCode(error) === "ENOENT") return null;
      throw error;
    });
    if (actual) {
      const location = relative(actualRoot, join(actual, suffix));
      const parts = location.split(sep);
      const components = parts.map((part) => process.platform === "win32" ? part.replace(/[. ]+$/, "") : part);
      if (!isAbsolute(location) && parts[0] !== ".." &&
          ([".git", ".state", "data", "projects", "tasks", "roster.json"].includes(components[0].toLowerCase()) ||
           components.slice(0, -1).some((part) => part.toLowerCase() === ".git"))) {
        throw new Error("Public output cannot target task-store files.");
      }
      return;
    }
    suffix = join(basename(ancestor), suffix);
    const next = dirname(ancestor);
    if (next === ancestor) throw new Error("Snapshot output directory could not be resolved.");
    ancestor = next;
  }
}
