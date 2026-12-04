import { useState, type ReactNode } from "react";
import { HUB_TRANSITIONS } from "../../../../packages/shared/src/engine/validate-hub.js";
import agreements from "../../../../templates/protocol/AGENTS.md?raw";
import claude from "../../../../templates/protocol/CLAUDE.md?raw";
import antigravity from "../../../../templates/protocol/antigravity-rules.md?raw";
import cursor from "../../../../templates/protocol/cursor.mdc?raw";
import transitions from "../../../../templates/protocol/TRANSITIONS.md?raw";
import { useText } from "../i18n.js";
import { CopyTools } from "../components/common.js";

const sections = ["Execution modes", "Transitions", "Git links", "Setup"] as const;
const templates = { "AGENTS.md": agreements, "CLAUDE.md": claude, "antigravity-rules.md": antigravity, "cursor.mdc": cursor,
  "TRANSITIONS.md": transitions };

function CodeText({ text, tokens }: { text: string; tokens: readonly string[] }) {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const next = tokens.map((token) => ({ token, index: text.indexOf(token, cursor) }))
      .filter(({ index }) => index >= 0).toSorted((a, b) => a.index - b.index || b.token.length - a.token.length)[0];
    if (!next) { nodes.push(text.slice(cursor)); break; }
    nodes.push(text.slice(cursor, next.index), <code key={next.index}>{next.token}</code>);
    cursor = next.index + next.token.length;
  }
  return <>{nodes}</>;
}

export function Protocol({ notify }: { notify: (message: string) => void }) {
  const t = useText();
  const [section, setSection] = useState<(typeof sections)[number]>("Execution modes");
  const [template, setTemplate] = useState<keyof typeof templates>("AGENTS.md");
  return <section className="card panel protocol">
    <div className="segmented" role="group" aria-label={t("Protocol sections")}>
      {sections.map((item) => <button key={item} type="button" aria-pressed={section === item} onClick={() => setSection(item)}>{t(item)}</button>)}
    </div>
    {section === "Execution modes" && <div className="protocol-content mode-grid">
      <article><h2>{t("Direct Solo Mode")}</h2><code>return_to: null</code>
        <p><CodeText text={t("Default for routine, low-risk work. One agent implements and verifies the task, then uses complete to move from in_progress to done with no reviewer token cost.")} tokens={["complete","in_progress","done"]}/></p></article>
      <article><h2>{t("Opt-In Peer-Review Mode")}</h2><code>{"return_to: <reviewer>"}</code>
        <p>{t("Use for owner-requested review and high-risk, security, or architecture work. The builder hands off to review. The reviewer requests changes only for P1 defects and records P2 findings as optional follow-up.")}</p></article>
    </div>}
    {section === "Transitions" && <div className="protocol-content">
      <h2>{t("Frozen Hub transition table")}</h2>
      <p>{t("Record one action per revision. Use UTC timestamps and keep the handoff log in chronological order. Assign a claimant only while the task is in progress.")}</p>
      <table>
        <thead><tr><th scope="col">{t("Action")}</th><th scope="col">{t("From")}</th><th scope="col">{t("To")}</th></tr></thead>
        <tbody>{Object.entries(HUB_TRANSITIONS).map(([action, transition]) => <tr key={action}>
          <th scope="row"><code>{action}</code></th><td><code>{transition.from.map((status) => status ?? t("Initial")).join(", ")}</code></td>
          <td><code>{transition.to}</code></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {section === "Git links" && <div className="protocol-content">
      <h2>{t("Git Task-ID rules")}</h2>
      <ul className="list">
        <li><CodeText text={t("Use owner/repo and specify branch, PR number, or commit SHA when known.")} tokens={["owner/repo"]}/></li>
        <li>{t("Put the Task ID in the branch name, pull request title or body, or commit headline. Branch Task-ID matching ignores case.")}</li>
        <li>{t("The inspector shows each match reason. Commit message mentions and hashes or PR numbers found only in handoff notes can infer a link.")}</li>
      </ul>
    </div>}
    {section === "Setup" && <div className="protocol-content">
      <h2>{t("Quickstart")}</h2><p>{t("Run the scaffolder from your Hub repository.")}</p>
      <pre>npx agent-colonel init</pre>
      <CopyTools actions={[{ label: t("quickstart"), text: () => "npx agent-colonel init" }]} notify={notify}/>
      <p><CodeText text={t("Run npx agent-colonel validate . to check the Hub. Point colonel serve at a local config to open Mission Control.")} tokens={["npx agent-colonel validate .","colonel serve"]}/></p>
    </div>}
    <details className="template-viewer">
      <summary>{t("Governance templates")}</summary>
      <label>{t("Template")} <select value={template} onChange={(event) => setTemplate(event.currentTarget.value as keyof typeof templates)}>
        {Object.keys(templates).map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <pre>{templates[template]}</pre>
    </details>
  </section>;
}
