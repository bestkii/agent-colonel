import { useState } from "react";
import type { DashboardSnapshot } from "../../../../packages/shared/src/schema/snapshot.js";
import { useText } from "../i18n.js";
import { Empty, Pill, PlainText, SafeLink, TaskButton, Time, Vocabulary } from "../components/common.js";
import { taskState, type Repository, type Task } from "../presentation.js";

const repositoryCounts = [
  ["blocked", "Blocked"], ["changes_requested", "Changes requested"], ["in_progress", "Active"],
  ["awaiting_review", "In review"], ["queued", "Queued"], ["completed", "Completed"],
] as const;

function RepositorySummary({ tasks }: { tasks: Task[] }) {
  const t = useText();
  const counts = { blocked: 0, changes_requested: 0, in_progress: 0, awaiting_review: 0, queued: 0, completed: 0 };
  for (const task of tasks) {
    const state = taskState(task);
    const group = state === "building" ? "in_progress" :
      state === "reviewing" || state === "review_accepted" ? "awaiting_review" : state;
    counts[group]++;
  }
  return <div className="repo-summary">{tasks.length === 0 ? t("No mapped tasks.") :
    repositoryCounts.map(([state, label]) => counts[state] > 0 &&
      <Pill tone={state} key={state}>{t("{status} · {n}", { status: t(label), n: counts[state] })}</Pill>)}</div>;
}

function LocalBadges({ local }: { local: NonNullable<Repository["local_git"]> }) {
  const t = useText();
  return <div className="repo-badges">
    {local.current_branch && <span className="mono branch">{local.current_branch}</span>}
    {local.has_uncommitted_tracked_changes && <Pill tone="medium">{t("Uncommitted tracked changes")}</Pill>}
    {local.unpushed_commits_vs_remote !== null && <Pill tone={local.unpushed_commits_vs_remote ? "medium" : "unknown"}>
      {t(local.unpushed_basis === "upstream_last_fetch" ? "{n} ahead vs. last fetch" : "{n} ahead of GitHub", { n: local.unpushed_commits_vs_remote })}
    </Pill>}
    {["timeout", "backoff"].includes(local.probe_status) && <Pill tone="medium">{t("Probe Slow")}</Pill>}
    {local.probe_status === "error" && <Pill tone="high">{t("Probe failed")}</Pill>}
    {local.probe_status === "not_probed" && <Pill tone="unknown">{t("Probe pending")}</Pill>}
  </div>;
}

export function Projects({ snapshot, open, now }: { snapshot: DashboardSnapshot; open: (task: Task) => void; now: number }) {
  const t = useText();
  const [sections, setSections] = useState<Record<string, "Tasks" | "Commits & PRs">>({});
  const [group, setGroup] = useState("");
  const project = snapshot.projects.find((item) => item.slug === group);
  const repos = snapshot.repositories.filter((repo) => !project ||
    project.repos.includes(repo.repo) || repo.project_slug === project.slug);
  const unassigned = snapshot.tasks.filter((task) => !task.repo && (!project || task.project_slug === project.slug));
  return <>
    {snapshot.projects.length > 0 && <label className="project-filter">{t("Project group")}
      <select value={project?.slug ?? ""} onChange={(event) => setGroup(event.currentTarget.value)}>
        <option value="">{t("All repositories")}</option>
        {snapshot.projects.map((item) => <option value={item.slug} key={item.slug}>{item.name}</option>)}
      </select>
    </label>}
    <div className="repository-list">
      {!repos.length && <section className="card"><Empty>{t("No repositories in this project group.")}</Empty></section>}
      {repos.map((repo) => {
        const pulls = repo.pull_requests.filter((pr) => pr.state === "open");
        const tasks = snapshot.tasks.filter((task) => task.repo === repo.repo);
        const section = sections[repo.repo] ?? "Tasks";
        return <section className="card repo-card" key={repo.repo}>
          <header className="repo-heading">
            <div><h2 className="truncate" title={repo.repo}><SafeLink href={repo.url}>{repo.repo} ↗</SafeLink></h2>
              <RepositorySummary tasks={tasks}/>
              <p className="row-meta">{repo.default_branch ? <>{t("Default branch")} <span className="mono">{repo.default_branch}</span></> :
                t("Default branch unavailable")}{repo.fork_suspected && " · " + t("Possible fork")}</p></div>
            <Pill tone={repo.default_branch_ci}>CI <Vocabulary value={repo.default_branch_ci}/></Pill>
          </header>
          {repo.fetch_error && <details className="repo-notice"><summary>{t("Repository fetch issue")}</summary>
            <p><PlainText text={repo.fetch_error}/></p>
            {repo.fetched_at && <p>{t("Last successful fetch")} <Time iso={repo.fetched_at}/></p>}</details>}
          {snapshot.mode === "local" && repo.local_git && <LocalBadges local={repo.local_git}/>}
          <div className="segmented repo-switch" role="group" aria-label={t("Repository sections")}>
            {(["Tasks", "Commits & PRs"] as const).map((option) => <button type="button" key={option}
              aria-pressed={section === option} onClick={() => setSections((current) => ({ ...current, [repo.repo]: option }))}>
              {t(option)}
            </button>)}
          </div>
          {section === "Tasks" ? <section className="repo-tasks">
            {tasks.length ? <ul className="rows">{tasks.map((task, index) =>
              <li key={task.id + index}><TaskButton task={task} onOpen={open} now={now} showRepo={false}/></li>)}</ul> : <Empty>{t("No mapped tasks.")}</Empty>}
          </section> : <div className="repo-columns">
            <section><h3>{t("Latest commits")}</h3>
              {repo.latest_commits.length ? <ul className="rows">
                {repo.latest_commits.map((commit) => <li className="evidence-row" key={commit.sha}>
                  <span className="truncate" title={commit.message_headline}>{commit.message_headline}</span>
                  <span className="row-meta"><SafeLink href={commit.url}><span className="mono">{commit.short_sha} ↗</span></SafeLink>
                    <Time iso={commit.committed_at}/></span>
                </li>)}
              </ul> : <Empty>{t("No commits available.")}</Empty>}
            </section>
            <section><h3>{t("Open pull requests")}</h3>
              {pulls.length ? <ul className="rows">{pulls.map((pr) => <li className="evidence-row" key={pr.number}>
                <span className="truncate" title={pr.title}>{pr.title}</span>
                <span className="row-meta"><SafeLink href={pr.url}><span className="mono">#{pr.number} ↗</span></SafeLink>
                  {pr.is_draft && <Pill tone="unknown">{t("Draft")}</Pill>}
                  <Pill tone={pr.ci_state}>CI <Vocabulary value={pr.ci_state}/></Pill></span>
              </li>)}</ul> : <Empty>{t("No open pull requests.")}</Empty>}
            </section>
          </div>}
        </section>;
      })}
      {unassigned.length > 0 && <section className="card panel"><h2>{t("Unassigned tasks")}</h2>
        <ul className="rows">{unassigned.map((task, index) => <li key={task.id + index}><TaskButton task={task} onOpen={open} now={now}/></li>)}</ul>
      </section>}
    </div>
  </>;
}
