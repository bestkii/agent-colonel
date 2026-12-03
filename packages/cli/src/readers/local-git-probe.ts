import type { Repository } from "../../../shared/src/engine/linker.js";
import { limitConcurrency } from "../runtime.js";
import { GitError, runGit, type GitRunner } from "./git.js";

export type LocalGit = NonNullable<Repository["local_git"]>;
export type RemoteAhead = (branch: string, sha: string) => Promise<number | null>;

export function emptyProbe(status: LocalGit["probe_status"] = "not_probed", now: string | null = null): LocalGit {
  return { probe_status: status, probed_at: now, current_branch: null, has_uncommitted_tracked_changes: null,
    unpushed_commits_vs_remote: null, unpushed_basis: "none", branches: [] };
}

const cap = limitConcurrency(3);

export class LocalGitProbe {
  private cold = true;
  private timeouts = 0;
  private nextProbeAt = 0;

  constructor(private readonly path: string, private readonly git: GitRunner = runGit) {}

  probe(now: string, untracked: boolean, githubAhead: RemoteAhead): Promise<LocalGit> {
    return cap(async () => {
      const time = Date.parse(now);
      if (time < this.nextProbeAt) return emptyProbe("backoff", now);
      const timeout = this.cold ? 8000 : 3000;
      this.cold = false;
      try {
        const status = await this.git(this.path, ["-c", "core.untrackedCache=false", "-c", "core.quotepath=false",
          "status", "--porcelain=v2", "--branch", "--untracked-files=" + (untracked ? "normal" : "no"), "-z"], timeout);
        const refs = await this.git(this.path, ["for-each-ref",
          "--format=%(refname:short)%09%(objectname)%09%(committerdate:iso-strict)%09%(upstream:track,nobracket)", "refs/heads"], timeout);
        const state = await parseProbe(status, refs, now, githubAhead);
        this.timeouts = 0;
        this.nextProbeAt = 0;
        return state;
      } catch (error) {
        if (!(error instanceof GitError) || error.kind !== "timeout") {
          this.timeouts = 0;
          return emptyProbe("error", now);
        }
        this.timeouts++;
        if (this.timeouts < 3) return emptyProbe("timeout", now);
        this.nextProbeAt = time + Math.min(600_000, 30_000 * 2 ** (this.timeouts - 3));
        return emptyProbe("backoff", now);
      }
    });
  }
}

async function parseProbe(status: Buffer, refs: Buffer, now: string, githubAhead: RemoteAhead): Promise<LocalGit> {
  const output = status.toString("utf8").split("\0");
  const head = output.find((line) => line.startsWith("# branch.head "))?.slice(14) ?? null;
  const current_branch = head === "(detached)" ? null : head;
  let tracked = false;
  for (let i = 0; i < output.length; i++) {
    if (/^[12u] /.test(output[i])) tracked = true;
    if (output[i].startsWith("2 ")) i++; // Rename records carry a second path after the NUL.
  }
  const branches = refs.toString("utf8").trimEnd().split(/\r?\n/).filter(Boolean).map((line) => {
    const [name, head_sha, date, tracking = ""] = line.split("\t");
    const ahead = /\bahead (\d+)/.exec(tracking)?.[1];
    const committed_at = date && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : null;
    return { name, head_sha, committed_at, ahead_of_remote: ahead ? Number(ahead) : null };
  });
  const branch = branches.find((item) => item.name === current_branch);
  const upstream = /^# branch\.ab \+(\d+) -\d+$/.exec(output.find((line) => line.startsWith("# branch.ab ")) ?? "");
  const remoteAhead = branch ? await githubAhead(branch.name, branch.head_sha).catch(() => null) : null;
  if (branch && (remoteAhead !== null || upstream)) branch.ahead_of_remote = remoteAhead ?? Number(upstream?.[1]);
  return { probe_status: "ok", probed_at: now, current_branch, has_uncommitted_tracked_changes: tracked,
    unpushed_commits_vs_remote: branch?.ahead_of_remote ?? null,
    unpushed_basis: remoteAhead !== null ? "github_api" : branch?.ahead_of_remote != null ? "upstream_last_fetch" : "none",
    branches };
}
