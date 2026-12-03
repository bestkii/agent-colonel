import { SNAPSHOT_SCHEMA_VERSION, DashboardSnapshotSchema, type DashboardSnapshot } from "../schema/snapshot.js";
import type { EngineConfig } from "../schema/config.js";
import type { ColonelTask, SnapshotError, Store, TaskSnapshot } from "../model.js";
import { deriveTaskStatus } from "./derive-status.js";
import { driftAlerts, makeAlert } from "./drift.js";
import { linkTask, type RepoEvidence } from "./linker.js";

export interface Binding {
  repo: TaskSnapshot["repo"];
  repo_source: TaskSnapshot["repo_source"];
  unassigned_reason: TaskSnapshot["unassigned_reason"];
}

export function explicitBinding(task: ColonelTask, projects: Store["projects"]): Binding {
  const project = projects.find((item) => item.slug === task.project_slug);
  const repo = task.repo ?? project?.repos[0] ?? null;
  return { repo, repo_source: repo ? "explicit" : "unassigned", unassigned_reason: repo ? null : "no_repo_or_workspace" };
}

export function emptySnapshot(now: string, source: DashboardSnapshot["source"], mode: DashboardSnapshot["mode"],
  refreshSeconds: number): DashboardSnapshot {
  return { snapshot_schema_version: SNAPSHOT_SCHEMA_VERSION, mode, generated_at: now, expected_refresh_seconds: refreshSeconds,
    source, agents: [], projects: [], repositories: [], tasks: [], alerts: [], activity: [], errors: [] };
}

export function isSnapshotStale(snapshot: DashboardSnapshot, now: string): boolean {
  return Date.parse(now) - Date.parse(snapshot.generated_at) > 2_000 * snapshot.expected_refresh_seconds;
}

export function assembleSnapshot(base: DashboardSnapshot, store: Store, bindings: readonly Binding[],
  repos: Map<string, RepoEvidence>, errors: SnapshotError[], config: EngineConfig): DashboardSnapshot {
  const now = base.generated_at;
  const tasks = store.tasks.map((task, index) => {
    const { workspace_path, source, ...fields } = task;
    const result: TaskSnapshot = { ...fields, ...bindings[index], ...deriveTaskStatus({ ...fields, source, workspace_path }, now, config),
      linked_artifacts: [], alert_ids: [] };
    const repo = result.repo ? repos.get(result.repo) : undefined;
    if (repo) {
      result.linked_artifacts.push(...linkTask(result, repo));
      const upstream = repo.snapshot.upstream_repo ? repos.get(repo.snapshot.upstream_repo) : undefined;
      if (upstream) result.linked_artifacts.push(...linkTask(result, upstream, true));
    }
    return result;
  });

  const alerts = driftAlerts(tasks, store.tasks, repos, now, config);
  for (const issue of store.errors.filter((item) => item.code === "SCHEMA_VALIDATION")) {
    if (issue.scope.startsWith("tasks/") || issue.scope.startsWith("data/tasks/") || base.mode === "public_static") {
      alerts.push(makeAlert("DATA_INTEGRITY", issue.message, null, null, alerts.length + tasks.length));
    }
  }
  for (const task of tasks) task.alert_ids = alerts.filter((item) => item.task_id === task.id).map((item) => item.id);
  const agents = Object.entries(store.agents).map(([id, fields]) => {
    const assigned = tasks.filter((task) => task.assignee === id);
    const activity = tasks.flatMap((task) => [
      ...(task.assignee === id || task.claimed_by === id || task.created_by === id ? [task.updated_at] : []),
      ...task.handoff_log.filter((handoff) => handoff.actor === id || handoff.to_assignee === id).map((handoff) => handoff.ts),
    ]);
    const ids = (status: TaskSnapshot["display_status"]) =>
      assigned.filter((task) => task.display_status === status).map((task) => task.id);
    return { id, ...fields, active_task_ids: ids("in_progress"), review_queue_task_ids: ids("awaiting_review"),
      changes_requested_task_ids: ids("changes_requested"), queued_task_ids: ids("queued"),
      last_task_activity_at: activity.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null };
  });

  const repositories = [...repos.values()].map((entry) => entry.snapshot);
  const activity: DashboardSnapshot["activity"] = [];
  for (const [index, task] of tasks.entries()) {
    for (const [step, handoff] of task.handoff_log.entries()) {
      activity.push({ id: "handoff-" + index + "-" + step, ts: handoff.ts, kind: "handoff",
        repo: task.repo, task_id: task.id, actor: handoff.actor, summary: handoff.note, url: null });
    }
  }
  for (const repository of repositories) {
    for (const item of repository.latest_commits) {
      activity.push({ id: repository.repo + "-commit-" + item.sha, ts: item.committed_at, kind: "commit",
        repo: repository.repo, task_id: null, actor: null, summary: item.message_headline, url: item.url });
    }
    for (const pr of repository.pull_requests) {
      if (pr.state === "closed") continue;
      activity.push({ id: pr.repo + "-pr-" + pr.number, ts: pr.merged_at ?? pr.updated_at,
        kind: pr.state === "merged" ? "pr_merged" : "pr_opened", repo: pr.repo, task_id: null,
        actor: null, summary: pr.title, url: pr.url });
    }
  }
  activity.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts) || a.id.localeCompare(b.id, "en"));
  return DashboardSnapshotSchema.parse({ ...base, agents, projects: store.projects, repositories, tasks,
    alerts, activity, errors: [...store.errors, ...errors] });
}
