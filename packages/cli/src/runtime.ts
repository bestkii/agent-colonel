import { promises as fs } from "node:fs";
import { dirname, resolve } from "node:path";
import type { SnapshotError } from "../../shared/src/model.js";

export function diagnostic(code: SnapshotError["code"], scope: string, message: string, observed_at: string,
  severity: SnapshotError["severity"] = "warning"): SnapshotError {
  return { code, severity, scope, message, observed_at };
}

export async function readJson(path: string): Promise<unknown> {
  const input = await fs.readFile(path);
  try {
    return JSON.parse(decodeUtf8(input));
  } catch {
    throw new Error("File does not contain valid UTF-8 JSON.");
  }
}

export function decodeUtf8(input: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(input);
}

export function relativeToConfig(configPath: string, path: string) {
  return resolve(dirname(configPath), path);
}

export function errorCode(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") return error.code;
}

export function limitConcurrency(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (active < max) active++;
    else await new Promise<void>((resume) => queue.push(resume));
    try {
      return await work();
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}

export function dateNow() {
  return new Date().toISOString();
}
