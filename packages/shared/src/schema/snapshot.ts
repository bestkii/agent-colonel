import { z } from "zod";

export const SNAPSHOT_SCHEMA_VERSION = 1 as const;

export const IsoUtcTimestampSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/,
    "Timestamp must be ISO-8601 UTC ending in 'Z'"
  );

export const OwnerRepoSchema = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "Must be owner/repo format");

export const SafeHttpUrlSchema = z
  .string()
  .url()
  .refine(
    (u) => u.startsWith("https://") || u.startsWith("http://"),
    "Only http:// and https:// URLs are permitted"
  );

export const RawTaskStatusSchema = z.enum([
  "todo",
  "in_progress",
  "review",
  "blocked",
  "done",
]);

export const DisplayStatusSchema = z.enum([
  "queued",
  "in_progress",
  "awaiting_review",
  "changes_requested",
  "blocked",
  "completed",
]);

export const TaskPhaseSchema = z.enum([
  "building",
  "reviewing",
  "review_accepted",
]);

export const CiStateSchema = z.enum([
  "passing",
  "failing",
  "pending",
  "neutral",
  "unknown",
]);

export const AlertSeveritySchema = z.enum(["high", "medium", "info"]);

export const AlertCodeSchema = z.enum([
  "PR_MERGED_TASK_OPEN",
  "CI_FAILING_ON_REVIEW",
  "LOCAL_UNPUSHED_WORK",
  "STALE_IN_PROGRESS",
  "AWAITING_REVIEW_STALE",
  "MULTI_TASK_SAME_BRANCH",
  "SUPERSEDED_NOT_CLOSED",
  "STALE_QUEUED",
  "DATA_INTEGRITY",
]);

export const SnapshotErrorSchema = z.object({
  code: z.enum([
    "MALFORMED_FILE",
    "SCHEMA_VALIDATION",
    "UNMAPPED_TASK",
    "PATH_NOT_ALLOWLISTED",
    "NON_GITHUB_REMOTE",
    "GIT_PROBE_TIMEOUT",
    "GIT_PROBE_ERROR",
    "GITHUB_RATE_LIMITED",
    "GITHUB_PERMISSION_DENIED",
    "GITHUB_FETCH_ERROR",
    "PRIVACY_EXCLUDED",
  ]),
  severity: z.enum(["error", "warning", "info"]),
  scope: z.string(),
  message: z.string(),
  observed_at: IsoUtcTimestampSchema,
});

export const AgentEntrySchema = z.object({
  id: z.string().min(1),
  display_name: z.string().min(1),
  role: z.string().min(1),
  active_task_ids: z.array(z.string()),
  review_queue_task_ids: z.array(z.string()),
  changes_requested_task_ids: z.array(z.string()),
  queued_task_ids: z.array(z.string()),
  /** Derived strictly via linked task activity, never commit author identity */
  last_task_activity_at: IsoUtcTimestampSchema.nullable(),
});

export const ProjectGroupSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  status: z.enum(["active", "paused", "archived"]),
  summary: z.string(),
  repos: z.array(OwnerRepoSchema),
  tags: z.array(z.string()),
  updated_at: IsoUtcTimestampSchema.nullable(),
});

export const PullRequestSummarySchema = z.object({
  number: z.number().int().positive(),
  repo: OwnerRepoSchema,
  title: z.string(),
  state: z.enum(["open", "closed", "merged"]),
  is_draft: z.boolean(),
  url: SafeHttpUrlSchema,
  head_branch: z.string(),
  head_sha: z.string().min(7),
  base_branch: z.string(),
  updated_at: IsoUtcTimestampSchema,
  merged_at: IsoUtcTimestampSchema.nullable(),
  ci_state: CiStateSchema,
  ci_summary: z.string().nullable(),
});

export const CommitSummarySchema = z.object({
  sha: z.string().min(7),
  short_sha: z.string().min(7),
  message_headline: z.string(),
  committed_at: IsoUtcTimestampSchema,
  url: SafeHttpUrlSchema,
  branch: z.string().nullable(),
});

export const LocalGitStateSchema = z.object({
  probe_status: z.enum(["ok", "timeout", "backoff", "error", "not_probed"]),
  probed_at: IsoUtcTimestampSchema.nullable(),
  current_branch: z.string().nullable(),
  has_uncommitted_tracked_changes: z.boolean().nullable(),
  unpushed_commits_vs_remote: z.number().int().nonnegative().nullable(),
  unpushed_basis: z.enum(["github_api", "upstream_last_fetch", "none"]),
  branches: z.array(
    z.object({
      name: z.string(),
      head_sha: z.string(),
      committed_at: IsoUtcTimestampSchema.nullable(),
      ahead_of_remote: z.number().int().nonnegative().nullable(),
    })
  ),
});

export const RepositorySnapshotSchema = z.object({
  repo: OwnerRepoSchema,
  url: SafeHttpUrlSchema,
  visibility: z.enum(["public", "private", "internal", "unknown"]),
  default_branch: z.string(),
  project_slug: z.string().nullable(),
  fork_suspected: z.boolean(),
  upstream_repo: OwnerRepoSchema.nullable(),
  fetched_at: IsoUtcTimestampSchema.nullable(),
  rate_limited: z.boolean(),
  rate_limit_reset_at: IsoUtcTimestampSchema.nullable(),
  fetch_error: z.string().nullable(),
  default_branch_ci: CiStateSchema,
  latest_commits: z.array(CommitSummarySchema),
  pull_requests: z.array(PullRequestSummarySchema),
  /** Strictly omitted in PublicDashboardSnapshotSchema */
  local_git: LocalGitStateSchema.nullable().optional(),
});

export const HandoffLogEntrySchema = z.object({
  ts: IsoUtcTimestampSchema,
  actor: z.string().min(1),
  action: z.string().min(1),
  to_status: RawTaskStatusSchema.optional(),
  to_assignee: z.string().optional(),
  note: z.string(),
});

export const LinkedGitHubArtifactSchema = z.object({
  kind: z.enum(["pull_request", "commit", "branch"]),
  repo: OwnerRepoSchema,
  ref: z.string(),
  url: SafeHttpUrlSchema,
  title_or_message: z.string(),
  state: z.string().nullable(),
  ci_state: CiStateSchema.nullable(),
  match_confidence: z.enum(["explicit", "inferred"]),
  match_reason: z.string(),
});

export const TaskSnapshotSchema = z.object({
  id: z.string().min(1),
  revision: z.number().int().nonnegative(),
  raw_status: RawTaskStatusSchema,
  display_status: DisplayStatusSchema,
  phase: TaskPhaseSchema.nullable(),
  derivation_rule: z.number().int().min(1).max(8),
  assignee: z.string().nullable(),
  claimed_by: z.string().nullable(),
  claimed_at: IsoUtcTimestampSchema.nullable(),
  return_to: z.string().nullable(),
  title: z.string(),
  goal: z.string(),
  acceptance_criteria: z.array(z.string()),
  constraints: z.array(z.string()),
  priority: z.enum(["p0", "p1", "p2"]).nullable(),
  labels: z.array(z.string()),
  superseded_by: z.string().nullable(),
  /** Primary grouping unit */
  repo: OwnerRepoSchema.nullable(),
  repo_source: z.enum(["explicit", "workspace_map", "git_remote", "unassigned"]),
  unassigned_reason: z
    .enum([
      "no_repo_or_workspace",
      "path_not_allowlisted",
      "non_github_remote",
      "git_remote_missing",
    ])
    .nullable(),
  project_slug: z.string().nullable(),
  branch: z.string().nullable(),
  explicit_pr_number: z.number().int().positive().nullable(),
  explicit_commit_sha: z.string().nullable(),
  created_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
  created_by: z.string().nullable(),
  last_handoff_to_review_at: IsoUtcTimestampSchema.nullable(),
  handoff_log: z.array(HandoffLogEntrySchema),
  linked_artifacts: z.array(LinkedGitHubArtifactSchema),
  alert_ids: z.array(z.string()),
  /** Local-mode-only fields; strictly forbidden in PublicDashboardSnapshotSchema */
  local_workspace_label: z.string().nullable().optional(),
});

export const DriftAlertSchema = z.object({
  id: z.string().min(1),
  code: AlertCodeSchema,
  severity: AlertSeveritySchema,
  task_id: z.string().nullable(),
  repo: OwnerRepoSchema.nullable(),
  title: z.string(),
  reason: z.string(),
  muted_by_default: z.boolean(),
  suggested_action: z.string(),
});

export const ActivityEventSchema = z.object({
  id: z.string().min(1),
  ts: IsoUtcTimestampSchema,
  kind: z.enum(["handoff", "pr_merged", "pr_opened", "commit"]),
  repo: OwnerRepoSchema.nullable(),
  task_id: z.string().nullable(),
  actor: z.string().nullable(),
  summary: z.string(),
  url: SafeHttpUrlSchema.nullable(),
});

export const SnapshotSourceSchema = z.object({
  kind: z.enum(["hub_local", "hub_github", "legacy_collab_brain", "demo"]),
  commit: z.string().nullable(),
  hub_repo: OwnerRepoSchema.nullable(),
});

export const DashboardSnapshotSchema = z.object({
  snapshot_schema_version: z.literal(SNAPSHOT_SCHEMA_VERSION),
  mode: z.enum(["local", "public_static"]),
  generated_at: IsoUtcTimestampSchema,
  expected_refresh_seconds: z.number().int().positive(),
  source: SnapshotSourceSchema,
  agents: z.array(AgentEntrySchema),
  projects: z.array(ProjectGroupSchema),
  repositories: z.array(RepositorySnapshotSchema),
  tasks: z.array(TaskSnapshotSchema),
  alerts: z.array(DriftAlertSchema),
  activity: z.array(ActivityEventSchema),
  errors: z.array(SnapshotErrorSchema),
});

/**
 * Strict Public Allowlist Schema enforced by `colonel sync`.
 * Omits all local-only fields and requires `visibility: "public"` on every repo.
 */
export const PublicRepositorySnapshotSchema = RepositorySnapshotSchema.omit({
  local_git: true,
}).extend({
  visibility: z.literal("public"),
});

export const PublicTaskSnapshotSchema = TaskSnapshotSchema.omit({
  local_workspace_label: true,
}).extend({
  repo_source: z.enum(["explicit", "unassigned"]),
});

export const PublicDashboardSnapshotSchema = DashboardSnapshotSchema.extend({
  mode: z.literal("public_static"),
  source: SnapshotSourceSchema.extend({
    kind: z.enum(["hub_github", "demo"]),
  }),
  repositories: z.array(PublicRepositorySnapshotSchema),
  tasks: z.array(PublicTaskSnapshotSchema),
});

export type DashboardSnapshot = z.infer<typeof DashboardSnapshotSchema>;
export type PublicDashboardSnapshot = z.infer<typeof PublicDashboardSnapshotSchema>;
