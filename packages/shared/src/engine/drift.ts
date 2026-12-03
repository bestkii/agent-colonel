import type { DashboardSnapshot } from "../schema/snapshot.js";
import type { EngineConfig } from "../schema/config.js";
import type { ColonelTask, TaskSnapshot } from "../model.js";
import { mergeIndicatingLink, type RepoEvidence } from "./linker.js";

type Alert = DashboardSnapshot["alerts"][number];
const hour = 3_600_000;
const branchName = (task: TaskSnapshot) => task.branch ??
  task.linked_artifacts.find((item) => item.kind === "branch" && item.repo === task.repo)?.ref ?? null;
const titles: Record<Alert["code"], [Alert["severity"], string, string]> = {
  PR_MERGED_TASK_OPEN: ["high", "Integrated work has an open task", "Check whether the task can be completed."],
  CI_FAILING_ON_REVIEW: ["high", "Review has failing checks", "Inspect the linked pull request checks."],
  LOCAL_UNPUSHED_WORK: ["medium", "Task branch has local work", "Inspect the task branch before closing the task."],
  STALE_IN_PROGRESS: ["medium", "Build activity is stale", "Check in with the assignee."],
  AWAITING_REVIEW_STALE: ["medium", "Review is overdue", "Check in with the reviewer."],
  MULTI_TASK_SAME_BRANCH: ["medium", "Multiple open tasks share a branch", "Check the branch assignments."],
  SUPERSEDED_NOT_CLOSED: ["medium", "Superseded task remains open", "Review the completed replacement."],
  STALE_QUEUED: ["info", "Queued task is stale", "Review whether the task is still needed."],
  DATA_INTEGRITY: ["high", "Task data is inconsistent", "Review the task history and schema diagnostics."],
};

export function driftAlerts(tasks: readonly TaskSnapshot[], sources: readonly ColonelTask[], repos: Map<string, RepoEvidence>,
  now: string, config: EngineConfig): Alert[] {
  const alerts: Alert[] = [];
  const seen = new Set<string>();
  const nowMs = Date.parse(now);
  for (const [index, task] of tasks.entries()) {
    const id = task.id.toLowerCase();
    const repo = task.repo ? repos.get(task.repo) : undefined;
    const state = repo?.snapshot;
    const name = branchName(task);
    const branch = state?.local_git?.branches.find((item) => item.name === name);
    const add = (code: Alert["code"], reason: string) => alerts.push(makeAlert(code, reason, task.id, task.repo, index));
    const excluded = new Set(config.exclude_repos.map((value) => value.toLowerCase()));
    if (task.raw_status !== "done" &&
        (task.linked_artifacts.some((item) => !excluded.has(item.repo) && mergeIndicatingLink(item)) ||
         (task.repo && !excluded.has(task.repo) && task.explicit_commit_sha && repo?.reachableCommits.has(task.explicit_commit_sha)))) {
      add("PR_MERGED_TASK_OPEN", "A qualifying pull request was merged or the explicit commit is on the default branch.");
    }
    if (task.display_status === "awaiting_review" && task.linked_artifacts.some((item) =>
      item.kind === "pull_request" && item.state === "open" && item.ci_state === "failing")) {
      add("CI_FAILING_ON_REVIEW", "An open linked pull request has failing CI.");
    }
    if (task.display_status === "awaiting_review" || task.display_status === "completed") {
      const local = state?.local_git;
      const onTaskBranch = name !== null && name === local?.current_branch;
      if (local?.probe_status === "ok" && ((onTaskBranch &&
          (local.has_uncommitted_tracked_changes || (local.unpushed_commits_vs_remote ?? 0) > 0)) ||
          (branch?.ahead_of_remote ?? 0) > 0)) {
        add("LOCAL_UNPUSHED_WORK", "The task branch has tracked edits or commits ahead of its remote.");
      }
    }
    if (task.display_status === "in_progress") {
      const activity = [task.updated_at, ...(branch?.committed_at ? [branch.committed_at] : [])];
      for (const item of task.linked_artifacts) {
        const linked = repos.get(item.repo)?.snapshot;
        const date = item.kind === "pull_request" ? linked?.pull_requests.find((pr) => String(pr.number) === item.ref)?.updated_at :
          linked?.latest_commits.find((commit) => commit.sha === (item.kind === "branch" ? repo?.branchHeads.get(item.ref) : item.ref))?.committed_at;
        if (date) activity.push(date);
      }
      if (nowMs - Math.max(...activity.map(Date.parse)) > config.staleInProgressHours * hour) {
        add("STALE_IN_PROGRESS", "No task update or linked activity occurred within the build SLA.");
      }
    }
    if (task.display_status === "awaiting_review" && task.last_handoff_to_review_at &&
        nowMs - Date.parse(task.last_handoff_to_review_at) > config.reviewSlaHours * hour) {
      add("AWAITING_REVIEW_STALE", "The last handoff to review exceeds the review SLA.");
    }
    if (task.raw_status !== "done" && state?.default_branch && name && name !== state.default_branch &&
        tasks.some((other, otherIndex) => otherIndex !== index && other.raw_status !== "done" &&
          other.repo === task.repo && branchName(other) === name)) {
      add("MULTI_TASK_SAME_BRANCH", "Another open task uses this non-default branch.");
    }
    if (task.raw_status !== "done" && task.superseded_by && tasks.some((other) =>
      other.id.toLowerCase() === task.superseded_by?.toLowerCase() && other.raw_status === "done")) {
      add("SUPERSEDED_NOT_CLOSED", "The explicit superseding task is complete.");
    }
    if (task.display_status === "queued" && nowMs - Date.parse(task.updated_at) > config.staleQueuedDays * 24 * hour) {
      add("STALE_QUEUED", "The task has been idle beyond the queue threshold.");
    }
    if ((task.raw_status === "in_progress") !== (task.claimed_by !== null) ||
        seen.has(id) || sources[index].revision !== task.handoff_log.length) {
      add("DATA_INTEGRITY", "Claim ownership, task ID or revision history is inconsistent.");
    }
    seen.add(id);
  }
  return alerts;
}

export function makeAlert(code: Alert["code"], reason: string, task_id: string | null, repo: string | null, index: number): Alert {
  const [severity, title, suggested_action] = titles[code];
  return { id: code + "-" + index, code, severity, task_id, repo, title, reason,
    muted_by_default: code === "STALE_QUEUED", suggested_action };
}
