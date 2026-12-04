import { useState } from "react";
import type { DashboardSnapshot } from "../../../../packages/shared/src/schema/snapshot.js";
import { Empty, Pill, PlainText, SafeLink, ShortRepo, TaskButton, Time, Vocabulary } from "../components/common.js";
import { Modal } from "../components/Modal.js";
import { translateKnown, useLanguage, useText, type Phrase } from "../i18n.js";
import { activityLabels, formatAge, humanize, taskLabels, taskState, type Alert, type Task } from "../presentation.js";

const attentionFilters = ["All", "Decisions", "Drift", "Integrity"] as const;
const metrics = [
  { label: "Active builds", tone: "building", includes: (task: Task) => task.phase === "building" },
  { label: "In review", tone: "awaiting_review", includes: (task: Task) =>
    task.display_status === "awaiting_review" || task.phase === "reviewing" },
  { label: "Blocked", tone: "blocked", includes: (task: Task) => task.display_status === "blocked" },
  { label: "Completed", tone: "completed", includes: (task: Task) => task.display_status === "completed" },
] as const;

const glanceStates = ["building", "reviewing", "in_progress", "blocked", "changes_requested", "awaiting_review", "queued"] as const;
const handoffActions: Readonly<Record<string, Phrase>> = {
  create: "Created", claim: "Claimed", handoff: "Submitted for review", accept_review: "Accepted review",
  request_changes: "Requested changes", block: "Blocked", complete: "Completed", reopen: "Reopened",
  release: "Released", reassign: "Reassigned", unblock: "Unblocked", update: "Updated task",
};

function AgentStrip({ snapshot, open }: { snapshot: DashboardSnapshot; open: (task: Task) => void }) {
  const t = useText();
  if (!snapshot.agents.length) return null;
  return <section className="agent-at-glance" aria-labelledby="agent-strip-heading">
    <h2 id="agent-strip-heading">{t("Who is doing what")}</h2>
    <ul className="agent-strip">{snapshot.agents.map((agent) => {
      const initial = agent.display_name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
      const assigned = snapshot.tasks.filter((task) => task.assignee === agent.id);
      const groups = glanceStates.map((state) => ({
        state, tasks: assigned.filter((task) => taskState(task) === state ||
          (state === "reviewing" && taskState(task) === "review_accepted")),
      }));
      const current = groups.find((group) => group.tasks.length > 0);
      const task = current?.tasks.toSorted((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0];
      const tone = current?.state ?? "unknown";
      const status = current ? t("{status} · {n}", { status: t(taskLabels[current.state]), n: current.tasks.length }) : t("Idle");
      return <li key={agent.id} className="card agent-glance-card">
        <a className="agent-glance-link" href="#agents">
          <span className="avatar" aria-hidden="true">{initial}</span>
          <span className="glance-info">
            <strong className="truncate" title={agent.display_name}>{agent.display_name}</strong>
            <span className="glance-state"><i className="signal" data-tone={tone} aria-hidden="true"/>{status}</span>
          </span>
        </a>
        {task && <button type="button" className="text-button truncate glance-task" title={task.title}
          onClick={() => open(task)}>{task.title}</button>}
      </li>;
    })}</ul>
  </section>;
}

export function Overview({ snapshot, open, now }: { snapshot: DashboardSnapshot; open: (task: Task) => void; now: number }) {
  const t = useText();
  const lang = useLanguage();
  const [filter, setFilter] = useState<(typeof attentionFilters)[number]>("All");
  const [activityLimit, setActivityLimit] = useState(6);
  const [selectedAlert, setSelectedAlert] = useState<Alert>();
  const [expanded, setExpanded] = useState({ decisions: false, alerts: false });
  const decisions = snapshot.tasks.filter((task) => ["blocked", "awaiting_review", "changes_requested"].includes(task.display_status));
  const alerts = snapshot.alerts.filter((alert) => filter === "All" ||
    (filter === "Drift" && alert.code !== "DATA_INTEGRITY") ||
    (filter === "Integrity" && alert.code === "DATA_INTEGRITY"));
  const normal = alerts.filter((alert) => !alert.muted_by_default).toSorted((a, b) => {
    const priority = { high: 0, medium: 1, info: 2 };
    return priority[a.severity] - priority[b.severity];
  });
  const muted = alerts.filter((alert) => alert.muted_by_default);
  const showDecisions = ["All", "Decisions"].includes(filter);
  const alertRow = (alert: Alert) => {
    const task = snapshot.tasks.find((item) => item.id === alert.task_id && (!alert.repo || item.repo === alert.repo));
    const title = translateKnown(lang, alert.title);
    const reference = task?.title ?? alert.task_id;
    return <li className="alert-row" key={alert.id}>
      <button type="button" className="compact-row task-row" onClick={() => task ? open(task) : setSelectedAlert(alert)}>
        <span className="alert-context" title={reference ? title + " · " + reference : title}>
          <span className={reference ? "row-title truncate alert-topic" : "row-title truncate"}>{title}</span>
          {reference && <><span aria-hidden="true">·</span><span className="row-title truncate alert-task">{reference}</span></>}
        </span>
        <Pill tone={alert.severity}><Vocabulary value={alert.severity}/></Pill>
        <ShortRepo repo={alert.repo}/>
        {task ? <Time iso={task.updated_at}>{formatAge(task.updated_at, now, lang)}</Time> :
          <span className="row-meta" title={t("No timestamp")}>—</span>}
      </button>
    </li>;
  };

  return <>
    <div className="metrics" aria-label={t("Task summary")}>
      {metrics.map(({ label, tone, includes }) => <div className="card metric" key={label}>
        <span><i className="signal" data-tone={tone} aria-hidden="true"/>{t(label)}</span>
        <strong>{snapshot.tasks.filter(includes).length}</strong>
      </div>)}
    </div>
    <AgentStrip snapshot={snapshot} open={open}/>
    <div className="overview-grid">
      <section className="card panel attention" aria-labelledby="attention-heading">
        <header className="panel-head"><h2 id="attention-heading">{t("Needs Your Attention")}</h2>
          <span className="count" aria-label={t("Active decisions and alerts")}>{decisions.length + snapshot.alerts.filter((alert) => !alert.muted_by_default).length}</span>
        </header>
        <div className="segmented attention-filter" role="group" aria-label={t("Attention filter")}>
          {attentionFilters.map((option) => <button type="button" key={option} aria-pressed={filter === option}
            onClick={() => setFilter(option)}>{t(option)}</button>)}
        </div>
        {showDecisions && decisions.length > 0 && <div className="attention-section">
          <h3>{t("Human decisions")}</h3>
          <ul className="rows">{decisions.slice(0, expanded.decisions ? undefined : 4).map((task, index) =>
            <li key={task.id + index}><TaskButton task={task} onOpen={open} now={now}/></li>)}</ul>
          {decisions.length > 4 && <button className="text-button list-toggle" type="button" aria-expanded={expanded.decisions}
            onClick={() => setExpanded((current) => ({ ...current, decisions: !current.decisions }))}>
            {t(expanded.decisions ? "Show fewer" : "Show all {n}", { n: decisions.length })}
          </button>}
        </div>}
        {normal.length > 0 && <div className="attention-section">
          {filter === "All" && <h3>{t("Drift and integrity")}</h3>}
          <ul className="rows">{normal.slice(0, expanded.alerts ? undefined : 4).map(alertRow)}</ul>
          {normal.length > 4 && <button className="text-button list-toggle" type="button" aria-expanded={expanded.alerts}
            onClick={() => setExpanded((current) => ({ ...current, alerts: !current.alerts }))}>
            {t(expanded.alerts ? "Show fewer" : "Show all {n}", { n: normal.length })}
          </button>}
        </div>}
        {muted.length > 0 && <details className="muted-alerts">
          <summary>{t("Stale queue")} <span className="count">{muted.length}</span></summary><ul className="rows">{muted.map(alertRow)}</ul>
        </details>}
        {normal.length === 0 && muted.length === 0 && (!showDecisions || decisions.length === 0) &&
          <Empty>{t("No items match this filter.")}</Empty>}
      </section>
      <section className="card panel" aria-labelledby="activity-heading">
        <header className="panel-head"><h2 id="activity-heading">{t("Recent activity")}</h2></header>
        {snapshot.activity.length ? <ol className="rows compact-feed">{snapshot.activity.slice(0, activityLimit).map((event) => {
          const task = snapshot.tasks.find((item) => item.id === event.task_id && (!event.repo || item.repo === event.repo));
          const isHandoff = event.kind === "handoff";
          const entries = isHandoff ? task?.handoff_log.filter((entry) => entry.ts === event.ts && entry.actor === event.actor) : undefined;
          const entry = entries?.find((candidate) => candidate.note === event.summary) ??
            (entries?.length === 1 ? entries[0] : undefined);
          const action = entry && Object.hasOwn(handoffActions, entry.action) ? t(handoffActions[entry.action]!) :
            entry ? translateKnown(lang, humanize(entry.action)) : t(activityLabels[event.kind]);
          const actor = snapshot.agents.find((agent) => agent.id === event.actor)?.display_name ?? event.actor;
          const firstLine = event.summary.trim().split(/\r?\n/, 1)[0]?.slice(0, 120);
          const title = isHandoff ? [actor, task?.title ?? event.task_id, entry ? null : firstLine].filter(Boolean).join(" · ") || action :
            firstLine || action;
          const label = <span className="row-title truncate" title={title}>{title}</span>;
          return <li key={event.id} className="compact-row">
            {task ? <button type="button" className="text-button truncate" onClick={() => open(task)}>{label}</button> :
              event.url ? <SafeLink href={event.url}>{label}</SafeLink> : label}
            <Pill tone={event.kind === "pr_merged" ? "completed" : "unknown"}>{action}</Pill>
            <ShortRepo repo={event.repo}/>
            <Time iso={event.ts}>{formatAge(event.ts, now, lang)}</Time>
          </li>;
        })}</ol> : <Empty>{t("No activity in this snapshot.")}</Empty>}
        {snapshot.activity.length > activityLimit &&
          <button className="button more" type="button" onClick={() => setActivityLimit(activityLimit + 6)}>{t("Show more")}</button>}
      </section>
    </div>
    {selectedAlert && <Modal titleId="alert-detail-title" className="quick-dialog" close={() => setSelectedAlert(undefined)}>
      <section className="quick-content">
        <header className="panel-head">
          <h2 id="alert-detail-title">{t("Alert details")}</h2>
          <button type="button" className="button icon-button" aria-label={t("Close alert")} onClick={() => setSelectedAlert(undefined)}>×</button>
        </header>
        <h3>{translateKnown(lang, selectedAlert.title)}</h3>
        <p className="plain"><PlainText text={selectedAlert.reason}/></p>
        <p className="row-meta"><PlainText text={translateKnown(lang, selectedAlert.suggested_action)}/></p>
      </section>
    </Modal>}
  </>;
}
