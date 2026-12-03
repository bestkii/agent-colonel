import { PublicDashboardSnapshotSchema, type DashboardSnapshot } from "../schema/snapshot.js";

const tripwires = [
  /(?<![A-Za-z0-9+.-])[A-Za-z]:[\\/]/,
  /\/(?:Users|home)\//,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  /@brain\.local/i,
  /\b(?:ghp_|github_pat_|gho_|ghu_|ghs_)[A-Za-z0-9_]+/,
];

export function serializePublicSnapshot(snapshot: DashboardSnapshot): string {
  // Parsing rebuilds every nested object from RFC fields, stripping unknown and omitted keys.
  const allowed = PublicDashboardSnapshotSchema.parse(snapshot);
  const encoded = JSON.stringify(allowed, null, 2) + "\n";
  if (tripwires.some((pattern) => pattern.test(encoded))) {
    throw new Error("Public snapshot blocked by the privacy tripwire.");
  }
  return encoded;
}
