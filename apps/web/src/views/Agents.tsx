import type { DashboardSnapshot } from "../../../../packages/shared/src/schema/snapshot.js";
import { useLanguage, useText } from "../i18n.js";
import { Empty, TaskButton, Time, Vocabulary } from "../components/common.js";
import { formatAge, taskLabels, taskState, type Task } from "../presentation.js";

const lanes = ["building", "reviewing", "review_accepted", "changes_requested", "queued", "awaiting_review", "blocked"] as const;

export function Agents({ snapshot, open, now }: { snapshot: DashboardSnapshot; open: (task: Task) => void; now: number }) {
  const t = useText();
  const lang = useLanguage();
  if (!snapshot.agents.length) return <section className="card"><Empty>{t("No agents in this snapshot.")}</Empty></section>;
  return <div className="agent-grid">{snapshot.agents.map((agent) => {
    const assigned = snapshot.tasks.filter((task) => task.assignee === agent.id);
    const initials = agent.display_name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
    const active = assigned.some((task) => task.phase === "building" || task.phase === "reviewing");
    return <section className="card agent-card" key={agent.id} aria-label={agent.display_name}>
      <header className="agent-head">
        <span className="avatar" aria-hidden="true">{initials}</span>
        <div><h2>{agent.display_name}</h2><p><Vocabulary value={agent.role}/></p></div>
      </header>
      <p className="agent-pulse"><span className="signal" data-tone={active ? "building" : "unknown"} aria-hidden="true"/>
        {agent.last_task_activity_at ? <>{t("Last task activity")} <Time iso={agent.last_task_activity_at}>
          {formatAge(agent.last_task_activity_at, now, lang)}</Time></>  : t("No linked task activity")}
      </p>
      {lanes.every((lane) => !assigned.some((task) => taskState(task) === lane)) && <Empty>{t("No open assignments.")}</Empty>}
      {lanes.map((lane) => {
        const tasks = assigned.filter((task) => taskState(task) === lane);
        if (!tasks.length) return null;
        return <div key={lane} className="agent-lane">
          <h3>{t(taskLabels[lane])} <span className="count">{tasks.length}</span></h3>
          <ul className="rows">{tasks.map((task, index) =>
            <li key={task.id + index}><TaskButton task={task} onOpen={open} now={now}/></li>)}</ul>
        </div>;
      })}
    </section>;
  })}</div>;
}
