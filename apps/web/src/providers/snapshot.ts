import { DashboardSnapshotSchema, PublicDashboardSnapshotSchema,
  type DashboardSnapshot } from "../../../../packages/shared/src/schema/snapshot.js";

export interface SnapshotProvider {
  readonly mode: "local" | "public_static";
  load(signal: AbortSignal): Promise<DashboardSnapshot>;
}

export class LocalApiProvider implements SnapshotProvider {
  readonly mode = "local";

  async load(signal: AbortSignal) {
    const response = await fetch("/api/snapshot", {
      credentials: "same-origin", cache: "no-store", redirect: "error", signal,
    });
    if (response.status === 401) throw new Error("Open the launch URL printed by colonel serve to start a session.");
    if (!response.ok) throw new Error("The local snapshot could not be loaded.");
    const parsed = DashboardSnapshotSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success || parsed.data.mode !== this.mode) throw new Error("The local snapshot failed validation.");
    return parsed.data;
  }
}

export class StaticJsonProvider implements SnapshotProvider {
  readonly mode = "public_static";

  async load(signal: AbortSignal) {
    const response = await fetch("./snapshot.json", { credentials: "omit", cache: "no-cache", redirect: "error", signal });
    if (!response.ok) throw new Error("The public snapshot could not be loaded.");
    const parsed = PublicDashboardSnapshotSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new Error("The public snapshot failed validation.");
    return parsed.data;
  }
}
