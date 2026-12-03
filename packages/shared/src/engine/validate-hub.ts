import type { HubAction, HubTask } from "../schema/hub.js";
import { timestampNanoseconds } from "../model.js";

type Status = HubTask["status"];
export const HUB_TRANSITIONS: Record<HubAction, { from: readonly (Status | null)[]; to: Status }> = {
  create: { from: [null], to: "todo" },
  claim: { from: ["todo", "review"], to: "in_progress" },
  handoff: { from: ["in_progress"], to: "review" },
  accept_review: { from: ["review"], to: "in_progress" },
  request_changes: { from: ["review", "in_progress"], to: "todo" },
  reassign: { from: ["todo", "review", "blocked"], to: "todo" },
  block: { from: ["todo", "in_progress", "review"], to: "blocked" },
  unblock: { from: ["blocked"], to: "todo" },
  complete: { from: ["in_progress", "review"], to: "done" },
};

export function validateHubTasks(tasks: readonly HubTask[]): string[] {
  const seen = new Set<string>();
  const issues: string[] = [];
  for (const task of tasks) {
    const id = task.id.toLowerCase();
    if (seen.has(id)) issues.push(id + ": duplicate task ID");
    seen.add(id);
    for (const issue of validateHistory(task)) issues.push(id + ": " + issue);
  }
  return issues;
}

function validateHistory(task: HubTask): string[] {
  const issues: string[] = [];
  let status: Status | null = null;
  let lastTimestamp: bigint | undefined;
  let claimant: string | null = null;
  for (const [index, entry] of task.handoff_log.entries()) {
    const next = HUB_TRANSITIONS[entry.action];
    const timestamp = timestampNanoseconds(entry.ts);
    if (!next.from.includes(status)) issues.push("illegal " + entry.action + " at entry " + (index + 1));
    if (lastTimestamp !== undefined && timestamp < lastTimestamp) issues.push("handoff timestamps are out of order");
    if (entry.to_status && entry.to_status !== next.to) issues.push("handoff target status disagrees with action");
    if (entry.action === "handoff" && entry.to_status !== "review") issues.push("handoff must specify review status");
    if (["handoff", "reassign", "request_changes"].includes(entry.action) && !entry.to_assignee) {
      issues.push(entry.action + " requires a recipient");
    }
    if (entry.action === "block" && !entry.note.trim()) issues.push("block requires a note");
    status = next.to;
    claimant = status === "in_progress" ? entry.actor : null;
    lastTimestamp = timestamp;
  }
  if (task.revision !== task.handoff_log.length) issues.push("revision sequence has a gap");
  if (task.status !== status) issues.push("current status disagrees with history");
  if (task.claimed_by !== claimant || (task.status === "in_progress") !== (task.claimed_by !== null)) {
    issues.push("current claimant disagrees with history");
  }
  const latest = task.handoff_log.at(-1);
  const assignee = claimant ?? latest?.to_assignee;
  if (assignee !== undefined && assignee !== task.assignee) issues.push("current assignee disagrees with history");
  if (latest?.action === "claim" && task.claimed_at === null) issues.push("claim requires claimed_at");
  return issues;
}
