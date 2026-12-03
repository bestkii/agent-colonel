import { HubProjectSchema, HubRosterSchema, HubTaskSchema } from "../schema/hub.js";
import { normalizeTask, type Store, type StoreDocument } from "../model.js";

export class HubStateAdapter {
  parse(documents: readonly StoreDocument[], now: string): Store {
    const store: Store & Required<Pick<Store, "hubTasks">> = { agents: {}, projects: [], tasks: [], errors: [], hubTasks: [] };
    for (const { path, json } of documents) {
      if (path === "roster.json") {
        const result = HubRosterSchema.safeParse(json);
        if (result.success) { store.agents = result.data.agents; continue; }
      } else if (path.startsWith("projects/")) {
        const result = HubProjectSchema.safeParse(json);
        if (result.success) {
          const { slug, name, status, summary, repos, tags, updated_at } = result.data;
          store.projects.push({ slug, name, status, summary, repos: repos.map((repo) => repo.toLowerCase()), tags, updated_at });
          continue;
        }
      } else {
        const result = HubTaskSchema.safeParse(json);
        if (result.success) {
          store.hubTasks.push(result.data);
          store.tasks.push(normalizeTask(result.data, "hub"));
          continue;
        }
      }
      store.errors.push({ code: "SCHEMA_VALIDATION", severity: "error", scope: path,
        message: "Document does not match the Hub protocol.", observed_at: now });
    }
    return store;
  }
}
