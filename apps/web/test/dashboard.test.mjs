import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { serve } from "../../../dist/cli/src/commands/serve.js";
import { sync } from "../../../dist/cli/src/commands/sync.js";
import { serializePublicSnapshot } from "../../../dist/shared/src/engine/serialize-public.js";
import { DashboardSnapshotSchema, PublicDashboardSnapshotSchema } from "../../../dist/shared/src/schema/snapshot.js";
import { commitFixture, created, demo, git, hubFixture, legacyFixture, local, publicConfig,
  put, rest, silent, temporary } from "../../../packages/cli/test/harness.mjs";

const demoSnapshot = new URL("../../../examples/snapshot.json", import.meta.url);
const publicPath = "/project-pages/dashboard/";
const names = ["Overview", "Agents", "Projects", "Protocol & Setup"];
const privacyOrigin = "https://example.invalid";

async function openBrowser(t, url) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const origin = new URL(url).origin;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const page = await context.newPage();
  const traffic = [];
  const browserErrors = [];
  context.on("request", (request) => traffic.push(request.url()));
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" || /content security policy/i.test(message.text())) browserErrors.push(message.text());
  });
  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    window.policyViolations = [];
    window.addEventListener("securitypolicyviolation", (event) => window.policyViolations.push(event.violatedDirective));
  });
  const response = await page.goto(url, { waitUntil: "load" });
  assert.equal(response.status(), 200);
  assert.deepEqual(await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link").allTextContents()
    .then((labels) => labels.map((label) => label.replace(/^[▦◎▱≡]/u, ""))), names);
  return { page, response, traffic, browserErrors, origin };
}

async function navigate(page, name) {
  await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name, exact: true }).click();
  await page.getByRole("heading", { name, exact: true, level: 1 }).waitFor();
  await page.getByRole("button", { name: /^Health · \d+/ }).waitFor();
}

async function verifyNoExternal(t, { page, traffic, browserErrors, origin }, expectedPath) {
  assert.deepEqual(traffic.filter((url) => new URL(url).origin !== origin), []);
  assert.equal(traffic.filter((url) => new URL(url).pathname === expectedPath).length >= 1, true);
  assert.deepEqual(await page.evaluate(() => window.policyViolations), []);
  assert.deepEqual(browserErrors, []);
  assert.equal(await page.locator("script:not([src]), style, [style]").count(), 0);
  t.diagnostic(traffic.length + " requests to the dashboard origin; zero third-party requests and zero CSP violations.");
}

async function browseProtocol(page) {
  await navigate(page, "Protocol & Setup");
  await page.getByRole("heading", { name: "Direct Solo Mode" }).waitFor();
  await page.getByRole("heading", { name: "Opt-In Peer-Review Mode" }).waitFor();
  await page.getByRole("button", { name: "Transitions" }).click();
  await page.getByRole("rowheader", { name: "accept_review" }).waitFor();
  await page.getByRole("button", { name: "Git links" }).click();
  await page.getByRole("heading", { name: "Git Task-ID rules" }).waitFor();
  await page.getByRole("button", { name: "Setup" }).click();
  await page.getByRole("button", { name: "Copy quickstart" }).click();
  await page.getByRole("status").getByText("quickstart copied.", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "npx agent-colonel init");
}

async function inspect(page, query) {
  await page.keyboard.press("Control+k");
  const filter = page.getByRole("dialog", { name: "Quick filter" });
  await filter.getByRole("searchbox").waitFor();
  assert.equal(await filter.getByRole("searchbox").evaluate((input) => input === document.activeElement), true);
  await filter.getByRole("searchbox").fill(query);
  await filter.getByRole("button", { name: new RegExp(query, "i") }).click();
  const drawer = page.getByRole("dialog", { name: new RegExp(query, "i") });
  await drawer.waitFor();
  await drawer.getByRole("heading", { name: "Linked GitHub artifacts" }).waitFor();
  await drawer.getByRole("heading", { name: "Handoff history" }).waitFor();
  await drawer.getByRole("heading", { name: "Active alerts" }).waitFor();
  return drawer;
}

test("M7/M11 synthetic example passes the public schema and privacy tripwire", async () => {
  const snapshot = JSON.parse(await fs.readFile(demoSnapshot, "utf8"));
  assert.deepEqual(PublicDashboardSnapshotSchema.parse(snapshot), snapshot);
  assert.deepEqual(JSON.parse(serializePublicSnapshot(snapshot)), snapshot);
  assert.equal(snapshot.source.kind, "demo");
});

test("M10/M11/M12 local SPA renders diagnostics and all views with zero external requests or CSP violations",
  { timeout: 45_000 }, async (t) => {
    const root = await temporary(t);
    const workspace = join(root, "workspace");
    const legacy = join(root, "legacy");
    await put(workspace, "café.txt", "Before edit");
    await commitFixture(workspace);
    await put(workspace, "café.txt", "Tracked edit");
    await legacyFixture(legacy, { title: "Synthetic review fixture", status: "in_progress", claimed_by: "builder",
      claimed_at: created, workspace_path: workspace, branch: "main", goal: "View " + privacyOrigin +
        "/fixture. <img src=https://example.invalid/pixel> javascript:void(0)" });
    await put(legacy, "data/tasks/malformed.json", "{");
    await put(legacy, "data/tasks/bom.json", "\uFEFF" + JSON.stringify({
      id: "T-20990101-02", revision: 0, status: "todo", title: "Synthetic unmapped task", repo: null,
      workspace_path: join(root, "Dépôt-missing"), created_at: created, updated_at: created,
    }));
    git(legacy, "add", ".");
    git(legacy, "commit", "-m", "Add synthetic malformed input");
    const client = rest({ route: (repo, path) => {
      if (repo === demo && path === "/commits") return new Response(null, { status: 429 });
    } });
    const runtime = await serve(local(legacy, { source: { kind: "legacy_collab_brain", path: legacy }, allowed_roots: [root] }),
      { client, print: silent });
    t.after(() => runtime.close());
    await runtime.ready;
    const visit = await openBrowser(t, runtime.url);
    const { page, response } = visit;
    assert.match(response.headers()["content-security-policy"], /frame-ancestors 'none'/);
    assert.equal(new URL(page.url()).search, "");
    assert.ok((await page.context().cookies()).some((cookie) => cookie.name === "colonel_session" &&
      cookie.httpOnly && cookie.sameSite === "Strict"));
    await page.getByText("Local workspace", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "Needs Your Attention" }).waitFor();
    await page.getByRole("button", { name: /^Health · \d+/ }).click();
    await page.getByText("Malformed file", { exact: true }).waitFor();
    await page.getByText("Github rate limited", { exact: true }).waitFor();
    await page.getByText("Unmapped task", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    const fetchAgain = page.waitForResponse((result) => new URL(result.url()).pathname === "/api/snapshot");
    await page.getByRole("button", { name: "Refresh snapshot" }).click();
    const refreshed = await fetchAgain;
    const snapshot = DashboardSnapshotSchema.parse(await refreshed.json());
    assert.equal(snapshot.mode, "local");
    assert.ok(snapshot.tasks.some((task) => task.title === "Synthetic unmapped task"));
    await navigate(page, "Agents");
    await page.getByRole("heading", { name: "Demo Builder" }).waitFor();
    await navigate(page, "Projects");
    await page.getByText("Uncommitted tracked changes", { exact: true }).waitFor();
    await browseProtocol(page);
    const drawer = await inspect(page, "Synthetic review fixture");
    const link = drawer.getByRole("link", { name: privacyOrigin + "/fixture", exact: true });
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
    assert.equal(await drawer.locator("img, a[href^='javascript:']").count(), 0);
    assert.match(await drawer.innerText(), /Rule 5/);
    await drawer.getByRole("button", { name: "Copy Review Prompt" }).click();
    await drawer.getByRole("status").getByText("Review Prompt copied.", { exact: true }).waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /<<<UNTRUSTED_DATA:goal>>>/);
    await drawer.getByRole("button", { name: "Copy CLI Command" }).click();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /--note "<NOTE>" --expected-rev 1$/);
    await page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error("Synthetic clipboard restriction"));
    });
    await drawer.getByRole("button", { name: "Copy Fix Prompt" }).click();
    const fallback = drawer.locator("textarea");
    await fallback.waitFor();
    assert.equal(await fallback.evaluate((input) => input.selectionEnd - input.selectionStart), (await fallback.inputValue()).length);
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    await verifyNoExternal(t, visit, "/api/snapshot");
  });

test("M11/M12 the assembled static Pages site loads at a subpath with zero external requests or CSP violations",
  { timeout: 90_000 }, async (t) => {
    const root = await temporary(t);
    const hub = await hubFixture(join(root, "hub"));
    const output = join(root, "site");
    await sync(publicConfig(hub), { output: join(root, "unexpected.json"), siteDir: output, client: rest(), print: silent });
    const built = JSON.parse(await fs.readFile(join(output, "snapshot.json"), "utf8"));
    assert.equal(PublicDashboardSnapshotSchema.parse(built).source.kind, "hub_github");
    const example = JSON.parse(await fs.readFile(demoSnapshot, "utf8"));
    await fs.copyFile(demoSnapshot, join(output, "snapshot.json"));
    const site = createServer(async (req, res) => {
      const pathname = new URL(req.url, "http://127.0.0.1").pathname;
      const relative = pathname.slice(publicPath.length) || "index.html";
      if (!pathname.startsWith(publicPath) || !/^(?:index\.html|snapshot\.json|assets\/[\w-]+\.(?:js|css))$/.test(relative)) {
        res.writeHead(404).end();
        return;
      }
      const type = { html: "text/html", json: "application/json", js: "text/javascript", css: "text/css" };
      try {
        const bytes = await fs.readFile(join(output, relative));
        res.writeHead(200, { "Content-Type": type[relative.split(".").at(-1)] }).end(bytes);
      } catch {
        res.writeHead(404).end();
      }
    }).listen(0, "127.0.0.1");
    await once(site, "listening");
    t.after(() => new Promise((done) => { site.close(done); site.closeAllConnections(); }));
    const url = "http://127.0.0.1:" + site.address().port + publicPath;
    const visit = await openBrowser(t, url);
    const { page, traffic } = visit;
    const threshold = Date.parse(example.generated_at) + example.expected_refresh_seconds * 2000;
    await page.clock.setFixedTime(threshold);
    await page.getByText("Public snapshot", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "Needs Your Attention" }).waitFor();
    await page.getByText("Updated 1h ago").waitFor();
    assert.equal(await page.getByText("This snapshot is stale", { exact: false }).count(), 0);
    await page.clock.setFixedTime(threshold + 1);
    await page.getByText("This snapshot is stale", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Integrity", exact: true }).click();
    await page.getByText("No items match this filter.").waitFor();
    assert.equal(await page.getByText("Stale queue", { exact: false }).count(), 0);
    await page.getByRole("button", { name: "Drift", exact: true }).click();
    const staleQueue = page.locator("details").filter({ hasText: "Stale queue" });
    assert.equal(await staleQueue.getAttribute("open"), null);
    await staleQueue.locator("summary").click();
    await staleQueue.getByText("Queued task is stale").waitFor();
    await navigate(page, "Agents");
    for (const state of ["Building", "Reviewing", "Review accepted", "Changes requested", "Queued", "Awaiting review"]) {
      await page.getByRole("heading", { name: new RegExp("^" + state) }).first().waitFor();
    }
    await navigate(page, "Projects");
    await page.getByLabel("Project group").selectOption("relay");
    await page.getByRole("heading", { name: /example-labs\/relay-kit/ }).waitFor();
    assert.equal(await page.getByRole("heading", { name: /example-labs\/field-notes/ }).count(), 0);
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    assert.equal(await page.locator("html").evaluate((element) => getComputedStyle(element).backgroundColor), "rgb(0, 0, 0)");
    await page.getByRole("button", { name: "Light", exact: true }).click();
    assert.equal(await page.locator("html").evaluate((element) => getComputedStyle(element).backgroundColor), "rgb(245, 245, 247)");
    await browseProtocol(page);
    const drawer = await inspect(page, "Review offline notebook export");
    await drawer.getByText("Task PR number", { exact: false }).waitFor();
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 390, height: 844 });
    await navigate(page, "Overview");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.ok(!traffic.some((url) => new URL(url).pathname.startsWith("/api/")));
    await verifyNoExternal(t, visit, publicPath + "snapshot.json");
    const screenshots = process.env.COLONEL_SCREENSHOT_DIR;
    if (screenshots) await fs.mkdir(screenshots, { recursive: true });
    await examineSnapshot(t, await openBrowser(t, url), "example", screenshots);
    await fs.writeFile(join(output, "snapshot.json"), JSON.stringify(denseExample(example)));
    await examineSnapshot(t, await openBrowser(t, url), "dense", screenshots);
  });

const cn = {
  toggle: "\u4e2d\u6587", nav: "\u4e3b\u5bfc\u822a", overview: "\u603b\u89c8",
  projects: "\u9879\u76ee", themeLight: "\u6d45\u8272", themeDark: "\u6df1\u8272",
  healthPill: "\u8bca\u65ad \u00b7 1", health: "\u6570\u636e\u8bca\u65ad", attention: "\u9700\u8981\u4f60\u5173\u6ce8",
  awaiting: "\u5f85\u5ba1\u6838", tasks: "\u4efb\u52a1", commits: "\u63d0\u4ea4\u4e0e PR",
};
const handoffMarker = "Synthetic handoff detail stays in the Inspector.";
const goalMarker = "Synthetic detailed goal stays in the Inspector.";

function denseExample(example) {
  const dense = structuredClone(example);
  const sourceRepo = dense.repositories[0];
  const sourceTask = dense.tasks.find((task) => task.handoff_log.length && task.repo === sourceRepo.repo);
  for (let index = 0; index < 8; index++) {
    const name = index === 1 ? "agent-colonel" : "synthetic-workstream-" + (index + 1);
    const repo = "example-labs/" + name;
    const longTitle = "Synthetic workstream " + (index + 1) + ": preserve a very long title without hiding the status badges or timestamps";
    dense.projects.push({ ...dense.projects[0], name, slug: name, repos: [repo] });
    dense.repositories.push({ ...sourceRepo, repo, project_slug: name, url: "https://github.com/" + repo });
    const taskId = "T-20991201-demo-" + String(index + 10).padStart(4, "0");
    const agentId = "fixture-agent-" + index;
    const alert = { ...dense.alerts[0], id: "fixture-alert-" + index, task_id: taskId, repo,
      title: dense.alerts[0].title, reason: handoffMarker + "\n\n" + handoffMarker };
    const activeTaskId = "T-20991202-demo-" + String(index + 10).padStart(4, "0");
    const agent = { ...dense.agents[0], id: agentId, display_name: "Fixture Agent " + (index + 1),
      active_task_ids: [activeTaskId], review_queue_task_ids: [taskId], changes_requested_task_ids: [] };
    dense.agents.push(agent);
    const task = { ...sourceTask, id: taskId, repo, project_slug: name, assignee: agentId, title: longTitle,
      phase: null, raw_status: "review", display_status: "awaiting_review", alert_ids: [alert.id],
      goal: goalMarker + "\n\n" + goalMarker, handoff_log: sourceTask.handoff_log.map((handoff) =>
        ({ ...handoff, note: handoffMarker + "\n\n" + handoffMarker })) };
    dense.tasks.push(task, { ...task, id: activeTaskId, raw_status: "in_progress", phase: "building", display_status: "in_progress",
      alert_ids: [] });
    dense.alerts.push(alert);
    dense.activity.unshift({ id: "fixture-handoff-" + index, ts: task.updated_at, kind: "handoff",
      repo, task_id: taskId, actor: task.handoff_log.at(-1).actor, summary: handoffMarker + "\n\n" + handoffMarker, url: null });
  }
  const demoTask = dense.tasks.find((task) => task.title.startsWith("Synthetic workstream 1:"));
  const sampleHandoffs = [
    { ts: "2026-10-18T15:00:00Z", action: "request_changes", actor: "ellis" },
    { ts: "2026-10-18T14:58:00Z", action: "handoff", actor: "rowan" },
  ];
  for (const [index, handoff] of sampleHandoffs.entries()) {
    const note = handoffMarker + "\n\n" + goalMarker;
    demoTask.handoff_log.push({ ...handoff, note });
    dense.activity.splice(index, 0, { id: "review-check-" + index, kind: "handoff", task_id: demoTask.id, repo: demoTask.repo,
      ts: handoff.ts, summary: note, actor: handoff.actor, url: null });
  }
  dense.repositories.push(...dense.repositories.splice(0, example.repositories.length));
  dense.agents.push(...dense.agents.splice(0, example.agents.length));
  return PublicDashboardSnapshotSchema.parse(dense);
}

async function assertCompact(page) {
  const result = await page.evaluate(() => ({
    noOverflow: document.documentElement.scrollWidth <= window.innerWidth,
    hasRows: document.querySelectorAll(".compact-row .row-title").length > 0,
    singleLine: [...document.querySelectorAll(".compact-row .row-title, .glance-task")].every((row) => {
      const style = getComputedStyle(row);
      return style.whiteSpace === "nowrap" && style.textOverflow === "ellipsis" && style.overflowX === "hidden";
    }),
    unclippedPills: [...document.querySelectorAll(".compact-row .pill")].every((pill) => {
      const rect = pill.getBoundingClientRect();
      return pill.scrollWidth <= pill.clientWidth + 1 && rect.right <= window.innerWidth + 1 && rect.left >= 0;
    }),
  }));
  assert.deepEqual(result, { noOverflow: true, hasRows: true, singleLine: true, unclippedPills: true });
}

async function examineSnapshot(t, visit, label, outputPath) {
  const { page } = visit;
  const shot = async (name) => {
    if (outputPath) await page.screenshot({ path: join(outputPath, label + "-" + name + ".png"), animations: "disabled" });
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const nav = (name, language = "en") => page.getByRole("navigation", { name: language === "zh" ? cn.nav : "Primary navigation" })
    .getByRole("link", { name, exact: true });
  await page.getByRole("heading", { name: "Needs Your Attention" }).waitFor();
  await button("Light").click();
  const strip = page.getByRole("region", { name: "Who is doing what" });
  await strip.getByRole("link").first().waitFor();
  assert.ok(await strip.getByRole("link").count() >= 4);
  assert.equal(await page.locator(".compact-feed > li").count(), 6);
  await button("Show more").click();
  assert.equal(await page.locator(".compact-feed > li").count(), 12);
  await page.reload();
  await page.getByRole("heading", { name: "Needs Your Attention" }).waitFor();
  await assertCompact(page);
  if (label === "dense") {
    const events = page.locator(".compact-feed > li").filter({ hasText: "Synthetic workstream 1:" });
    assert.equal(await events.nth(0).locator(".pill").innerText(), "Requested changes");
    assert.equal(await events.nth(1).locator(".pill").innerText(), "Submitted for review");
    assert.match(await events.nth(0).innerText(), /Ellis Mercer/);
    assert.match(await events.nth(1).innerText(), /Rowan Bell/);
  } else {
    const overdue = page.locator(".alert-row").filter({ hasText: "Review is overdue" });
    assert.deepEqual(await overdue.locator(".alert-task").allTextContents(),
      ["Review offline notebook export", "Clarify notebook merge conflicts"]);
    const ellis = strip.locator(".agent-glance-card").filter({ hasText: "Ellis Mercer" });
    assert.equal(await ellis.locator(".glance-state").innerText(), "Changes requested · 1");
    await ellis.getByRole("button", { name: "Adjust retry error messages" }).click();
    await page.getByRole("dialog", { name: "Adjust retry error messages" }).waitFor();
    await page.keyboard.press("Escape");
  }
  assert.equal(await page.locator("main").getByText(handoffMarker, { exact: false }).count(), 0);
  assert.equal(await page.locator("main").getByText(goalMarker, { exact: false }).count(), 0);
  await shot("overview-light-en");
  if (label === "dense") {
    const decisions = page.locator(".attention-section").first();
    assert.equal(await decisions.locator(".task-row").count(), 4);
    await decisions.getByRole("button", { name: /Show all/ }).click();
    assert.ok(await decisions.locator(".task-row").count() > 4);
    await decisions.getByRole("button", { name: "Show fewer" }).click();
  }
  await strip.locator(".glance-task").first().click();
  await page.getByRole("dialog").getByRole("heading", { name: "Handoff history" }).waitFor();
  await page.keyboard.press("Escape");
  await strip.getByRole("link").first().click();
  await page.getByRole("heading", { name: "Agents", level: 1 }).waitFor();
  await assertCompact(page);
  await nav("Overview").click();
  await button(cn.toggle).click();
  await button(cn.themeDark).click();
  await page.reload();
  await page.getByRole("heading", { name: cn.attention }).waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
  assert.equal(await page.evaluate(() => localStorage.getItem("colonel.lang")), "zh");
  assert.ok(await page.locator(".pill").getByText(cn.awaiting, { exact: true }).count() > 0);
  await button(cn.healthPill).click();
  await page.getByRole("dialog", { name: new RegExp(cn.health) }).waitFor();
  await page.keyboard.press("Escape");
  await assertCompact(page);
  await shot("overview-dark-zh");
  await button(cn.themeLight).click();
  await nav(cn.projects, "zh").click();
  await page.getByRole("heading", { name: cn.projects, exact: true, level: 1 }).waitFor();
  const repo = page.locator(".repo-card").first();
  if (label === "example") {
    const relay = page.locator(".repo-card").filter({ has: page.getByRole("heading", { name: /example-labs\/relay-kit/ }) });
    const summary = relay.locator(".repo-summary .pill");
    assert.deepEqual(await summary.evaluateAll((pills) => pills.map((pill) => pill.dataset.tone)),
      ["blocked", "changes_requested", "in_progress", "awaiting_review"]);
    assert.equal(await repo.locator('.repo-summary .pill[data-tone="queued"]').count(), 1);
  }
  assert.equal(await repo.locator(".task-row .compact-repo").count(), 0);
  assert.equal(await repo.getByRole("button", { name: cn.tasks, exact: true }).getAttribute("aria-pressed"), "true");
  await repo.getByRole("button", { name: cn.commits, exact: true }).click();
  await repo.locator(".repo-columns").waitFor();
  assert.equal(await repo.locator(".task-row").count(), 0);
  await repo.getByRole("button", { name: cn.tasks, exact: true }).click();
  await repo.locator(".task-row").first().waitFor();
  await assertCompact(page);
  if (label === "dense") assert.match(await repo.getByRole("heading").first().innerText(), /synthetic-workstream-1/);
  await shot("projects-light-zh");
  await button("EN").click();
  await button("Dark").click();
  if (label === "dense") {
    await page.locator(".repo-card").filter({ hasText: "synthetic-workstream-1" }).first().locator(".task-row").first().click();
    await page.getByRole("dialog").locator(".drawer-section").filter({ has: page.getByRole("heading", { name: "Goal", exact: true }) })
      .getByText(goalMarker, { exact: false }).waitFor();
    assert.ok(await page.getByRole("dialog").getByText(handoffMarker, { exact: false }).count() > 0);
  } else {
    await inspect(page, "Review offline notebook export");
  }
  await shot("inspector-dark-en");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ["Projects", "Agents", "Overview"]) {
    await nav(route).click();
    await page.getByRole("heading", { name: route, level: 1 }).waitFor();
    await assertCompact(page);
    if (route === "Agents") {
      const repoLabel = page.locator(".compact-repo").getByText(label === "dense" ? "agent-colonel" : "Unassigned", { exact: true }).first();
      await repoLabel.waitFor();
      assert.equal(await repoLabel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), true);
    }
  }
  await button(cn.toggle).click();
  await assertCompact(page);
  await shot("overview-mobile-zh");
  if (label === "example") {
    await button("EN").click();
    const source = "**/snapshot.json";
    await page.route(source, (route) => route.fulfill({ json: {} }), { times: 1 });
    await button("Refresh snapshot").click();
    await button("Health · 1 Refresh error").waitFor();
    await button("Health · 1 Refresh error").click();
    await page.getByRole("alert").getByText("The public snapshot failed validation.").waitFor();
    await page.keyboard.press("Escape");
    await button("Refresh snapshot").click();
    await button("Health · 1").waitFor();
  }
  await verifyNoExternal(t, visit, publicPath + "snapshot.json");
}
