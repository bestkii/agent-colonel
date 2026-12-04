import { useState } from "react";
import type { DashboardSnapshot } from "../../../../packages/shared/src/schema/snapshot.js";
import { useText } from "../i18n.js";
import { DiagnosticCode, Pill, PlainText, Time, Vocabulary } from "./common.js";
import { Modal } from "./Modal.js";

export function DataHealth({ errors, loadError }: { errors: DashboardSnapshot["errors"]; loadError?: string }) {
  const t = useText();
  const [open, setOpen] = useState(false);
  const count = errors.length;
  const close = () => setOpen(false);
  return <>
    <button type="button" className="button health-pill" onClick={() => setOpen(true)}
      aria-haspopup="dialog" title={loadError ? t("Refresh error") : t("Data Health")}>
      <span className="signal" aria-hidden="true" data-tone={count || loadError ? "medium" : "completed"}/>
      {t("Health")} · {count}{loadError && <><span aria-hidden="true">!</span><span className="visually-hidden"> {t("Refresh error")}</span></>}
    </button>
    {open && <Modal titleId="health-title" className="quick-dialog health-dialog" close={close}>
      <section className="quick-content">
        <header className="panel-head"><h2 id="health-title">{t("Data Health")} · {count}</h2>
          <button className="button icon-button" type="button" aria-label={t("Close diagnostics")} onClick={close}>×</button>
        </header>
        {loadError && <p role="alert">{loadError}</p>}
        {count ? <ul className="rows">{errors.map((issue, index) => <li className="evidence-row" key={index}>
          <div className="row-heading"><strong><DiagnosticCode code={issue.code}/></strong>
            <Pill tone={issue.severity === "error" ? "high" : issue.severity === "warning" ? "medium" : "info"}><Vocabulary value={issue.severity}/></Pill></div>
          <span><PlainText text={issue.message}/></span>
          <span className="row-meta mono">{issue.scope} · <Time iso={issue.observed_at}/></span>
        </li>)}</ul> : !loadError && <p>{t("No diagnostics in this snapshot.")}</p>}
      </section>
    </Modal>}
  </>;
}
