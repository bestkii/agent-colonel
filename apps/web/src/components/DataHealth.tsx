import type { DashboardSnapshot } from "../../../../packages/shared/src/schema/snapshot.js";
import { DiagnosticCode, Pill, PlainText, Time } from "./common.js";
import { humanize } from "../presentation.js";

export function DataHealth({ errors, loadError }: { errors: DashboardSnapshot["errors"]; loadError?: string }) {
  const count = errors.length;
  return <details className="card health">
    <summary>
      <span className="health-heading"><span className="signal" aria-hidden="true" data-tone={count || loadError ? "medium" : "completed"}/>
        <strong>Data Health</strong>
        <span>{count} snapshot {count === 1 ? "diagnostic" : "diagnostics"}{loadError ? " · Refresh error" : ""}</span>
      </span>
      <span className="health-chevron" aria-hidden="true">›</span>
    </summary>
    <div className="health-body">
      {loadError && <p role="alert">{loadError}</p>}
      {count ? <ul className="rows">{errors.map((issue, index) => <li className="evidence-row" key={index}>
        <div className="row-heading"><strong><DiagnosticCode code={issue.code}/></strong>
          <Pill tone={issue.severity === "error" ? "high" : issue.severity === "warning" ? "medium" : "info"}>{humanize(issue.severity)}</Pill></div>
        <span><PlainText text={issue.message}/></span>
        <span className="row-meta mono">{issue.scope} · <Time iso={issue.observed_at}/></span>
      </li>)}</ul> : !loadError && <p>No diagnostics in this snapshot.</p>}
    </div>
  </details>;
}
