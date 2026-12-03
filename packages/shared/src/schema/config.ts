import { z } from "zod";
import { OwnerRepoSchema } from "./snapshot.js";

const sla = z.object({
  staleInProgressHours: z.number().positive().finite().default(24),
  reviewSlaHours: z.number().positive().finite().default(12),
  staleQueuedDays: z.number().positive().finite().default(7),
  exclude_repos: z.array(OwnerRepoSchema).default([]),
});
export type EngineConfig = z.infer<typeof sla>;

export const LocalConfigSchema = sla.extend({
  source: z.object({
    kind: z.enum(["hub_local", "legacy_collab_brain"]),
    path: z.string().min(1),
    hub_repo: OwnerRepoSchema.optional(),
  }).strict(),
  allowed_roots: z.array(z.string().min(1)).default([]),
  workspace_map: z.record(OwnerRepoSchema).default({}),
  repos: z.record(OwnerRepoSchema, z.object({ untracked: z.literal("normal").optional() }).strict()).default({}),
  port: z.number().int().min(1).max(65535).default(4783),
}).strict();

export const SyncConfigSchema = sla.extend({
  hub_path: z.string().min(1).default("."),
  hub_repo: OwnerRepoSchema,
  expected_refresh_seconds: z.number().int().positive().default(1800),
}).strict();

export type LocalConfig = z.infer<typeof LocalConfigSchema>;
export type SyncConfig = z.infer<typeof SyncConfigSchema>;
