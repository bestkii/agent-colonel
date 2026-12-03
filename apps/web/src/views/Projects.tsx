import { useState } from "react";
import type { DashboardSnapshot } from "../../../../packages/shared/src/schema/snapshot.js";
import { Empty, Pill, PlainText, SafeLink, TaskButton, Time } from "../components/common.js";
import { humanize, type Repository, type Task } from "../presentation.js";

function LocalBadges({ local }: { local: NonNullable<Repository["local_git"]> }) {
  return <div className="repo-badges">
    {local.current_branch && <span className="mono branch">{local.current_branch}</span>}
    {local.has_uncommitted_tracked_changes && <Pill tone="medium">Uncommitted tracked changes</Pill>}
    {local.unpushed_commits_vs_remote !== null && <Pill tone={local.unpushed_commits_vs_remote ? "medium" : "unknown"}>
      {local.unpushed_commits_vs_remote} ahead{local.unpushed_basis === "upstream_last_fetch" ? " vs. last fetch" : " of GitHub"}
    </Pill>}
    {["timeout", "backoff"].includes(local.probe_status) && <Pill tone="medium">Probe Slow</Pill>}
    {local.probe_status === "error" && <Pill tone="high">Probe failed</Pill>}
    {local.probe_status === "not_probed" && <Pill tone="unknown">Probe pending</Pill>}
  </div>;
}

export function Projects({ snapshot, open }: { snapshot: DashboardSnapshot; open: (task: Task) => void }) {
  const [group, setGroup] = useState("");
  const project = snapshot.projects.find((item) => item.slug === group);
  const repos = snapshot.repositories.filter((repo) => !project ||
    project.repos.includes(repo.repo) || repo.project_slug === project.slug);
  const unassigned = snapshot.tasks.filter((task) => !task.repo && (!project || task.project_slug === project.slug));
  return <>
    {snapshot.projects.length > 0 && <label className="project-filter">Project group
      <select value={project?.slug ?? ""} onChange={(event) => setGroup(event.currentTarget.value)}>
        <option value="">All repositories</option>
        {snapshot.projects.map((item) => <option value={item.slug} key={item.slug}>{item.name}</option>)}
      </select>
    </label>}
    <div className="repository-list">
      {!repos.length && <section className="card"><Empty>No repositories in this project group.</Empty></section>}
      {repos.map((repo) => {
        const pulls = repo.pull_requests.filter((pr) => pr.state === "open");
        const tasks = snapshot.tasks.filter((task) => task.repo === repo.repo);
        return <section className="card repo-card" key={repo.repo}>
          <header className="repo-heading">
            <div><h2><SafeLink href={repo.url}>{repo.repo} ↗</SafeLink></h2>
              <p className="row-meta">{repo.default_branch ? <>Default branch <span className="mono">{repo.default_branch}</span></> :
                "Default branch unavailable"}{repo.fork_suspected && " · Possible fork"}</p></div>
            <Pill tone={repo.default_branch_ci}>CI {humanize(repo.default_branch_ci).toLowerCase()}</Pill>
          </header>
          {repo.fetch_error && <p className="repo-notice"><PlainText text={repo.fetch_error}/>
            {repo.fetched_at && <> Last successful fetch <Time iso={repo.fetched_at}/>.</>}</p>}
          {snapshot.mode === "local" && repo.local_git && <LocalBadges local={repo.local_git}/>}
          <div className="repo-columns">
            <section><h3>Latest commits</h3>
              {repo.latest_commits.length ? <ul className="rows">
                {repo.latest_commits.map((commit) => <li className="evidence-row" key={commit.sha}>
                  <span><PlainText text={commit.message_headline}/></span>
                  <span className="row-meta"><SafeLink href={commit.url}><span className="mono">{commit.short_sha} ↗</span></SafeLink>
                    <Time iso={commit.committed_at}/></span>
                </li>)}
              </ul> : <Empty>No commits available.</Empty>}
            </section>
            <section><h3>Open pull requests</h3>
              {pulls.length ? <ul className="rows">{pulls.map((pr) => <li className="evidence-row" key={pr.number}>
                <span><PlainText text={pr.title}/></span>
                <span className="row-meta"><SafeLink href={pr.url}><span className="mono">#{pr.number} ↗</span></SafeLink>
                  {pr.is_draft && <Pill tone="unknown">Draft</Pill>}
                  <Pill tone={pr.ci_state}>CI {pr.ci_state}</Pill></span>
              </li>)}</ul> : <Empty>No open pull requests.</Empty>}
            </section>
            <section><h3>Mapped tasks</h3>
              {tasks.length ? <ul className="rows">{tasks.map((task, index) =>
                <li key={task.id + index}><TaskButton task={task} onOpen={open}/></li>)}</ul> : <Empty>No mapped tasks.</Empty>}
            </section>
          </div>
        </section>;
      })}
      {unassigned.length > 0 && <section className="card panel"><h2>Unassigned tasks</h2>
        <ul className="rows">{unassigned.map((task, index) => <li key={task.id + index}><TaskButton task={task} onOpen={open}/></li>)}</ul>
      </section>}
    </div>
  </>;
}
