import { cp, realpath, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { normalize } from "node:path";

const dist = new URL("../dist/", import.meta.url);
const target = new URL("web/", dist);
const distPath = normalize(fileURLToPath(dist)).replace(/[\\/]$/, "");
if (await realpath(dist) !== distPath) throw new Error("Build directory must resolve inside the repository.");
await rm(target, { recursive: true, force: true });
await cp(new URL("../apps/web/dist/", import.meta.url), target, { recursive: true });
