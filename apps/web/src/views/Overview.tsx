import { useState } from "react";
import type { DashboardSnapshot } from "../../../../packages/shared/src/schema/snapshot.js";
import { Empty, Pill, PlainText, SafeLink, TaskButton, Time } from "../components/common.js";
import { activityLabels, formatAge, humanize, type Alert, type Task } from "../presentation.js";

const attentionFilters = ["All", "Decisions", "Drift", "Integrity"] as const;
const metrics = [
  { label: "Active builds", tone: "building", includes: (task: Task) => task.phase === "building" },
  { label: "In review", tone: "awaiting_review", includes: (task: Task) =>
    task.display_status === "awaiting_review" || task.phase === "reviewing" },
  { label: "Blocked", tone: "blocked", includes: (task: Task) => task.display_status === "blocked" },
  { label: "Completed", tone: "completed", includes: (task: Task) => task.display_status === "completed" },
];

function AlertRow({ alert, open, task }: { alert: Alert; open: (task: Task) => void; task: Task | undefined }) {
  return <li className="alert-row">
    <span className="signal" data-tone={alert.severity} aria-hidden="true"/>
    <div>
      <div className="row-heading">
        <strong>{task ? <button type="button" className="text-button" onClick={() => open(task)}>{alert.title}</button> : alert.title}</strong>
        <Pill tone={alert.severity}>{humanize(alert.severity)}</Pill>
      </div>
      <p><PlainText text={alert.reason}/></p>
      <span className="row-meta mono">{[alert.repo, alert.task_id].filter(Boolean).join(" / ")}</span>
    </div>
  </li>;
}

export function Overview({ snapshot, open, now }: { snapshot: DashboardSnapshot; open: (task: Task) => void; now: number }) {
  const [filter, setFilter] = useState<(typeof attentionFilters)[number]>("All");
  const [activityLimit, setActivityLimit] = useState(12);
  const decisions = snapshot.tasks.filter((task) => ["blocked", "awaiting_review", "changes_requested"].includes(task.display_status));
  const alerts = snapshot.alerts.filter((alert) => filter === "All" ||
    (filter === "Drift" && alert.code !== "DATA_INTEGRITY") ||
    (filter === "Integrity" && alert.code === "DATA_INTEGRITY"));
  const normal = alerts.filter((alert) => !alert.muted_by_default);
  const muted = alerts.filter((alert) => alert.muted_by_default);
  const showDecisions = ["All", "Decisions"].includes(filter);
  const alertRow = (alert: Alert) => <AlertRow key={alert.id} alert={alert} open={open}
    task={snapshot.tasks.find((task) => task.id === alert.task_id)}/>;

  return <>
    <div className="metrics" aria-label="Task summary">
      {metrics.map(({ label, tone, includes }) => <div className="card metric" key={label}>
        <span><i className="signal" data-tone={tone} aria-hidden="true"/>{label}</span>
        <strong>{snapshot.tasks.filter(includes).length}</strong>
      </div>)}
    </div>
    <div className="overview-grid">
      <section className="card panel attention" aria-labelledby="attention-heading">
        <header className="panel-head"><h2 id="attention-heading">Needs Your Attention</h2>
          <span className="count" aria-label="Active decisions and alerts">{decisions.length + snapshot.alerts.filter((alert) => !alert.muted_by_default).length}</span>
        </header>
        <div className="segmented attention-filter" role="group" aria-label="Attention filter">
          {attentionFilters.map((option) => <button type="button" key={option} aria-pressed={filter === option}
            onClick={() => setFilter(option)}>{option}</button>)}
        </div>
        {showDecisions && decisions.length > 0 && <div className="attention-section">
          <h3>Human decisions</h3>
          <ul className="rows">{decisions.map((task, index) =>
            <li key={task.id + index}><TaskButton task={task} onOpen={open}/></li>)}</ul>
        </div>}
        {normal.length > 0 && <div className="attention-section">
          {filter === "All" && <h3>Drift and integrity</h3>}
          <ul className="rows">{normal.map(alertRow)}</ul>
        </div>}
        {muted.length > 0 && <details className="muted-alerts">
          <summary>Stale queue <span className="count">{muted.length}</span></summary><ul className="rows">{muted.map(alertRow)}</ul>
        </details>}
        {normal.length === 0 && muted.length === 0 && (!showDecisions || decisions.length === 0) &&
          <Empty>No items match this filter.</Empty>}
      </section>
      <section className="card panel" aria-labelledby="activity-heading">
        <header className="panel-head"><h2 id="activity-heading">Recent activity</h2></header>
        {snapshot.activity.length ? <ol className="feed">{snapshot.activity.slice(0, activityLimit).map((event) => {
          const task = snapshot.tasks.find((item) => item.id === event.task_id);
          return <li key={event.id}>
            <span className="feed-mark" aria-hidden="true" data-kind={event.kind}/>
            <div>
              <div className="row-heading"><strong>{activityLabels[event.kind]}</strong>
                <Time iso={event.ts}>{formatAge(event.ts, now)}</Time></div>
              <p><PlainText text={event.summary || activityLabels[event.kind]}/></p>
              <div className="row-meta mono">
                {[event.repo, event.actor].filter(Boolean).join(" / ")}
                {task && <> <button className="text-button" type="button" onClick={() => open(task)}>{task.id}</button></>}
                {event.url && <> <SafeLink href={event.url}>View on GitHub ↗</SafeLink></>}
              </div>
            </div>
          </li>;
        })}</ol> : <Empty>No activity in this snapshot.</Empty>}
        {snapshot.activity.length > activityLimit &&
          <button className="button more" type="button" onClick={() => setActivityLimit(activityLimit + 12)}>Show more activity</button>}
      </section>
    </div>
  </>;
}
