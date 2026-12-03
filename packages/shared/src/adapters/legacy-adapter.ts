import { LegacyProjectSchema, LegacyRosterSchema, LegacyTaskSchema } from "../schema/legacy.js";
import { githubRepo, normalizeTask, type Store, type StoreDocument } from "../model.js";

export class LegacyBrainAdapter {
  parse(documents: readonly StoreDocument[], now: string): Store {
    const store: Store = { agents: {}, projects: [], tasks: [], errors: [] };
    for (const { path, json } of documents) {
      const name = path.replace(/^data\//, "");
      if (name === "roster.json") {
        const result = LegacyRosterSchema.safeParse(json);
        if (result.success) {
          store.agents = Object.fromEntries(Object.entries(result.data.agents).map(([id, entry]) => [
            id, { display_name: entry.display_name ?? entry.author_name ?? id, role: entry.role },
          ]));
          continue;
        }
      } else if (name.startsWith("projects/")) {
        const result = LegacyProjectSchema.safeParse(json);
        if (result.success) {
          const { slug, name, status, summary, repo_url, repos, tags, updated_at } = result.data;
          const repo = repo_url && githubRepo(repo_url);
          store.projects.push({ slug, name: name ?? slug, status, summary,
            repos: [...new Set([...(repo ? [repo] : []), ...repos.map((item) => item.toLowerCase())])],
            tags, updated_at: updated_at ?? null });
          continue;
        }
      } else {
        const result = LegacyTaskSchema.safeParse(json);
        if (result.success) { store.tasks.push(normalizeTask(result.data, "legacy")); continue; }
      }
      store.errors.push({ code: "SCHEMA_VALIDATION", severity: "error", scope: path,
        message: "Document does not match the supported legacy fields.", observed_at: now });
    }
    return store;
  }
}
