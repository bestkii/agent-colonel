import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { serve } from "../../../dist/cli/src/commands/serve.js";
import { sync } from "../../../dist/cli/src/commands/sync.js";
import { runGit } from "../../../dist/cli/src/readers/git.js";
import { LegacyBrainAdapter } from "../../../dist/shared/src/adapters/legacy-adapter.js";
import { cli, commitFixture, demo, fingerprint, getSnapshot, git, hubFixture, legacyFixture,
  local, publicConfig, put, rest, sample, session, silent, temporary } from "./harness.mjs";

test("M1 full refresh leaves synthetic collab-brain clone and public Hub byte-identical", async (t) => {
  const root = await temporary(t);
  const upstream = join(root, "legacy-origin");
  const clone = join(root, "fixture-collab-brain");
  const hub = join(root, "fixture-hub");
  await legacyFixture(upstream, { workspace_path: clone });
  git(root, "clone", "--quiet", upstream, clone);
  await hubFixture(hub);
  await put(hub, ".state/checkpoint", "Synthetic Hub state");
  await commitFixture(hub);
  const legacyBefore = await fingerprint(clone);
  const hubBefore = await fingerprint(hub);
  const runtime = await serve(local(clone, { source: { kind: "legacy_collab_brain", path: clone }, allowed_roots: [clone] }),
    { client: rest(), print: silent });
  t.after(() => runtime.close());
  await runtime.ready;
  await runtime.refresh();
  const snapshot = await getSnapshot(runtime, await session(runtime));
  assert.equal(snapshot.tasks.length, 1);
  assert.equal(snapshot.source.commit, legacyBefore.head.trim());
  assert.equal(snapshot.repositories[0].local_git.probe_status, "ok");
  await assert.rejects(sync(publicConfig(clone), { client: rest(), output: join(root, "blocked.json"), print: silent }), /legacy/);

  const localHub = await serve(local(hub), { client: rest(), print: silent });
  t.after(() => localHub.close());
  await localHub.ready;
  assert.equal((await getSnapshot(localHub, await session(localHub))).tasks.length, 1);
  const output = join(root, "public.json");
  await sync(publicConfig(hub), { client: rest(), output, print: silent });
  assert.equal(JSON.parse(await fs.readFile(output, "utf8")).mode, "public_static");
  assert.deepEqual(await fingerprint(clone), legacyBefore);
  assert.deepEqual(await fingerprint(hub), hubBefore);
  await assert.rejects(fs.access(join(root, "blocked.json")));
});

test("M2 validate CLI enforces the frozen table, schema, uniqueness and UTC", async (t) => {
  const root = await hubFixture(await temporary(t));
  const goodLog = [
    ["create", "builder"], ["claim", "builder"], ["handoff", "builder", "reviewer", "review"],
    ["accept_review", "reviewer"], ["request_changes", "reviewer", "builder"], ["block", "builder"],
    ["unblock", "builder"], ["reassign", "builder", "builder"], ["claim", "builder"], ["complete", "builder"],
  ].map(([action, actor, to_assignee, to_status], i) => ({
    action, actor, to_assignee, to_status, ts: "2099-01-01T00:00:00." + String(i).padStart(9, "0") + "Z", note: "Synthetic evidence.",
  }));
  const good = sample({ status: "done", revision: goodLog.length, handoff_log: goodLog });
  const file = "tasks/example.json";
  await put(root, file, good);
  assert.equal(cli(["validate", root]).status, 0);

  for (const invalid of [
    { handoff_log: [goodLog[0], goodLog[3], ...goodLog.slice(2)] }, { hidden: true },
    { created_at: "2099-01-01T01:00:00+01:00" }, { updated_at: "2099-02-30T00:00:00Z" },
    { revision: 11 }, { claimed_by: "builder" },
    { handoff_log: goodLog.map((entry, i) => i === 2 ? { ...entry, to_assignee: undefined } : entry) },
    { handoff_log: goodLog.map((entry, i) => i === 2 ? { ...entry, ts: goodLog[0].ts } : entry) },
    { handoff_log: goodLog.map((entry) => entry.action === "block" ? { ...entry, note: " " } : entry) },
  ]) {
    await put(root, file, { ...good, ...invalid });
    assert.equal(cli(["validate", root]).status, 1, JSON.stringify(invalid));
  }
  await put(root, file, good);
  await put(root, "tasks/duplicate.json", { ...good, id: good.id.toLowerCase() });
  const result = cli(["validate", root]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /duplicate task ID/);
});

test("M3 legacy serve pins committed HEAD, isolates metadata and caches through worktree edits", async (t) => {
  const root = await temporary(t);
  await legacyFixture(root);
  const commands = [];
  const runtime = await serve(local(root, { source: { kind: "legacy_collab_brain", path: root } }), {
    client: rest(), print: silent,
    git: async (path, args, timeout, input) => { commands.push(args); return runGit(path, args, timeout, input); },
  });
  t.after(() => runtime.close());
  await runtime.ready;
  const cookie = await session(runtime);
  const first = await getSnapshot(runtime, cookie);
  assert.equal(first.agents[0].display_name, "Demo Builder");
  await put(root, "data/tasks/example.json", sample({ title: "Uncommitted synthetic edit" }));
  await runtime.refresh();
  const stale = await getSnapshot(runtime, cookie);
  assert.equal(stale.tasks[0].title, first.tasks[0].title);
  assert.equal(stale.source.commit, first.source.commit);
  assert.equal(commands.filter(([cmd]) => cmd === "ls-tree").length, 1);
  assert.equal(commands.filter(([cmd, arg]) => cmd === "cat-file" && arg === "--batch").length, 1);
  assert.doesNotMatch(JSON.stringify(first), /author_email|request_fingerprint|fixture-fingerprint|workspace_path/);
  git(root, "add", ".");
  git(root, "commit", "-m", "Advance synthetic HEAD");
  await runtime.refresh();
  const revised = await getSnapshot(runtime, cookie);
  assert.equal(revised.tasks[0].title, "Uncommitted synthetic edit");
  assert.notEqual(revised.source.commit, first.source.commit);
});

test("Legacy roster accepts author names, prefers display names and drops unrelated fields", () => {
  const { agents, errors } = new LegacyBrainAdapter().parse([{ path: "data/roster.json", json: { agents: {
    builder: { author_name: "Demo Builder", author_email: "fixture@example.invalid", role: "Builder" },
    reviewer: { display_name: "Demo Reviewer", role: "Reviewer", extra: true },
    both: { display_name: "Preferred", author_name: "Alternate", role: "Builder" },
    unnamed: { role: "Builder" },
  } } }], "2099-01-01T00:00:00Z");
  assert.deepEqual(errors, []);
  assert.deepEqual(agents, {
    builder: { display_name: "Demo Builder", role: "Builder" },
    reviewer: { display_name: "Demo Reviewer", role: "Reviewer" },
    both: { display_name: "Preferred", role: "Builder" },
    unnamed: { display_name: "unnamed", role: "Builder" },
  });
});

test("M10 diagnostics retain malformed, BOM, unmapped, Unicode workspace and failed repository inputs", async (t) => {
  const root = await temporary(t);
  const workspace = join(root, "Caf\u00e9");
  const hub = join(root, "legacy");
  await put(workspace, "fixture.txt", "Synthetic tracked file");
  await commitFixture(workspace);
  git(workspace, "remote", "add", "origin", "https://github.com/" + demo + ".git");
  await legacyFixture(hub, { project_slug: null, workspace_path: workspace.normalize("NFD") });
  await put(hub, "data/tasks/bom.json", "\uFEFF" + JSON.stringify(sample({ id: "T-20990101-02", repo: null, project_slug: null })));
  await put(hub, "data/tasks/malformed.json", "{");
  await put(hub, "data/tasks/bad-date.json", JSON.stringify(sample({ id: "T-20990101-03", created_at: "2099-01-01T00:00:00+00:00" })));
  git(hub, "add", ".");
  git(hub, "commit", "-m", "Commit diagnostic fixtures");
  const runtime = await serve(local(hub, { source: { kind: "legacy_collab_brain", path: hub }, allowed_roots: [root] }), {
    client: rest({ route: () => new Response(null, { status: 403 }) }), print: silent,
  });
  t.after(() => runtime.close());
  await runtime.ready;
  const snapshot = await getSnapshot(runtime, await session(runtime));
  assert.equal(snapshot.tasks.find((task) => task.id.endsWith("-01")).repo_source, "git_remote");
  assert.ok(snapshot.tasks.some((task) => task.id.endsWith("-02") && task.repo_source === "unassigned"));
  for (const code of ["MALFORMED_FILE", "SCHEMA_VALIDATION", "UNMAPPED_TASK", "GITHUB_PERMISSION_DENIED"]) {
    assert.ok(snapshot.errors.some((issue) => issue.code === code), code);
  }
  assert.ok(snapshot.alerts.some((alert) => alert.code === "DATA_INTEGRITY"));
  assert.doesNotMatch(JSON.stringify(snapshot), /workspace_path|Caf/);
});
