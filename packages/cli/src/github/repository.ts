import { z } from "zod";
import type { ColonelTask, SnapshotError } from "../../../shared/src/model.js";
import type { Repository, RepoEvidence } from "../../../shared/src/engine/linker.js";
import { COMMIT_SHA, FULL_COMMIT_SHA } from "../../../shared/src/schema/hub.js";
import { CiStateSchema, IsoUtcTimestampSchema, SafeHttpUrlSchema } from "../../../shared/src/schema/snapshot.js";
import { GitHubClient, GitHubError } from "./client.js";
import { diagnostic } from "../runtime.js";

const sha = z.string().regex(COMMIT_SHA);
const metadata = z.object({
  visibility: z.enum(["public", "private", "internal"]).optional(),
  default_branch: z.string().min(1),
  fork: z.boolean().optional(),
  parent: z.object({ full_name: z.string() }).optional(),
});
const commit = z.object({
  sha, html_url: SafeHttpUrlSchema,
  commit: z.object({ message: z.string(), committer: z.object({ date: IsoUtcTimestampSchema }) }),
});
const pull = z.object({
  number: z.number().int().positive(), title: z.string(), body: z.string().nullable(),
  state: z.enum(["open", "closed"]), draft: z.boolean().optional(), html_url: SafeHttpUrlSchema,
  head: z.object({ ref: z.string(), sha }),
  base: z.object({ ref: z.string() }),
  merged_at: IsoUtcTimestampSchema.nullable(), updated_at: IsoUtcTimestampSchema,
});
const checks = z.object({ check_runs: z.array(z.object({
  name: z.string(), id: z.number(), status: z.string(), conclusion: z.string().nullable(),
  completed_at: IsoUtcTimestampSchema.nullable(),
})) });
const combined = z.object({ state: z.string(), total_count: z.number().optional() });
const branch = z.object({ commit: z.object({ sha }) });
const comparison = z.object({ status: z.string(), ahead_by: z.number().int().nonnegative() });

type Ci = z.infer<typeof CiStateSchema>;
type Metadata = z.infer<typeof metadata>;
type Reader = <T>(path: string, schema: z.ZodType<T>) => Promise<T | undefined>;

export function repositoryEndpoint(repo: string) {
  return "/repos/" + repo.split("/").map(encodeURIComponent).join("/");
}

export async function getMetadata(client: GitHubClient, repo: string): Promise<Metadata> {
  const result = metadata.safeParse(await client.request(repositoryEndpoint(repo)));
  if (!result.success) throw new GitHubError("GITHUB_FETCH_ERROR");
  return result.data;
}

export function emptyRepository(repo: string, project_slug: string | null): RepoEvidence {
  return { snapshot: { repo, url: "https://github.com/" + repo, visibility: "unknown", default_branch: "",
    project_slug, fork_suspected: false, upstream_repo: null, fetched_at: null, rate_limited: false,
    rate_limit_reset_at: null, fetch_error: null, default_branch_ci: "unknown", latest_commits: [], pull_requests: [] },
  prBodies: new Map(), branchHeads: new Map(), reachableCommits: new Set() };
}

export async function fetchRepository(client: GitHubClient, evidence: RepoEvidence, tasks: readonly ColonelTask[],
  now: string, errors: SnapshotError[], options: { known?: Metadata; publicMode: boolean; excludeFromDrift: boolean }) {
  const repo = evidence.snapshot;
  const base = repositoryEndpoint(repo.repo);
  const read: Reader = async (path, schema) => {
    try {
      const result = schema.safeParse(await client.request(base + path));
      if (result.success) return result.data;
      throw new GitHubError("GITHUB_FETCH_ERROR");
    } catch (error) {
      if (!options.publicMode && path.startsWith("/branches/") && isNotFound(error)) return;
      recordError(repo, errors, now, error);
    }
  };

  const details = options.known ?? await read("", metadata);
  if (!details) return;
  repo.visibility = details.visibility ?? "unknown";
  repo.default_branch = details.default_branch;
  if (!options.publicMode && details.fork) {
    repo.fork_suspected = true;
    const name = details.parent?.full_name;
    if (!repo.upstream_repo && name && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(name)) repo.upstream_repo = name.toLowerCase();
  }
  repo.fetched_at = now;

  const defaultRef = encodeURIComponent(details.default_branch);
  const [commits, pulls] = await Promise.all([
    read("/commits?per_page=20&sha=" + defaultRef, z.array(commit)),
    read("/pulls?state=all&sort=updated&per_page=20", z.array(pull)),
  ]);
  const recent = (commits ?? []).slice(0, 20);
  const allCommits = new Map(recent.map((item) => [item.sha, item]));
  const allPulls = new Map((pulls ?? []).slice(0, 20).map((item) => [item.number, item]));
  const requestedPrs = new Set(tasks.flatMap((task) => task.explicit_pr_number ? [task.explicit_pr_number] : []));
  const requestedShas = new Set(tasks.flatMap((task) =>
    task.explicit_commit_sha && COMMIT_SHA.test(task.explicit_commit_sha) ? [task.explicit_commit_sha] : []));
  const requestedBranches = new Set(tasks.flatMap((task) => task.branch ? [task.branch] : []));

  const [directPrs, directCommits, heads] = await Promise.all([
    Promise.all([...requestedPrs].filter((number) => !allPulls.has(number)).map((number) => read("/pulls/" + number, pull))),
    Promise.all([...requestedShas].filter((ref) => ![...allCommits.keys()].some((key) => key.toLowerCase().startsWith(ref.toLowerCase())))
      .map((ref) => read("/commits/" + ref, commit))),
    Promise.all([...requestedBranches].filter((ref) => ref !== details.default_branch).map(async (ref) =>
      [ref, await read("/branches/" + encodeURIComponent(ref), branch)] as const)),
  ]);
  for (const item of directPrs) if (item) allPulls.set(item.number, item);
  for (const item of directCommits) if (item) allCommits.set(item.sha, item);
  for (const [ref, head] of heads) if (head) evidence.branchHeads.set(ref, head.commit.sha);
  const defaultHead = recent[0]?.sha ?? (await read("/branches/" + defaultRef, branch))?.commit.sha;
  if (defaultHead) evidence.branchHeads.set(details.default_branch, defaultHead);

  repo.latest_commits = [...allCommits.values()].map((item) => ({
    sha: item.sha, short_sha: item.sha.slice(0, 7), message_headline: item.commit.message.split(/\r?\n/, 1)[0],
    committed_at: item.commit.committer.date, url: item.html_url, branch: recent.includes(item) ? details.default_branch : null,
  }));
  const ciCache = new Map<string, Promise<Ci>>();
  function ci(ref: string) {
    const cached = ciCache.get(ref);
    if (cached) return cached;
    const path = "/commits/" + ref;
    const result = Promise.all([
      read(path + "/check-runs?filter=all&per_page=100", checks),
      read(path + "/status", combined),
    ]).then(([runs, status]) => rollupCi(runs?.check_runs, status));
    ciCache.set(ref, result);
    return result;
  }
  const [defaultCi, summaries] = await Promise.all([
    defaultHead ? ci(defaultHead) : "unknown" as const,
    Promise.all([...allPulls.values()].map(async (item): Promise<Repository["pull_requests"][number]> => {
      evidence.prBodies.set(item.number, item.body ?? "");
      const state = item.merged_at ? "merged" : item.state;
      const ci_state = state === "open" ? await ci(item.head.sha) : "unknown";
      return { number: item.number, repo: repo.repo, title: item.title, state, is_draft: item.draft ?? false,
        url: item.html_url, head_branch: item.head.ref, head_sha: item.head.sha, base_branch: item.base.ref,
        updated_at: item.updated_at, merged_at: item.merged_at, ci_state, ci_summary: null };
    })),
    Promise.all(options.excludeFromDrift || !defaultHead ? [] : [...requestedShas].map(async (ref) => {
      if (defaultHead.startsWith(ref.toLowerCase())) { evidence.reachableCommits.add(ref); return; }
      const compared = await read("/compare/" + defaultRef + "..." + ref + "?per_page=1", comparison);
      if (compared && (compared.ahead_by === 0 || ["identical", "behind"].includes(compared.status))) {
        evidence.reachableCommits.add(ref);
      }
    })),
  ]);
  repo.default_branch_ci = defaultCi;
  repo.pull_requests = summaries;
}

export function recordError(repo: Repository, errors: SnapshotError[], now: string, error: unknown) {
  const safe = error instanceof GitHubError ? error : new GitHubError("GITHUB_FETCH_ERROR");
  repo.fetch_error = safe.message;
  if (safe.code === "GITHUB_RATE_LIMITED") {
    repo.rate_limited = true;
    repo.rate_limit_reset_at = safe.resetAt;
  }
  if (!errors.some((issue) => issue.scope === repo.repo && issue.code === safe.code)) {
    errors.push(diagnostic(safe.code, repo.repo, safe.message, now));
  }
}

export function rollupCi(runs: z.infer<typeof checks>["check_runs"] = [], status?: z.infer<typeof combined>): Ci {
  const latest = new Map<string, (typeof runs)[number]>();
  for (const run of runs) {
    const previous = latest.get(run.name);
    const finished = run.completed_at && previous?.completed_at ?
      Date.parse(run.completed_at) - Date.parse(previous.completed_at) : 0;
    if (!previous || finished > 0 || (finished === 0 && run.id > previous.id)) latest.set(run.name, run);
  }
  const states = [...latest.values()].map(({ status, conclusion }): Ci => {
    if (status !== "completed") return "pending";
    if (["failure", "timed_out", "action_required", "startup_failure"].includes(conclusion ?? "")) return "failing";
    if (["cancelled", "skipped", "neutral"].includes(conclusion ?? "")) return "neutral";
    if (conclusion === "success") return "passing";
    return "unknown";
  });
  if (status?.state === "error" || status?.state === "failure") states.push("failing");
  if (status?.state === "pending" && status.total_count !== 0) states.push("pending");
  if (status?.state === "success") states.push("passing");
  return (["failing", "pending", "passing", "neutral"] as const).find((state) => states.includes(state)) ?? "unknown";
}

function isNotFound(error: unknown) {
  return error instanceof GitHubError && error.status === 404;
}

export async function githubAhead(client: GitHubClient, repo: RepoEvidence, ref: string, localSha: string,
  upstreamAhead: number | null, countAhead: (remote: string) => Promise<number | "missing" | null>): Promise<number | null> {
  if (!repo.snapshot.default_branch || !FULL_COMMIT_SHA.test(localSha)) return null;
  const base = repositoryEndpoint(repo.snapshot.repo);
  let remote = repo.branchHeads.get(ref);
  if (!remote) {
    try {
      remote = branch.parse(await client.request(base + "/branches/" + encodeURIComponent(ref))).commit.sha;
    } catch (error) {
      if (!isNotFound(error)) throw error;
      const defaultHead = repo.branchHeads.get(repo.snapshot.default_branch);
      const count = defaultHead ? await countAhead(defaultHead) : null;
      return typeof count === "number" ? count : upstreamAhead ?? 1;
    }
  }
  if (!FULL_COMMIT_SHA.test(remote)) return null;
  if (remote.toLowerCase() === localSha.toLowerCase()) return 0;
  const count = await countAhead(remote);
  if (count !== "missing") return count;
  try {
    const value = await client.request(base + "/compare/" + remote + "..." + localSha + "?per_page=1");
    return comparison.parse(value).ahead_by;
  } catch (error) {
    if (isNotFound(error)) return upstreamAhead ?? 1;
    throw error;
  }
}
