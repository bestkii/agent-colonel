import { promises as fs } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { errorCode } from "../runtime.js";

const templates = fileURLToPath(new URL("../../../../templates/", import.meta.url));
const files = [
  ["protocol/AGENTS.md", "AGENTS.md"],
  ["protocol/CLAUDE.md", "CLAUDE.md"],
  ["protocol/antigravity-rules.md", ".agent/rules/agent-colonel.md"],
  ["protocol/cursor.mdc", ".cursor/rules/agent-colonel.mdc"],
  ["protocol/TRANSITIONS.md", "TRANSITIONS.md"],
  ["hub-repo/README.md", "README.md"],
  ["hub-repo/roster.json", "roster.json"],
  ["hub-repo/projects/example.json", "projects/example.json"],
  ["hub-repo/tasks/example.json", "tasks/example.json"],
  ["github-actions/validate-hub.yml", ".github/workflows/validate-hub.yml"],
  ["github-actions/sync-snapshot.yml", ".github/workflows/sync-snapshot.yml"],
];

export async function init(root: string, dryRun: boolean, print: (line: string) => void = console.log) {
  for (const [source, target] of files) {
    const destination = resolve(root, target);
    if (await inspectPath(destination, root)) continue;
    const data = await fs.readFile(resolve(templates, source), "utf8");
    if (dryRun) {
      const lines = data.trimEnd().split("\n");
      print(["--- /dev/null", "+++ b/" + target, "@@ -0,0 +1," + lines.length + " @@",
        ...lines.map((line) => "+" + line)].join("\n"));
      continue;
    }
    await fs.mkdir(dirname(destination), { recursive: true });
    if (await inspectPath(destination, root)) continue;
    try {
      await fs.writeFile(destination, data, { flag: "wx" });
      print("Created " + target);
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
  }
}

async function inspectPath(destination: string, root: string): Promise<boolean> {
  let path = destination;
  for (;;) {
    const entry = await fs.lstat(path).catch((error: unknown) => {
      if (errorCode(error) === "ENOENT") return null;
      throw error;
    });
    if (path === destination && entry) return true;
    if (entry && (!entry.isDirectory() || entry.isSymbolicLink())) throw new Error("Scaffold parent must be a real directory.");
    if (path === root || dirname(path) === path) return false;
    path = dirname(path);
  }
}
