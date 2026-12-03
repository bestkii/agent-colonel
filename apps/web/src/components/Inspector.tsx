import type { DashboardSnapshot } from "../../../../packages/shared/src/schema/snapshot.js";
import { copyTaskPrompt } from "../../../../packages/shared/src/helpers/prompts.js";
import { copyHandoffCommand } from "../../../../packages/shared/src/helpers/cli-commands.js";
import { humanize, ruleText, type Task } from "../presentation.js";
import { CopyTools, Empty, Pill, PlainText, SafeLink, TaskStatus, Time } from "./common.js";
import { Modal } from "./Modal.js";

function TextList({ items, empty }: { items: string[]; empty: string }) {
  return items.length ? <ul className="list">{items.map((item, index) => <li key={index}><PlainText text={item}/></li>)}</ul> :
    <Empty>{empty}</Empty>;
}

export function Inspector({ task, snapshot, close, notify, toast }: {
  task: Task; snapshot: DashboardSnapshot; close: () => void; notify: (message: string) => void; toast: string;
}) {
  const alerts = snapshot.alerts.filter((alert) => task.alert_ids.includes(alert.id));
  const handoffs = [...task.handoff_log].sort((first, second) => {
    const utc = (ts: string) => ts.slice(0, 19) + (ts.split(".")[1]?.slice(0, -1) ?? "").padEnd(9, "0");
    return utc(first.ts).localeCompare(utc(second.ts));
  });
  const fields = {
    task_id: task.id, title: task.title, goal: task.goal, acceptance_criteria: task.acceptance_criteria.join("\n"),
    constraints: task.constraints.join("\n"), handoff_log: JSON.stringify(handoffs, null, 2),
    linked_artifacts: JSON.stringify(task.linked_artifacts, null, 2), active_alerts: JSON.stringify(alerts, null, 2),
  };
  let command: string | undefined;
  if (snapshot.source.kind === "legacy_collab_brain" && task.claimed_by && task.raw_status === "in_progress") {
    try {
      command = copyHandoffCommand(task.id, task.claimed_by, task.revision, task.return_to ? "review" : "done");
    } catch {
      // Invalid task tokens disable the command.
    }
  }
  const [mode, context] = task.return_to ? ["Peer review", task.return_to] : ["Direct solo", null];
  return <Modal titleId="task-inspector-title" className="inspector" close={close}>
    <article className="drawer">
      <header className="drawer-head">
        <div><p className="row-meta mono">{task.id} · Revision {task.revision}</p>
          <h2 id="task-inspector-title">{task.title}</h2></div>
        <button className="button icon-button" type="button" aria-label="Close inspector" onClick={close}>×</button>
      </header>
      <section className="drawer-section status-section">
        <div className="row-heading"><TaskStatus task={task}/><span className="row-meta">{mode}{context ? " · " + context : ""}</span></div>
        <p><strong>Rule {task.derivation_rule}.</strong> {ruleText[task.derivation_rule - 1]}</p>
        <dl><dt>Repository</dt><dd className="mono">{task.repo ?? "Unassigned"}</dd>
          <dt>Assignee</dt><dd>{task.assignee ?? "Unassigned"}</dd>
          <dt>Updated</dt><dd><Time iso={task.updated_at}/></dd></dl>
      </section>
      <section className="drawer-section">
        <h3>Goal</h3><p className="plain"><PlainText text={task.goal || "No goal recorded."}/></p>
        <h3>Acceptance criteria</h3><TextList items={task.acceptance_criteria} empty="No acceptance criteria recorded."/>
        <h3>Constraints</h3><TextList items={task.constraints} empty="No constraints recorded."/>
      </section>
      <section className="drawer-section">
        <h3>Linked GitHub artifacts</h3>
        {task.linked_artifacts.length ? <ul className="rows">{task.linked_artifacts.map((artifact, index) => <li className="evidence-row" key={index}>
          <div className="row-heading">
            <SafeLink href={artifact.url}>{humanize(artifact.kind)} <span className="mono">{artifact.kind === "commit" ? artifact.ref.slice(0, 7) :
              artifact.kind === "pull_request" ? "#" + artifact.ref : artifact.ref}</span> ↗</SafeLink>
            <Pill tone="unknown">{humanize(artifact.match_confidence)}</Pill>
          </div>
          <span><PlainText text={artifact.title_or_message}/></span>
          <span className="row-meta">{artifact.match_reason} · <span className="mono">{artifact.repo}</span></span>
        </li>)}</ul> : <Empty>No linked artifacts.</Empty>}
      </section>
      <section className="drawer-section">
        <h3>Handoff history</h3>
        {handoffs.length ? <ol className="drawer-history">{handoffs.map((entry, index) => <li key={index}>
          <div className="row-heading"><strong>{humanize(entry.action)}</strong><Time iso={entry.ts}/></div>
          <span className="row-meta">{entry.actor}{entry.to_assignee ? " → " + entry.to_assignee : ""}
            {entry.to_status ? " · " + humanize(entry.to_status) : ""}</span>
          <p className="plain"><PlainText text={entry.note}/></p>
        </li>)}</ol> : <Empty>No handoffs recorded.</Empty>}
      </section>
      <section className="drawer-section">
        <h3>Active alerts</h3>
        {alerts.length ? <ul className="rows">{alerts.map((alert) => <li className="evidence-row" key={alert.id}>
          <div className="row-heading"><strong>{alert.title}</strong><Pill tone={alert.severity}>{humanize(alert.severity)}</Pill></div>
          <span><PlainText text={alert.reason}/></span>
          <span className="row-meta"><PlainText text={alert.suggested_action}/></span>
        </li>)}</ul> : <Empty>No alerts on this task.</Empty>}
      </section>
      <section className="drawer-section">
        <h3>Clipboard helpers</h3>
        <CopyTools notify={notify} actions={[
          { label: "Review Prompt", text: () => copyTaskPrompt("review", fields) },
          { label: "Fix Prompt", text: () => copyTaskPrompt("fix", fields) },
          { label: "CLI Command", text: () => command ?? "", disabled: !command,
            disabledReason: "Available for an active legacy task with valid identifiers." },
        ]}/>
        {!command && <p className="row-meta">The CLI command is available for active legacy tasks with valid identifiers.</p>}
      </section>
      <div className="toast" role="status" hidden={!toast}>{toast}</div>
    </article>
  </Modal>;
}
