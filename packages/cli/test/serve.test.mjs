import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { serve } from "../../../dist/cli/src/commands/serve.js";
import { runGit, GitError } from "../../../dist/cli/src/readers/git.js";
import { LocalGitProbe } from "../../../dist/cli/src/readers/local-git-probe.js";
import { discoverRemote, matchingRoot, pathKey } from "../../../dist/cli/src/readers/remote-discovery.js";
import { api, commitFixture, demo, getSnapshot, git, hubFixture, legacyFixture,
  created, digest, local, now, put, rest, sample, session, silent, temporary } from "./harness.mjs";

for (const scenario of ["compare 404", "branch 404", "known remote", "known local SHA", "equal heads", "behind remote"]) {
  test("Local Git unpushed detection with " + scenario, async (t) => {
    const root = await temporary(t);
    const repo = join(root, "workspace");
    const hub = join(root, "legacy");
    const branch = "t-20990101-01-synthetic";
    await put(repo, "tracked.txt", "Fixture");
    await commitFixture(repo);
    const base = git(repo, "rev-parse", "HEAD").trim();
    git(repo, "switch", "--create", branch);
    for (const suffix of ["first", "second"]) git(repo, "commit", "--allow-empty", "-m", "Synthetic " + suffix);
    const tip = git(repo, "rev-parse", "HEAD").trim();
    if (scenario === "behind remote") git(repo, "reset", "--hard", base);
    await legacyFixture(hub, { workspace_path: repo, status: "review" });
    const calls = [];
    const gitCalls = [];
    const remote = scenario === "equal heads" || scenario === "behind remote" ? tip : scenario === "known remote" ? base : digest;
    const runtime = await serve(local(hub, { source: { kind: "legacy_collab_brain", path: hub }, allowed_roots: [root] }), {
      client: rest({ calls, route: (name, path) => {
        if (path === "/commits") return [{ sha: base, html_url: "https://github.com/" + name + "/commit/" + base,
          commit: { message: "Synthetic default", committer: { date: created } } }];
        if (path === "/branches/" + branch) return scenario === "branch 404" ?
          new Response(null, { status: 404 }) : { commit: { sha: remote } };
        if (path === "/compare/" + remote + "..." + tip && scenario === "known local SHA") {
          return { status: "diverged", ahead_by: 3 };
        }
      } }),
      git: (path, args, timeout, input) => { gitCalls.push(args); return runGit(path, args, timeout, input); },
      print: silent,
    });
    t.after(() => runtime.close());
    await runtime.ready;
    const snapshot = await getSnapshot(runtime, await session(runtime));
    const localGit = snapshot.repositories[0].local_git;
    const expected = { "compare 404": 1, "branch 404": 2, "known remote": 2, "known local SHA": 3,
      "equal heads": 0, "behind remote": 0 }[scenario];
    assert.equal(localGit.unpushed_commits_vs_remote, expected);
    assert.equal(localGit.unpushed_basis, "github_api");
    assert.equal(snapshot.alerts.some((alert) => alert.code === "LOCAL_UNPUSHED_WORK"), expected > 0);
    assert.equal(snapshot.tasks[0].branch, null);
    assert.ok(snapshot.tasks[0].linked_artifacts.some((item) => item.kind === "branch" && item.ref === branch));
    assert.equal(calls.some((call) => call.path.startsWith("/compare/")), ["compare 404", "known local SHA"].includes(scenario));
    assert.ok(gitCalls.every((args) => !args.includes("fetch")));
  });
}

test("Refresh keeps cached GitHub evidence and the last probe during a rate-limited tick", async (t) => {
  const root = await temporary(t);
  const repo = join(root, "workspace");
  const hub = join(root, "legacy");
  await put(repo, "tracked.txt", "Fixture");
  await commitFixture(repo);
  await legacyFixture(hub, { workspace_path: repo });
  const started = Promise.withResolvers();
  const unblock = Promise.withResolvers();
  let refreshing = false;
  const runtime = await serve(local(hub, { source: { kind: "legacy_collab_brain", path: hub }, allowed_roots: [root] }), {
    client: rest({ route: (name, path) => {
      if (refreshing && path === "/commits") return new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } });
      if (path === "/pulls") return refreshing ? [] : [{
        number: 7, title: "Synthetic PR", body: "T-20990101-01", state: "open", head: { ref: "fixture", sha: digest },
        base: { ref: "main" }, html_url: "https://github.com/" + name + "/pull/7", updated_at: created, merged_at: null,
      }];
    } }),
    now: () => refreshing ? now : created,
    git: async (path, args, timeout, input) => {
      if (refreshing && args.includes("status")) { started.resolve(); await unblock.promise; }
      return runGit(path, args, timeout, input);
    },
    print: silent,
  });
  t.after(() => { unblock.resolve(); return runtime.close(); });
  await runtime.ready;
  const cookie = await session(runtime);
  const before = (await getSnapshot(runtime, cookie)).repositories[0];
  assert.ok(before.latest_commits.length && before.pull_requests.length);
  refreshing = true;
  const pending = runtime.refresh();
  await Promise.race([started.promise, pending.then(() => assert.fail("Probe did not start"))]);
  const snapshot = await getSnapshot(runtime, cookie);
  const after = snapshot.repositories[0];
  assert.equal(after.rate_limited, true);
  assert.ok(after.fetch_error);
  assert.equal(after.fetched_at, before.fetched_at);
  assert.deepEqual(after.latest_commits, before.latest_commits);
  assert.deepEqual(after.pull_requests, before.pull_requests);
  assert.equal(after.default_branch_ci, before.default_branch_ci);
  assert.deepEqual(after.local_git, before.local_git);
  assert.ok(snapshot.errors.some((issue) => issue.code === "GITHUB_RATE_LIMITED"));
  assert.equal(snapshot.tasks[0].linked_artifacts[0].match_reason, "Task ID in PR body");
  unblock.resolve();
  await pending;
  assert.equal((await getSnapshot(runtime, cookie)).repositories[0].local_git.probed_at, now);
});

test("Normal untracked mode preserves the tracked-only dirty flag", async (t) => {
  const repo = await temporary(t);
  await put(repo, "tracked.txt", "Fixture");
  await commitFixture(repo);
  await put(repo, "untracked.txt", "Untracked fixture");
  const probe = new LocalGitProbe(repo);
  assert.equal((await probe.probe(now, true, async () => null)).has_uncommitted_tracked_changes, false);
  await put(repo, "tracked.txt", "Edited fixture");
  assert.equal((await probe.probe(now, true, async () => null)).has_uncommitted_tracked_changes, true);
});

test("M5 allowlisted remote and probe disable fsmonitor and reject unsafe paths before spawn", async (t) => {
  const root = await temporary(t);
  const inside = join(root, "projects");
  const repo = join(inside, "demo");
  const outside = join(root, "projects-other");
  await put(repo, "example.txt", "Tracked content");
  await commitFixture(repo);
  await fs.mkdir(outside);
  const mark = join(repo, "fsmonitor-marker");
  const hook = await put(repo, "monitor.sh", "#!/bin/sh\nprintf fixture > fsmonitor-marker\nprintf 'synthetic-token\\000'\n");
  await fs.chmod(hook, 0o755);
  git(repo, "config", "core.fsmonitor", hook.replaceAll("\\", "/"));
  git(repo, "status", "--porcelain");
  await fs.access(mark);
  await fs.unlink(mark);
  git(repo, "remote", "add", "origin", "git@github.com:Example-Labs/Demo.git");
  git(repo, "remote", "add", "upstream", "ssh://git@github.com/Example-Labs/Parent.git");
  const rejected = async () => assert.fail("Git ran outside allowed roots");
  assert.equal((await discoverRemote(outside, [inside], rejected)).reason, "path_not_allowlisted");
  assert.equal((await discoverRemote(join(inside, "..", "projects-other"), [inside], rejected)).reason, "path_not_allowlisted");
  const link = join(inside, "external");
  await fs.symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
  assert.equal((await discoverRemote(link, [inside], rejected)).reason, "path_not_allowlisted");
  const result = await discoverRemote(repo, [inside]);
  assert.equal(result.repo, demo);
  assert.equal(result.upstream, "example-labs/parent");
  await put(repo, "example.txt", "Edited tracked content");
  const probe = await new LocalGitProbe(result.path).probe(now, false, async () => 3);
  assert.equal(probe.current_branch, "main");
  assert.equal(probe.unpushed_commits_vs_remote, 3);
  assert.equal(probe.unpushed_basis, "github_api");
  assert.equal(probe.has_uncommitted_tracked_changes, true);
  await assert.rejects(fs.access(mark));
  const location = "/mnt/f/Projects/Nested/Module";
  assert.equal(pathKey(location, "win32"), "f:/projects/nested/module");
  assert.equal(matchingRoot(location, ["F:/Projects", "f:/Projects/Nested"], "win32"), "f:/Projects/Nested");
});

test("Probe caps concurrency, applies cold and warm timeouts, and backs off", async () => {
  let active = 0;
  let peak = 0;
  const timeouts = [];
  const runner = async (_path, _args, timeout) => {
    active++;
    peak = Math.max(peak, active);
    timeouts.push(timeout);
    await new Promise((done) => setTimeout(done, 8));
    active--;
    throw new GitError("timeout");
  };
  const probes = Array.from({ length: 8 }, (_, index) => new LocalGitProbe("workspace-" + index, runner));
  const run = (stamp) => Promise.all(probes.map((probe) => probe.probe(stamp, false, async () => null)));
  assert.ok((await run(now)).every((state) => state.probe_status === "timeout"));
  assert.ok(timeouts.every((timeout) => timeout === 8000));
  await run("2099-01-09T00:00:30Z");
  assert.ok(timeouts.slice(8).every((timeout) => timeout === 3000));
  assert.ok((await run("2099-01-09T00:01:00Z")).every((state) => state.probe_status === "backoff"));
  assert.ok((await run("2099-01-09T00:01:10Z")).every((state) => state.probe_status === "backoff"));
  assert.equal(timeouts.length, 24);
  assert.equal(peak, 3);
});

test("M6 loopback server falls back from an occupied port and enforces Host, session and CSP", async (t) => {
  const root = await hubFixture(await temporary(t));
  assert.equal(local(root).port, 4783);
  const reserved = createServer();
  await new Promise((done, fail) => reserved.once("error", fail).listen({ host: "127.0.0.1", port: 0 }, done));
  t.after(() => reserved.close());
  const port = reserved.address().port;
  const runtime = await serve(local(root, { port }), { client: rest(), print: silent });
  t.after(() => runtime.close());
  await runtime.ready;
  assert.ok(runtime.port > port);
  assert.match(runtime.url, /^http:\/\/127\.0\.0\.1:\d+\/\?t=[a-f0-9]{64}$/);
  assert.equal((await api(runtime, "/", { Host: "evil.example" })).status, 403);
  assert.equal((await api(runtime, "/", { Host: "localhost:" + runtime.port })).status, 200);
  assert.equal((await api(runtime, "/api/snapshot")).status, 401);
  assert.equal((await api(runtime, "/api/snapshot", { Cookie: "colonel_session=invalid" })).status, 401);
  assert.equal((await api(runtime, "/?t=invalid")).status, 401);
  const result = await api(runtime, "/" + new URL(runtime.url).search);
  assert.equal(result.status, 302);
  assert.equal(result.headers.location, "/");
  assert.match(result.headers["set-cookie"][0], /; HttpOnly; SameSite=Strict; Path=\/$/);
  const good = await api(runtime, "/api/snapshot", { Cookie: await session(runtime), Origin: "https://evil.example" });
  assert.equal(good.status, 200);
  for (const response of [result, good]) {
    assert.equal(response.headers["access-control-allow-origin"], undefined);
    assert.equal(response.headers["content-security-policy"],
      "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; form-action 'none'; frame-ancestors 'none'");
    assert.equal(response.headers["referrer-policy"], "no-referrer");
    assert.equal(response.headers["x-content-type-options"], "nosniff");
  }
});

test("M14 snapshot API p95 stays under 50 ms during a blocked local probe", async (t) => {
  const root = await temporary(t);
  const repo = join(root, "workspace");
  const hub = join(root, "legacy");
  await put(repo, "tracked.txt", "Fixture");
  await commitFixture(repo);
  await legacyFixture(hub, { repo: demo, workspace_path: repo });
  const started = Promise.withResolvers();
  const unblock = Promise.withResolvers();
  let blocked = true;
  const runtime = await serve(local(hub, { source: { kind: "legacy_collab_brain", path: hub }, allowed_roots: [root] }), {
    client: rest(), print: silent, git: async (path, args, timeout, input) => {
      if (args.includes("status")) {
        started.resolve();
        await unblock.promise;
        blocked = false;
      }
      return runGit(path, args, timeout, input);
    },
  });
  t.after(() => { unblock.resolve(); return runtime.close(); });
  await Promise.race([started.promise, runtime.ready.then(() => assert.fail("Probe did not start"))]);
  const cookie = await session(runtime);
  const samples = [];
  for (let i = 0; i < 41; i++) {
    const start = performance.now();
    const snapshot = await getSnapshot(runtime, cookie);
    samples.push(performance.now() - start);
    assert.ok(blocked);
    assert.equal(snapshot.repositories[0].local_git.probe_status, "not_probed");
  }
  const p95 = samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1];
  t.diagnostic("Loopback p95 while probe is blocked: " + p95.toFixed(2) + " ms");
  assert.ok(p95 < 50);
  unblock.resolve();
  await runtime.ready;
  assert.equal((await getSnapshot(runtime, cookie)).repositories[0].local_git.probe_status, "ok");
});

test("M14 cold start serves a complete 12-repository snapshot within 15 seconds", async (t) => {
  const root = await hubFixture(await temporary(t));
  const repos = Array.from({ length: 12 }, (_, index) => "example-labs/demo-" + index);
  const project = JSON.parse(await fs.readFile(join(root, "projects/example.json"), "utf8"));
  await put(root, "projects/example.json", { ...project, repos });
  await put(root, "tasks/example.json", sample({ repo: repos[0] }));
  const start = performance.now();
  const runtime = await serve(local(root), { client: rest(), print: silent });
  t.after(() => runtime.close());
  await runtime.ready;
  const snapshot = await getSnapshot(runtime, await session(runtime));
  const elapsed = performance.now() - start;
  assert.deepEqual(snapshot.repositories.map((repo) => repo.repo), [...repos].sort());
  assert.ok(snapshot.repositories.every((repo) => repo.latest_commits.length === 1));
  t.diagnostic("Cold start with 12 mocked repositories: " + elapsed.toFixed(2) + " ms");
  assert.ok(elapsed < 15000);
});
