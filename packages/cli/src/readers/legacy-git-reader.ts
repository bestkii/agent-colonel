import { LegacyBrainAdapter } from "../../../shared/src/adapters/legacy-adapter.js";
import type { SnapshotError, Store, StoreDocument } from "../../../shared/src/model.js";
import { decodeUtf8, diagnostic } from "../runtime.js";
import { runGit, type GitRunner } from "./git.js";

export class LegacyGitReader {
  private cached?: { commit: string; store: Store };

  constructor(private readonly root: string, private readonly git: GitRunner = runGit) {}

  async read(now: string) {
    const commit = (await this.git(this.root, ["rev-parse", "--verify", "HEAD"], 3000)).toString("ascii").trim();
    if (!/^[a-f0-9]{40,64}$/.test(commit)) throw new Error("Invalid task-store HEAD.");
    if (this.cached?.commit === commit) return this.cached;

    // Pin both commands to the resolved HEAD so they see the same tree if HEAD moves.
    const listing = await this.git(this.root, ["ls-tree", "-r", "--name-only", "-z", commit], 3000);
    const paths = decodeUtf8(listing).split("\0").filter((path) =>
      /^(?:data\/)?(?:roster\.json|(?:tasks|projects)\/[^/]+\.json)$/.test(path));
    const documents: StoreDocument[] = [];
    const errors: SnapshotError[] = [];
    if (paths.length) {
      const input = Buffer.from(paths.map((path) => commit + ":" + path + "\0").join(""));
      const batch = await this.git(this.root, ["cat-file", "--batch", "-Z"], 8000, input);
      readBatch(batch, paths, documents, errors, now);
    }
    const store = new LegacyBrainAdapter().parse(documents, now);
    store.errors.unshift(...errors);
    this.cached = { commit, store };
    return this.cached;
  }
}

function readBatch(batch: Buffer, paths: string[], documents: StoreDocument[], errors: SnapshotError[], now: string) {
  let cursor = 0;
  for (const path of paths) {
    const headerEnd = batch.indexOf(0, cursor);
    const record = headerEnd >= 0 && /^([a-f0-9]+) (\w+) (\d+)$/.exec(batch.toString("ascii", cursor, headerEnd));
    if (!record) {
      errors.push(diagnostic("MALFORMED_FILE", path, "Committed object could not be read.", now, "error"));
      if (headerEnd >= 0) cursor = headerEnd + 1;
      continue;
    }
    const start = headerEnd + 1;
    const end = start + Number(record[3]);
    cursor = end + 1;
    try {
      if (record[2] !== "blob" || batch[end] !== 0) throw new Error("Invalid committed blob.");
      documents.push({ path, json: JSON.parse(decodeUtf8(batch.subarray(start, end))) });
    } catch {
      errors.push(diagnostic("MALFORMED_FILE", path, "Committed document is not valid UTF-8 JSON.", now, "error"));
    }
  }
}
