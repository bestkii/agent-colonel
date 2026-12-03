import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { DashboardSnapshotSchema, PublicDashboardSnapshotSchema } from "../../../dist/shared/src/schema/snapshot.js";
import { serializePublicSnapshot } from "../../../dist/shared/src/engine/serialize-public.js";
import { serve } from "../../../dist/cli/src/commands/serve.js";
import { sync } from "../../../dist/cli/src/commands/sync.js";
import { GitHubClient } from "../../../dist/cli/src/github/client.js";
import { cli, getSnapshot, hubFixture, hubName, local, now, publicConfig, put, rest, sample,
  session, silent, temporary } from "./harness.mjs";

test("M7 sync has no transitive legacy or local Git imports", async () => {
  const visited = new Set();
  const start = fileURLToPath(new URL("../src/commands/sync.ts", import.meta.url));
  const visit = async (path) => {
    if (visited.has(path)) return;
    visited.add(path);
    assert.doesNotMatch(path, /legacy|local-git|remote-discovery|[\\/]readers[\\/]git\.ts/);
    const source = ts.createSourceFile(path, await fs.readFile(path, "utf8"), ts.ScriptTarget.Latest, true);
    const imports = [];
    function scan(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) imports.push(node.moduleSpecifier.text);
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        assert.ok(ts.isStringLiteral(node.arguments[0]));
        imports.push(node.arguments[0].text);
      }
      ts.forEachChild(node, scan);
    }
    scan(source);
    for (const spec of imports.filter((item) => item.startsWith("."))) {
      await visit(join(path, "..", spec.replace(/\.js$/, ".ts")));
    }
  };
  await visit(start);
  assert.ok(visited.size > 5);
});

test("M7 sync gates Hub and repositories, strips local fields, refuses legacy and aborts poisoned writes", async (t) => {
  const root = await temporary(t);
  const hub = await hubFixture(join(root, "hub"));
  const output = join(root, "snapshot.json");
  const calls = [];
  const run = (client) => sync(publicConfig(hub), { output, print: silent, client, now: () => now });
  await assert.rejects(run(rest({ visibility: { [hubName]: "private" }, calls })), /confirmed public visibility/);
  assert.deepEqual(calls.map((item) => item.repo), [hubName]);
  await assert.rejects(run(rest({ route: () => new Response(null, { status: 403 }) })), /confirmed public visibility/);
  await assert.rejects(fs.access(output));
  for (const [index, name] of ["private-demo", "internal-demo", "unknown-demo", "partial-demo"].entries()) {
    await put(hub, "tasks/" + name + ".json", sample({ id: "T-20990101-1" + index, repo: "example-labs/" + name, title: "Excluded title " + name }));
  }
  await run(rest({ visibility: { "example-labs/private-demo": "private", "example-labs/internal-demo": "internal" },
    route: (repo, path) => repo.endsWith("/unknown-demo") || (repo.endsWith("/partial-demo") && path.endsWith("/status")) ?
      new Response(null, { status: 502 }) : undefined }));
  const safe = await fs.readFile(output, "utf8");
  assert.doesNotMatch(safe, /private-demo|internal-demo|unknown-demo|partial-demo|Excluded title/);
  const snapshot = JSON.parse(safe);
  assert.equal(snapshot.repositories.length, 1);
  assert.equal(snapshot.tasks.length, 1);
  assert.equal(snapshot.errors.filter((error) => error.code === "PRIVACY_EXCLUDED").length, 4);

  const label = "F:" + String.fromCharCode(92) + "Synthetic";
  const localState = { ...snapshot, tasks: snapshot.tasks.map((task) => ({ ...task, local_workspace_label: label })),
    repositories: snapshot.repositories.map((repo) => ({ ...repo, local_git: { secret: label } })) };
  assert.doesNotMatch(serializePublicSnapshot(localState), /local_git|local_workspace_label/);
  const poison = [label, "https://example.invalid/F:/Synthetic", "/" + "home" + "/synthetic",
    "fixture@" + "example.invalid", "fixture@" + "brain.local", ...["ghp", "github_pat", "gho", "ghu", "ghs"].map((prefix) => prefix + "_FixtureOnly")];
  for (const goal of poison) {
    await put(hub, "tasks/example.json", sample({ goal }));
    await assert.rejects(run(rest()), /privacy tripwire/);
    assert.equal(await fs.readFile(output, "utf8"), safe);
  }
  await put(hub, "tasks/example.json", sample({ applied_ops: {} }));
  const outcome = cli(["sync", "--hub-dir", hub, "--hub-repo", hubName, "--output", output]);
  assert.equal(outcome.status, 1);
  assert.match(outcome.stderr, /legacy task metadata/);
  await put(hub, "tasks/example.json", sample());
  await put(hub, ".state/.brain.lock", "Synthetic lock");
  await assert.rejects(run(rest()), /legacy task store/);
  assert.equal(await fs.readFile(output, "utf8"), safe);
});

test("M11 serve and sync emit RFC snapshots; dry-run reports budget without network or output", async (t) => {
  const root = await temporary(t);
  const hub = await hubFixture(join(root, "hub"));
  await put(hub, "tasks/example.json", "\uFEFF" + JSON.stringify(sample()));
  const runtime = await serve(local(hub), { client: rest(), print: silent });
  t.after(() => runtime.close());
  await runtime.ready;
  const localSnapshot = await getSnapshot(runtime, await session(runtime));
  assert.deepEqual(DashboardSnapshotSchema.parse(localSnapshot), localSnapshot);
  assert.equal(localSnapshot.tasks.length, 1);
  const path = join(root, "snapshot.json");
  const stdout = [];
  await sync(publicConfig(hub), { output: path, dryRun: true, print: (line) => stdout.push(line),
    client: new GitHubClient(undefined, () => assert.fail("Dry run sent a request")) });
  assert.match(stdout.join("\n"), /Estimated upper-bound API requests per sync: 47.*1,000.*5,000.*60/);
  await assert.rejects(fs.access(path));
  await sync(publicConfig(hub), { output: path, client: rest(), print: silent });
  const exported = JSON.parse(await fs.readFile(path, "utf8"));
  assert.deepEqual(PublicDashboardSnapshotSchema.parse(exported), exported);
  assert.equal(exported.repositories[0].visibility, "public");
  assert.equal(exported.source.hub_repo, hubName);
});

test("M13 init CLI dry-run, non-overwrite, no-op and SHA-pinned workflows with minimal permissions", async (t) => {
  const dir = await temporary(t);
  const root = join(dir, "new-hub");
  const dry = cli(["init", root, "--dry-run"]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /\+\+\+ b\/roster\.json/);
  await assert.rejects(fs.access(root));
  await put(root, "README.md", "# Owner content\n");
  assert.equal(cli(["init", root]).status, 0);
  assert.equal(await fs.readFile(join(root, "README.md"), "utf8"), "# Owner content\n");
  assert.equal(cli(["init", root]).stdout.trim(), "");
  assert.equal(cli(["validate", root]).status, 0);
  const workflow = (name) => fs.readFile(join(root, ".github", "workflows", name), "utf8");
  const validate = await workflow("validate-hub.yml");
  const publish = await workflow("sync-snapshot.yml");
  for (const body of [validate, publish]) {
    const uses = body.match(/^\s*-?\s*uses:.*$/gm);
    assert.ok(uses.length >= 2);
    for (const line of uses) assert.match(line, /uses: actions\/[a-z-]+@[a-f0-9]{40}(?:\s+#.*)?$/);
    assert.doesNotMatch(body, /write-all|repository_dispatch|pull_request_target/);
    assert.match(body, /persist-credentials: false/);
  }
  assert.match(validate, /\npermissions:\n  contents: read\n/);
  assert.deepEqual(publish.match(/\b[a-z-]+: write\b/g), ["pages: write", "id-token: write"]);
  assert.match(publish, /\npermissions: \{\}/);
});
