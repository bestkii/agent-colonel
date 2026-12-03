import type { ColonelTask, TaskSnapshot } from "../model.js";
import type { EngineConfig } from "../schema/config.js";

export function deriveTaskStatus(task: ColonelTask, _now: string, _config: EngineConfig) {
  const latest = task.handoff_log.at(-1);
  const handoffIndex = task.handoff_log.findLastIndex(isReviewHandoff);
  const last_handoff_to_review_at = task.handoff_log[handoffIndex]?.ts ?? null;
  const earlierHandoff = handoffIndex >= 0 && handoffIndex < task.handoff_log.length - 1;
  const selfReassign = latest?.action === "reassign" && latest.to_assignee === latest.actor;

  const result = (derivation_rule: number, display_status: TaskSnapshot["display_status"], phase: TaskSnapshot["phase"] = null) =>
    ({ derivation_rule, display_status, phase, last_handoff_to_review_at });

  if (task.raw_status === "done") return result(1, "completed");
  if (task.raw_status === "blocked") return result(2, "blocked");
  if (task.raw_status === "review") return result(3, "awaiting_review");
  if (task.raw_status === "in_progress") {
    const accepted = task.source === "hub" && latest?.action === "accept_review";
    const legacyClaim = task.source === "legacy" && earlierHandoff && latest?.action === "claim" &&
      task.handoff_log.slice(handoffIndex + 1, -1).every((entry) =>
        entry.action === "reassign" && entry.actor === latest.actor && entry.to_assignee === entry.actor
      );
    if (accepted || legacyClaim) return result(4, "in_progress", "reviewing");
    return result(5, "in_progress", "building");
  }
  if (selfReassign && earlierHandoff) return result(6, "awaiting_review", "review_accepted");
  if ((task.source === "hub" && latest?.action === "request_changes") ||
      (task.source === "legacy" && latest?.action === "reassign" && !selfReassign && earlierHandoff)) {
    return result(7, "changes_requested");
  }
  return result(8, "queued");
}

function isReviewHandoff(entry: ColonelTask["handoff_log"][number]) {
  return entry.action === "handoff" && entry.to_status === "review";
}
