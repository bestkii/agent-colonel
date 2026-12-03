import assert from "node:assert/strict";
import test from "node:test";
import { GitHubClient } from "../../../dist/cli/src/github/client.js";
import { emptyRepository, fetchRepository, rollupCi } from "../../../dist/cli/src/github/repository.js";
import { serve } from "../../../dist/cli/src/commands/serve.js";
import { created, demo, digest, getSnapshot, hubFixture, local, now, put, rest,
  sample, session, temporary } from "./harness.mjs";

test("M9 read-only GitHub client redacts credentials, validates origin, caches ETags and caps requests", async () => {
  const token = "ghp" + "_SyntheticCredential";
  let active = 0;
  let peak = 0;
  const calls = [];
  const client = new GitHubClient(token, async (url, init) => {
    active++;
    peak = Math.max(peak, active);
    calls.push([url, init]);
    await new Promise((done) => setTimeout(done, 6));
    active--;
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.get("authorization"), "Bearer " + token);
    if (url.pathname.endsWith("/denied")) return new Response(token, { status: 403 });
    if (url.pathname.endsWith("/rate")) return new Response(token, { status: 403, headers: { "x-ratelimit-remaining": "0" } });
    if (url.pathname.endsWith("/secondary")) return new Response(token, { status: 403, headers: { "retry-after": "30" } });
    if (init.headers.has("if-none-match")) return new Response(null, { status: 304 });
    return init.method === "HEAD" ? new Response(null, { status: 200 }) :
      Response.json({ value: token }, { headers: { etag: '"fixture-tag"' } });
  });
  const base = "/repos/example-labs/demo";
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) await assert.rejects(client.request(base, method), /GET and HEAD only/);
  await assert.rejects(client.request("https://example.invalid"), /endpoint required/);
  assert.equal(calls.length, 0);
  assert.equal(await client.request(base, "HEAD"), null);
  const first = await client.request(base);
  assert.deepEqual(await client.request(base), first);
  assert.equal(calls.at(-1)[1].headers.get("if-none-match"), '"fixture-tag"');
  const errors = [];
  for (const [suffix, code] of [["/denied", "GITHUB_PERMISSION_DENIED"], ["/rate", "GITHUB_RATE_LIMITED"], ["/secondary", "GITHUB_RATE_LIMITED"]]) {
    await assert.rejects(client.request(base + suffix), (error) => { errors.push(error.message); return error.code === code; });
  }
  await Promise.all(Array.from({ length: 10 }, (_, index) => client.request(base + "/fixture-" + index)));
  assert.equal(peak, 4);
  assert.doesNotMatch(JSON.stringify({ first, errors }), /ghp_|github_pat_|gho_/);
});

test("Explicit links fetch outside the window and combine Checks with Combined Status", async () => {
  const calls = [];
  const sha = "cd".repeat(20);
  const evidence = emptyRepository(demo, null);
  const checks = [
    { id: 1, name: "build", status: "completed", conclusion: "failure", completed_at: created },
    { id: 2, name: "build", status: "completed", conclusion: "success", completed_at: now },
  ];
  assert.equal(rollupCi(checks, { state: "error" }), "failing");
  assert.equal(rollupCi(checks, { state: "pending", total_count: 0 }), "passing");
  assert.equal(rollupCi([{ ...checks[1], conclusion: "startup_failure" }]), "failing");
  const client = rest({ calls, route: (repo, path) => {
    if (path === "/pulls/99") return { number: 99, title: "Old PR", body: null, state: "open", draft: false, head: { ref: "task", sha },
      base: { ref: "main" }, html_url: "https://github.com/" + repo + "/pull/99", updated_at: now, merged_at: null };
    if (path === "/commits/" + sha.slice(0, 7)) return { sha, html_url: "https://github.com/" + repo + "/commit/" + sha,
      commit: { message: "Explicit commit", committer: { date: created } } };
    if (path.startsWith("/compare/")) return { ahead_by: 0, status: "behind" };
    if (path.endsWith("check-runs")) return { check_runs: checks };
    if (path === "/commits/" + sha + "/status") return { state: "failure" };
  } });
  const issues = [];
  await fetchRepository(client, evidence, [{ explicit_pr_number: 99, explicit_commit_sha: sha.slice(0, 7) }],
    now, issues, { publicMode: false, excludeFromDrift: false });
  assert.equal(evidence.snapshot.default_branch_ci, "passing");
  assert.equal(evidence.snapshot.pull_requests[0].ci_state, "failing");
  assert.ok(evidence.reachableCommits.has(sha.slice(0, 7)));
  assert.deepEqual(issues, []);
  for (const ref of [digest, sha]) {
    assert.ok(calls.some((call) => call.path === "/commits/" + ref + "/check-runs"));
    assert.ok(calls.some((call) => call.path === "/commits/" + ref + "/status"));
  }
});

test("M9 local snapshot and CLI diagnostics contain no GitHub credential prefixes", async (t) => {
  const root = await hubFixture(await temporary(t));
  const values = ["ghp", "github_pat", "gho"].map((prefix) => prefix + "_SyntheticOnly");
  await put(root, "tasks/example.json", sample({ goal: values.join(" ") }));
  const logs = [];
  const runtime = await serve(local(root), {
    client: rest({ token: values[0], route: () => new Response(values[0], { status: 403 }) }),
    print: (line) => logs.push(line),
  });
  t.after(() => runtime.close());
  await runtime.ready;
  const snapshot = await getSnapshot(runtime, await session(runtime));
  assert.equal(snapshot.tasks[0].goal, "[redacted] [redacted] [redacted]");
  assert.ok(snapshot.errors.some((issue) => issue.code === "GITHUB_PERMISSION_DENIED"));
  assert.doesNotMatch(JSON.stringify({ snapshot, logs }), /ghp_|github_pat_|gho_/);
});
