import { AGENT_ID, TASK_ID } from "../schema/hub.js";

export function copyHandoffCommand(taskId: string, agentId: string, revision: number, status: "review" | "blocked" | "done"): string {
  if (!TASK_ID.test(taskId) || !AGENT_ID.test(agentId) || !Number.isSafeInteger(revision) ||
      revision < 1 || !["review", "blocked", "done"].includes(status)) {
    throw new Error("Invalid task ID, agent ID, revision or status.");
  }
  return "brain.py task handoff " + taskId + " --agent " + agentId + " --status " + status +
    ' --note "<NOTE>" --expected-rev ' + revision;
}
