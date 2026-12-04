import { translate, type Language } from "./i18n.js";
import type { DashboardSnapshot } from "../../../packages/shared/src/schema/snapshot.js";

export type Task = DashboardSnapshot["tasks"][number];
export type Alert = DashboardSnapshot["alerts"][number];
export type Repository = DashboardSnapshot["repositories"][number];
export type Activity = DashboardSnapshot["activity"][number];

export const taskLabels = {
  queued: "Queued", in_progress: "In progress", awaiting_review: "Awaiting review",
  changes_requested: "Changes requested", completed: "Completed", blocked: "Blocked",
  building: "Building", reviewing: "Reviewing", review_accepted: "Review accepted",
} as const;

export const taskState = (task: Task) => task.phase ?? task.display_status;

export const activityLabels = {
  handoff: "Task update", commit: "Commit", pr_opened: "Pull request", pr_merged: "Merged pull request",
} as const satisfies Record<Activity["kind"], string>;

export const ruleText = [
  "The task was completed.",
  "The task is blocked.",
  "The builder handed off the task and review is pending.",
  "The reviewer accepted or claimed the task and is reviewing it.",
  "The assignee is actively building the task.",
  "The legacy reviewer accepted the handoff by assigning the task to themselves.",
  "The reviewer requested changes and returned the task to a builder.",
  "The task is queued and has no active claim.",
] as const;

export function formatAge(iso: string, now: number, lang: Language = "en"): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(seconds)) return translate(lang, "No timestamp");
  if (seconds < 60) return translate(lang, "{n}s ago", { n: seconds });
  if (seconds < 3600) return translate(lang, "{n}m ago", { n: Math.floor(seconds / 60) });
  if (seconds < 86400) return translate(lang, "{n}h ago", { n: Math.floor(seconds / 3600) });
  return translate(lang, "{n}d ago", { n: Math.floor(seconds / 86400) });
}

const dates = Object.fromEntries(["en", "zh"].map((locale) => [locale,
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })]));

export function formatTime(iso: string, lang: Language = "en"): string {
  const stamp = Date.parse(iso);
  return Number.isFinite(stamp) ? dates[lang]!.format(stamp) + " UTC" : iso;
}

export function humanize(value: string): string {
  return value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());
}
