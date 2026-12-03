import { useState } from "react";
import { HUB_TRANSITIONS } from "../../../../packages/shared/src/engine/validate-hub.js";
import agreements from "../../../../templates/protocol/AGENTS.md?raw";
import claude from "../../../../templates/protocol/CLAUDE.md?raw";
import antigravity from "../../../../templates/protocol/antigravity-rules.md?raw";
import cursor from "../../../../templates/protocol/cursor.mdc?raw";
import transitions from "../../../../templates/protocol/TRANSITIONS.md?raw";
import { CopyTools } from "../components/common.js";

const sections = ["Execution modes", "Transitions", "Git links", "Setup"] as const;
const templates = { "AGENTS.md": agreements, "CLAUDE.md": claude, "antigravity-rules.md": antigravity, "cursor.mdc": cursor,
  "TRANSITIONS.md": transitions };

export function Protocol({ notify }: { notify: (message: string) => void }) {
  const [section, setSection] = useState<(typeof sections)[number]>("Execution modes");
  const [template, setTemplate] = useState<keyof typeof templates>("AGENTS.md");
  return <section className="card panel protocol">
    <div className="segmented" role="group" aria-label="Protocol sections">
      {sections.map((item) => <button key={item} type="button" aria-pressed={section === item} onClick={() => setSection(item)}>{item}</button>)}
    </div>
    {section === "Execution modes" && <div className="protocol-content mode-grid">
      <article><h2>Direct Solo Mode</h2><code>return_to: null</code>
        <p>Default for routine, low-risk work. One agent implements and verifies the task, then uses <code>complete</code> to move
          from <code>in_progress</code> to <code>done</code> with no reviewer token cost.</p></article>
      <article><h2>Opt-In Peer-Review Mode</h2><code>{"return_to: <reviewer>"}</code>
        <p>Use for owner-requested review and high-risk, security, or architecture work. The builder hands off to <code>review</code>.
          The reviewer requests changes only for P1 defects and records P2 findings as optional follow-up.</p></article>
    </div>}
    {section === "Transitions" && <div className="protocol-content">
      <h2>Frozen Hub transition table</h2>
      <p>Record one action per revision. Use UTC timestamps and keep the handoff log in chronological order.
        Assign a claimant only while the task is in progress.</p>
      <table>
        <thead><tr><th scope="col">Action</th><th scope="col">From</th><th scope="col">To</th></tr></thead>
        <tbody>{Object.entries(HUB_TRANSITIONS).map(([action, transition]) => <tr key={action}>
          <th scope="row"><code>{action}</code></th><td><code>{transition.from.map((status) => status ?? "Initial").join(", ")}</code></td>
          <td><code>{transition.to}</code></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {section === "Git links" && <div className="protocol-content">
      <h2>Git Task-ID rules</h2>
      <ul className="list">
        <li>Use <code>owner/repo</code> and specify branch, PR number, or commit SHA when known.</li>
        <li>Put the Task ID in the branch name, pull request title or body, or commit headline. Branch Task-ID matching ignores case.</li>
        <li>The inspector shows each match reason. Commit message mentions and hashes or PR numbers found only in handoff notes can infer a link.</li>
      </ul>
    </div>}
    {section === "Setup" && <div className="protocol-content">
      <h2>Quickstart</h2><p>Run the scaffolder from your Hub repository.</p>
      <pre>npx agent-colonel init</pre>
      <CopyTools actions={[{ label: "quickstart", text: () => "npx agent-colonel init" }]} notify={notify}/>
      <p>Run <code>npx agent-colonel validate .</code> to check the Hub. Point <code>colonel serve</code> at a local config to open Mission Control.</p>
    </div>}
    <details className="template-viewer">
      <summary>Governance templates</summary>
      <label>Template <select value={template} onChange={(event) => setTemplate(event.currentTarget.value as keyof typeof templates)}>
        {Object.keys(templates).map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <pre>{templates[template]}</pre>
    </details>
  </section>;
}
