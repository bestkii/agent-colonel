import { z } from "zod";
import { UtcTimestampSchema } from "./hub.js";
import { HandoffLogEntrySchema, OwnerRepoSchema, RawTaskStatusSchema } from "./snapshot.js";

const text = z.string().nullable().optional();
const list = z.array(z.string()).default([]);
export const LegacyTaskSchema = z.object({
  id: z.string().min(1),
  revision: z.number().int().safe().nonnegative(),
  status: RawTaskStatusSchema,
  assignee: text,
  claimed_by: text,
  claimed_at: UtcTimestampSchema.nullable().optional(),
  return_to: text,
  title: z.string(),
  goal: z.string().default(""),
  acceptance_criteria: list,
  constraints: list,
  repo: OwnerRepoSchema.nullable().optional(),
  project_slug: text,
  branch: text,
  workspace_path: text,
  pr_number: z.number().int().safe().positive().nullable().optional(),
  commit_sha: text,
  priority: z.enum(["p0", "p1", "p2"]).nullable().optional(),
  labels: list,
  superseded_by: text,
  created_at: UtcTimestampSchema,
  updated_at: UtcTimestampSchema,
  created_by: text,
  handoff_log: z.array(HandoffLogEntrySchema.extend({
    ts: UtcTimestampSchema,
    note: z.string().default(""),
    to_assignee: z.string().nullish().transform((agent) => agent ?? undefined),
    to_status: RawTaskStatusSchema.nullish().transform((status) => status ?? undefined),
  }).passthrough()).default([]),
}).passthrough();

const LegacyRosterAgentSchema = z.object({
  display_name: z.string().min(1).optional(),
  author_name: z.string().min(1).optional(),
  role: z.string().min(1),
}).strip();

export const LegacyRosterSchema = z.object({
  agents: z.record(LegacyRosterAgentSchema),
}).passthrough();

export const LegacyProjectSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1).optional(),
  status: z.enum(["active", "paused", "archived"]).default("active"),
  summary: z.string().default(""),
  repos: z.array(OwnerRepoSchema).default([]),
  repo_url: text,
  tags: list,
  updated_at: UtcTimestampSchema.nullish(),
}).passthrough();
