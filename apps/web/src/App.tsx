import { useEffect, useState } from "react";
import { initialLanguage, LanguageContext, languageKey, languageLabels, useText } from "./i18n.js";
import { isSnapshotStale } from "../../../packages/shared/src/engine/snapshot.js";
import { DataHealth } from "./components/DataHealth.js";
import { Inspector } from "./components/Inspector.js";
import { Modal } from "./components/Modal.js";
import { Empty, TaskButton, Time } from "./components/common.js";
import { formatAge, taskLabels, taskState, type Task } from "./presentation.js";
import type { SnapshotProvider } from "./providers/snapshot.js";
import { useSnapshot } from "./useSnapshot.js";
import { Agents } from "./views/Agents.js";
import { Overview } from "./views/Overview.js";
import { Projects } from "./views/Projects.js";
import { Protocol } from "./views/Protocol.js";

const views = {
  overview: { title: "Overview", icon: "▦", caption: "Task decisions and activity across repositories." },
  agents: { title: "Agents", icon: "◎", caption: "Assignments, review queues, and linked task activity." },
  projects: { title: "Projects", icon: "▱", caption: "Repository status, Git evidence, and mapped tasks." },
  protocol: { title: "Protocol & Setup", icon: "≡", caption: "Execution modes, Hub rules, and setup." },
} as const;
type View = keyof typeof views;
const themes = ["System", "Light", "Dark"] as const;
type Theme = typeof themes[number];
const themeKey = "colonel.theme";

function selectedView(): View {
  const hash = window.location.hash.slice(1);
  return Object.hasOwn(views, hash) ? hash as View : "overview";
}

function selectedTheme(): Theme {
  try {
    const existing = localStorage.getItem(themeKey);
    if (existing === "Light" || existing === "Dark") return existing;
  } catch {
    // View preferences can be used for this visit even without storage.
  }
  return "System";
}

function QuickFilter({ tasks, close, open, now }: { tasks: Task[]; close: () => void; open: (task: Task) => void; now: number }) {
  const t = useText();
  const [query, setQuery] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = tasks.filter((task) => {
    const searchable = [task.id, task.title, task.repo, task.assignee, taskLabels[taskState(task)], t(taskLabels[taskState(task)])].join(" ").toLowerCase();
    return terms.every((word) => searchable.includes(word));
  });
  return <Modal titleId="quick-filter-title" className="quick-dialog" close={close} initialFocus='input[type="search"]'>
    <section className="quick-content">
      <div className="row-heading"><h2 id="quick-filter-title">{t("Quick filter")}</h2>
        <button className="button icon-button" type="button" aria-label={t("Close quick filter")} onClick={close}>×</button></div>
      <input type="search" placeholder={t("Task ID, title, repository or status")} aria-label={t("Filter tasks")} value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}/>
      <p className="row-meta">{t(matches.length === 1 ? "{n} task" : "{n} tasks", { n: matches.length })}</p>
      {matches.length ? <ul className="rows">{matches.slice(0, 30).map((task, index) =>
        <li key={task.id + index}><TaskButton task={task} onOpen={open} now={now}/></li>)}</ul> : <Empty>{t("No matching tasks.")}</Empty>}
      {matches.length > 30 && <p className="row-meta">{t("Showing 30 results. Narrow the filter to see other tasks.")}</p>}
    </section>
  </Modal>;
}

export function App({ provider }: { provider: SnapshotProvider }) {
  const [language, setLanguage] = useState(initialLanguage);
  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    try { localStorage.setItem(languageKey, language); } catch { /* Preference applies for this visit. */ }
  }, [language]);
  return <LanguageContext.Provider value={language}>
    <Dashboard provider={provider} setLanguage={setLanguage} language={language}/>
  </LanguageContext.Provider>;
}

function Dashboard({ provider, language, setLanguage }: {
  provider: SnapshotProvider; language: keyof typeof languageLabels; setLanguage: (language: keyof typeof languageLabels) => void;
}) {
  const t = useText();
  const { snapshot, error, loading, refresh } = useSnapshot(provider);
  const [view, setView] = useState(selectedView);
  const [theme, setTheme] = useState(selectedTheme);
  const [now, setNow] = useState(Date.now);
  const [quick, setQuick] = useState(false);
  const [selected, setSelected] = useState<Task>();
  const [toast, setToast] = useState({ text: "", revision: 0 });
  const task = snapshot?.tasks.find((item) => item === selected) ??
    snapshot?.tasks.find((item) => item.id === selected?.id && item.repo === selected?.repo);
  const stale = snapshot && isSnapshotStale(snapshot, new Date(now).toISOString());
  const notify = (text: string) => setToast((previous) => ({ text, revision: previous.revision + 1 }));

  useEffect(() => {
    document.documentElement.dataset.theme = theme.toLowerCase();
    try { localStorage.setItem(themeKey, theme); } catch { /* Preference applies for this visit. */ }
  }, [theme]);

  useEffect(() => {
    const ticker = window.setInterval(() => setNow(Date.now()), 1000);
    const navigate = () => setView(selectedView());
    window.addEventListener("hashchange", navigate);
    return () => {
      window.clearInterval(ticker);
      window.removeEventListener("hashchange", navigate);
    };
  }, []);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!task) setQuick(true);
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [task]);

  useEffect(() => {
    if (!toast.text) return;
    const timer = window.setTimeout(() => setToast({ text: "", revision: toast.revision }), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function open(item: Task) {
    setQuick(false);
    setSelected(item);
  }

  return <div className="shell">
    <a className="skip-link" href="#dashboard" onClick={(event) => {
      event.preventDefault();
      document.getElementById("dashboard")?.focus();
    }}>{t("Skip to content")}</a>
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span><div>
        <strong>Agent Colonel</strong><span>{t("Mission Control")}</span></div></div>
      <nav aria-label={t("Primary navigation")}>
        {(Object.keys(views) as View[]).map((id) => <a key={id} href={"#" + id} aria-current={view === id ? "page" : undefined}>
          <span className="nav-icon" aria-hidden="true">{views[id].icon}</span>{t(views[id].title)}</a>)}
      </nav>
      <div className="sidebar-footer">
        <span className="theme-label">{t("Appearance")}</span>
        <div className="segmented theme" role="group" aria-label={t("Appearance")}>
          {themes.map((option) => <button type="button" key={option} aria-pressed={theme === option}
            onClick={() => setTheme(option)}>{t(option)}</button>)}
        </div>
        <div className="segmented language" role="group" aria-label={t("Interface language")}>
          {(["en", "zh"] as const).map((option) => <button type="button" key={option}
            lang={option === "zh" ? "zh-CN" : "en"} aria-pressed={language === option}
            onClick={() => setLanguage(option)}>{languageLabels[option]}</button>)}
        </div>
      </div>
    </aside>
    <main id="dashboard" tabIndex={-1}>
      <div className="main-wrap">
        <div className="toolbar">
          <span className="mode-label"><i className="signal" data-tone="building" aria-hidden="true"/>
            {t(provider.mode === "local" ? "Local workspace" : "Public snapshot")}</span>
          <div className="toolbar-actions">
            <DataHealth errors={snapshot?.errors ?? []} loadError={error}/>
            <button type="button" className="button search" onClick={() => setQuick(true)}>{t("Quick filter")}
              <kbd aria-hidden="true">{/Mac/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd></button>
            <button type="button" className="button refresh" onClick={() => { void refresh(); }}
              disabled={loading} aria-label={t("Refresh snapshot")} title={t("Refresh snapshot")}>↻</button>
          </div>
        </div>
        <header className="page-head">
          <div><h1>{t(views[view].title)}</h1><p>{t(views[view].caption)}</p></div>
          <div className="snapshot-age" data-stale={stale || undefined}>
            <strong>{t("Snapshot Age")}</strong>
            {snapshot ? <Time iso={snapshot.generated_at}>{t("Updated {age}", { age: formatAge(snapshot.generated_at, now, language) })}</Time> :
              <span>{t(loading ? "Loading snapshot" : "Snapshot unavailable")}</span>}
          </div>
        </header>
        {stale && <p className="stale-banner" role="status">{t("This snapshot is stale. Activity may have changed since the last refresh.")}</p>}
        {view === "protocol" ? <Protocol notify={notify}/> : snapshot ?
          view === "overview" ? <Overview snapshot={snapshot} open={open} now={now}/> :
          view === "agents" ? <Agents snapshot={snapshot} open={open} now={now}/> :
          <Projects snapshot={snapshot} open={open} now={now}/> :
          <section className="card"><Empty>{loading ? t("Loading snapshot") : error ?? t("Snapshot unavailable")}</Empty></section>}
      </div>
    </main>
    {quick && <QuickFilter tasks={snapshot?.tasks ?? []} close={() => setQuick(false)} open={open} now={now}/>}
    {task && snapshot && <Inspector key={task.id} task={task} snapshot={snapshot} close={() => setSelected(undefined)}
      notify={notify} toast={toast.text}/>}
    {!task && <div className="toast" role="status" hidden={!toast.text}>{toast.text}</div>}
  </div>;
}
