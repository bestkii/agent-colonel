import type { z } from "zod";
import type { TaskSnapshot } from "../model.js";
import { mentionsTaskId } from "../schema/hub.js";
import type { RepositorySnapshotSchema } from "../schema/snapshot.js";

export type Repository = z.infer<typeof RepositorySnapshotSchema>;
type LinkedArtifact = TaskSnapshot["linked_artifacts"][number];
export type RepoEvidence = {
  snapshot: Repository;
  prBodies: Map<number, string>;
  branchHeads: Map<string, string>;
  reachableCommits: Set<string>;
};

export function linkTask(task: TaskSnapshot, repo: RepoEvidence, upstream = false): LinkedArtifact[] {
  const links: LinkedArtifact[] = [];
  const id = task.id.toLowerCase();
  const note = task.handoff_log.at(-1)?.note ?? "";
  const notePrs = Array.from(note.matchAll(/\bPR\s+#(\d+)\b/gi), ([, number]) => Number(number));
  const noteShas = Array.from(note.matchAll(/\b[a-f0-9]{7,40}\b/gi), ([sha]) => sha);
  for (const pr of repo.snapshot.pull_requests) {
    const explicitNumber = !upstream && pr.number === task.explicit_pr_number;
    const explicitBranch = task.branch?.toLowerCase() === pr.head_branch.toLowerCase();
    const explicitHead = !upstream && task.explicit_commit_sha &&
      pr.head_sha.toLowerCase().startsWith(task.explicit_commit_sha.toLowerCase());
    const title = mentionsTaskId(pr.title, id);
    const branch = mentionsTaskId(pr.head_branch, id);
    const body = mentionsTaskId(repo.prBodies.get(pr.number) ?? "", id);
    const reason = explicitNumber ? "Task PR number" : branch ? "Task ID in PR head branch" :
      title ? "Task ID in PR title" : explicitBranch ? "Task branch" :
      explicitHead ? "Task commit at PR head" : body ? "Task ID in PR body" :
      !upstream && notePrs.includes(pr.number) ? "PR number in latest handoff" : null;
    if (!reason) continue;
    links.push({ kind: "pull_request", repo: pr.repo, ref: String(pr.number), url: pr.url, title_or_message: pr.title,
      state: pr.state, ci_state: pr.ci_state,
      match_confidence: reason === "PR number in latest handoff" ? "inferred" : "explicit", match_reason: reason });
  }
  if (upstream) return links;
  for (const commit of repo.snapshot.latest_commits) {
    const explicit = !!task.explicit_commit_sha && commit.sha.toLowerCase().startsWith(task.explicit_commit_sha.toLowerCase());
    const mentioned = mentionsTaskId(commit.message_headline, id);
    const inNote = noteShas.some((sha) => commit.sha.toLowerCase().startsWith(sha.toLowerCase()));
    if (!(explicit || mentioned || inNote)) continue;
    links.push({ kind: "commit", repo: repo.snapshot.repo, ref: commit.sha, url: commit.url, title_or_message: commit.message_headline,
      state: null, ci_state: null, match_confidence: explicit ? "explicit" : "inferred",
      match_reason: explicit ? "Task commit SHA" : mentioned ? "Task ID in commit message" : "Commit SHA in latest handoff" });
  }
  const branches = new Set([...repo.branchHeads.keys(), ...(repo.snapshot.local_git?.branches.map((item) => item.name) ?? [])]);
  for (const branch of branches) {
    if (branch.toLowerCase() !== task.branch?.toLowerCase() && !mentionsTaskId(branch, id)) continue;
    links.push({ kind: "branch", repo: repo.snapshot.repo, ref: branch,
      url: repo.snapshot.url + "/tree/" + encodeURIComponent(branch), title_or_message: branch,
      state: null, ci_state: null, match_confidence: "explicit",
      match_reason: branch.toLowerCase() === task.branch?.toLowerCase() ? "Task branch" : "Task ID in branch" });
  }
  return links;
}

export function mergeIndicatingLink(artifact: LinkedArtifact) {
  return artifact.kind === "pull_request" && artifact.state === "merged" && [
    "Task PR number", "Task ID in PR head branch", "Task ID in PR title",
  ].includes(artifact.match_reason);
}
