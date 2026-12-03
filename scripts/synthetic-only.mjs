import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const files = [...new Set(execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8" }).split("\0").filter(Boolean))];
const checks = [
  /@brain\.local/i,
  /(?:[a-z]:[\\/](?:users|documents and settings)[\\/]|\/(?:Users|home)\/[^/\s]+\/)/i,
  /\bT-20\d{6}-(?:\d{2}|[a-z0-9]{1,4}-[a-z0-9]{4})\b/gi,
  /\b(?:ghp_|github_pat_|gho_|ghu_|ghs_)[A-Za-z0-9_]+/,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gi,
];

let failed = false;
for (const path of files) {
  const source = readFileSync(path, "utf8");
  if (checks.some((pattern, i) => {
    const full = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
    return [...source.matchAll(full)].some(([match]) =>
      i === 2 ? !match.toUpperCase().startsWith("T-2099") :
        i === 4 ? match !== "git@github.com" && !match.endsWith("@example.invalid") : true);
  })) {
    console.error("Potential private identifier in " + path);
    failed = true;
  }
}
if (failed) process.exitCode = 1;
else console.log("Synthetic-only source guard passed.");
