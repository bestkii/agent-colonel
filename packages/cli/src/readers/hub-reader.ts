import { promises as fs, constants } from "node:fs";
import { join } from "node:path";
import { HubStateAdapter } from "../../../shared/src/adapters/hub-adapter.js";
import type { SnapshotError, StoreDocument } from "../../../shared/src/model.js";
import { diagnostic, errorCode, readJson } from "../runtime.js";

type HubRead = { documents: StoreDocument[]; errors: SnapshotError[] };

async function listJson(root: string, dir: string, strict: boolean): Promise<string[]> {
  const location = join(root, dir);
  try {
    const info = await fs.lstat(location);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Expected a real Hub directory.");
    const children = await fs.readdir(location);
    return children.filter((name) => name.endsWith(".json")).sort().map((name) => dir + "/" + name);
  } catch (error) {
    if (!strict && errorCode(error) === "ENOENT") return [];
    throw error;
  }
}

async function regularJson(path: string) {
  const info = await fs.lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("Expected a regular Hub file.");
  return readJson(path);
}

const legacyFields = (json: unknown) => json !== null && typeof json === "object" && Object.hasOwn(json, "applied_ops");

export async function readHub(root: string, now: string, publicMode = false) {
  const loaded: HubRead = { documents: [], errors: [] };
  const dirs = ["projects", "tasks"];
  if (publicMode) {
    for (const path of [join(root, ".state", ".brain.lock")]) {
      const found = await fs.lstat(path).then(() => true, (error: unknown) => {
        if (errorCode(error) === "ENOENT") return false;
        throw error;
      });
      if (found) throw new Error("Public sync refuses a legacy task store.");
    }
    const legacyTasks = await listJson(root, "data/tasks", false);
    for (const relative of legacyTasks) {
      const json = await regularJson(join(root, relative));
      if (legacyFields(json)) throw new Error("Public sync refuses legacy task metadata.");
    }
  }

  const paths = ["roster.json"];
  for (const dir of dirs) {
    try {
      paths.push(...await listJson(root, dir, true));
    } catch {
      loaded.errors.push(diagnostic("MALFORMED_FILE", dir, "Hub directory could not be read.", now, "error"));
    }
  }
  for (const path of paths) {
    let json: unknown;
    try {
      json = await regularJson(join(root, path));
    } catch {
      loaded.errors.push(diagnostic("MALFORMED_FILE", path, "Hub document could not be read as UTF-8 JSON.", now, "error"));
      continue;
    }
    if (publicMode && path.startsWith("tasks/") && legacyFields(json)) {
      throw new Error("Public sync refuses legacy task metadata.");
    }
    loaded.documents.push({ path, json });
  }
  const store = new HubStateAdapter().parse(loaded.documents, now);
  store.errors.unshift(...loaded.errors);
  return store;
}

export async function isReadableFile(path: string) {
  try {
    await fs.access(path, constants.R_OK);
    return true;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }
}
