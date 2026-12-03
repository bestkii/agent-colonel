import type { z } from "zod";
import type { HubTask, Roster } from "./schema/hub.js";
import type { ProjectGroupSchema, SnapshotErrorSchema, TaskSnapshotSchema } from "./schema/snapshot.js";

export type TaskSnapshot = z.infer<typeof TaskSnapshotSchema>;
export type SnapshotError = z.infer<typeof SnapshotErrorSchema>;
export type Project = z.infer<typeof ProjectGroupSchema>;

export type ColonelTask = Omit<TaskSnapshot,
  "display_status" | "phase" | "derivation_rule" | "repo_source" | "unassigned_reason" |
  "last_handoff_to_review_at" | "linked_artifacts" | "alert_ids"
> & {
  source: "hub" | "legacy";
  workspace_path: string | null;
};

export type StoreDocument = { path: string; json: unknown };
export type Store = {
  agents: Roster;
  projects: Project[];
  tasks: ColonelTask[];
  errors: SnapshotError[];
  hubTasks?: HubTask[];
};

type TaskInput = Omit<HubTask, "protocol" | "handoff_log" | "id" | "repo" | "assignee" |
  "claimed_by" | "claimed_at" | "return_to" | "created_by"> &
  Pick<ColonelTask, "id" | "handoff_log"> &
  Partial<Pick<ColonelTask, "repo" | "assignee" | "claimed_by" | "claimed_at" | "return_to" | "created_by" | "workspace_path">>;

export function normalizeTask(task: TaskInput, source: ColonelTask["source"]): ColonelTask {
  return {
    source,
    id: task.id, revision: task.revision, raw_status: task.status,
    assignee: task.assignee ?? null, claimed_by: task.claimed_by ?? null, claimed_at: task.claimed_at ?? null,
    return_to: task.return_to ?? null, title: task.title, goal: task.goal,
    acceptance_criteria: task.acceptance_criteria, constraints: task.constraints,
    priority: task.priority ?? null, labels: task.labels ?? [], superseded_by: task.superseded_by ?? null,
    repo: task.repo?.toLowerCase() ?? null, project_slug: task.project_slug ?? null, branch: task.branch ?? null,
    explicit_pr_number: task.pr_number ?? null, explicit_commit_sha: task.commit_sha ?? null,
    created_at: task.created_at, updated_at: task.updated_at, created_by: task.created_by ?? null,
    workspace_path: task.workspace_path ?? null,
    handoff_log: task.handoff_log.map(({ ts, actor, action, to_status, to_assignee, note }) => ({
      ts, actor, action, to_status, to_assignee, note,
    })),
  };
}

export function githubRepo(remote: string): string | null {
  const target = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z0-9_.-]+\/[a-z0-9_.-]+)\/?$/i.exec(remote.trim())?.[1];
  const repo = target?.replace(/\.git$/i, "").toLowerCase();
  if (!repo || repo.split("/").some((part) => !part || part === "." || part === "..")) return null;
  return repo;
}

export function timestampNanoseconds(stamp: string): bigint {
  const fraction = /\.(\d+)Z$/.exec(stamp)?.[1] ?? "";
  return BigInt(Date.parse(stamp.slice(0, 19) + "Z")) * 1_000_000n + BigInt(fraction.padEnd(9, "0"));
}
