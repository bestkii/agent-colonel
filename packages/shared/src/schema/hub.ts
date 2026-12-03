import { z } from "zod";
import { HandoffLogEntrySchema, IsoUtcTimestampSchema, OwnerRepoSchema, ProjectGroupSchema, RawTaskStatusSchema } from "./snapshot.js";

export const TASK_ID = /^T-\d{8}-(?:[0-9]{2}|[a-z0-9]{1,4}-[a-z0-9]{4})$/i;
export const AGENT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
export const COMMIT_SHA = /^[a-f0-9]{7,40}$/i;
export const FULL_COMMIT_SHA = /^[a-f0-9]{40}$/i;

export function mentionsTaskId(text: string, id: string): boolean {
  if (!TASK_ID.test(id)) return false;
  return new RegExp("(?<![a-z0-9])" + id + "(?![a-z0-9])", "i").test(text);
}

export const UtcTimestampSchema = IsoUtcTimestampSchema.refine((stamp) => {
  const instant = Date.parse(stamp);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 19) === stamp.slice(0, 19);
}, "Timestamp must be a valid UTC calendar date and time");

const protocol = z.literal("agent-colonel/1");
const agent = z.string().regex(AGENT_ID);

export const RosterAgentSchema = z.object({
  display_name: z.string().min(1),
  role: z.string().min(1),
}).strict();

export const HubRosterSchema = z.object({
  protocol,
  agents: z.record(agent, RosterAgentSchema),
}).strict();

export const HubProjectSchema = ProjectGroupSchema.extend({
  protocol,
  updated_at: UtcTimestampSchema.nullable(),
}).strict();

export const HubHandoffSchema = HandoffLogEntrySchema.extend({
  ts: UtcTimestampSchema,
  actor: agent,
  to_assignee: agent.optional(),
  action: z.enum([
    "create", "claim", "handoff", "accept_review", "request_changes",
    "reassign", "block", "unblock", "complete",
  ]),
}).strict();

export const HubTaskSchema = z.object({
  protocol,
  id: z.string().regex(TASK_ID),
  revision: z.number().int().safe().positive(),
  status: RawTaskStatusSchema,
  assignee: agent.nullable(),
  claimed_by: agent.nullable(),
  claimed_at: UtcTimestampSchema.nullable(),
  return_to: agent.nullable(),
  title: z.string(),
  goal: z.string(),
  acceptance_criteria: z.array(z.string()),
  constraints: z.array(z.string()),
  repo: OwnerRepoSchema.nullable(),
  project_slug: z.string().min(1).nullable().optional(),
  branch: z.string().min(1).nullable().optional(),
  pr_number: z.number().int().safe().positive().nullable().optional(),
  commit_sha: z.string().regex(COMMIT_SHA).nullable().optional(),
  priority: z.enum(["p0", "p1", "p2"]).nullable().optional(),
  labels: z.array(z.string()).optional(),
  superseded_by: z.string().regex(TASK_ID).nullable().optional(),
  created_at: UtcTimestampSchema,
  updated_at: UtcTimestampSchema,
  created_by: agent.nullable(),
  handoff_log: z.array(HubHandoffSchema).min(1),
}).strict();

export type HubTask = z.infer<typeof HubTaskSchema>;
export type HubAction = z.infer<typeof HubHandoffSchema>["action"];
export type Roster = z.infer<typeof HubRosterSchema>["agents"];
