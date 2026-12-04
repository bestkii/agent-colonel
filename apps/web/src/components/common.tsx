import { Fragment, useCallback, useState, type ReactNode } from "react";
import { translateKnown, useLanguage, useText } from "../i18n.js";
import { formatAge, formatTime, humanize, taskLabels, taskState, type Task } from "../presentation.js";

export function SafeLink({ href, children }: { href: string; children: ReactNode }) {
  const valid = URL.canParse(href) && /^https?:\/\//i.test(href) && ["http:", "https:"].includes(new URL(href).protocol);
  return valid ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <>{children}</>;
}

export function PlainText({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"`]+)/gi);
  return <>{parts.map((part, index) => {
    if (index % 2 === 0) return <Fragment key={index}>{part}</Fragment>;
    const href = part.replace(/[),.!?;:\]}]+$/, "");
    return <Fragment key={index}><SafeLink href={href}>{href}</SafeLink>{part.slice(href.length)}</Fragment>;
  })}</>;
}

export function Pill({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className="pill" data-tone={tone}>{children}</span>;
}

export function TaskStatus({ task }: { task: Task }) {
  const state = taskState(task);
  const t = useText();
  return <Pill tone={state}>{t(taskLabels[state])}</Pill>;
}

export function Time({ iso, children }: { iso: string; children?: ReactNode }) {
  const lang = useLanguage();
  return <time dateTime={iso} title={formatTime(iso, lang)}>{children ?? formatTime(iso, lang)}</time>;
}

export function ShortRepo({ repo }: { repo?: string | null }) {
  const t = useText();
  const name = repo?.split("/").at(-1);
  const compact = name && name.length > 15 ? name.slice(0, 3) + "…" + name.slice(-5) : name;
  return <span className="row-meta compact-repo truncate" title={repo ?? undefined}>{compact ?? t("Unassigned")}</span>;
}

export function Vocabulary({ value }: { value: string }) {
  const lang = useLanguage();
  return translateKnown(lang, humanize(value));
}

export function TaskButton({ task, onOpen, now, showRepo = true }: {
  task: Task; onOpen: (task: Task) => void; now: number; showRepo?: boolean;
}) {
  const lang = useLanguage();
  return <button className={showRepo ? "task-row compact-row" : "task-row compact-row without-repo"} type="button" onClick={() => onOpen(task)}>
    <span className="row-title truncate" title={task.title}>{task.title}</span>
    <TaskStatus task={task}/>
    {showRepo && <ShortRepo repo={task.repo}/>}
    <Time iso={task.updated_at}>{formatAge(task.updated_at, now, lang)}</Time>
  </button>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function CopyTools({ actions, notify }: {
  actions: { label: string; text: () => string; disabled?: boolean; disabledReason?: string }[];
  notify: (message: string) => void;
}) {
  const t = useText();
  const [fallback, setFallback] = useState<{ label: string; text: string }>();
  const selectFallback = useCallback((field: HTMLTextAreaElement | null) => {
    if (field && fallback) {
      field.focus();
      field.select();
    }
  }, [fallback]);
  async function copy(label: string, read: () => string) {
    const text = read();
    try {
      await navigator.clipboard.writeText(text);
      setFallback(undefined);
      notify(t("{label} copied.", { label }));
    } catch {
      setFallback({ label, text });
    }
  }
  return <>
    <div className="button-group">
      {actions.map(({ label, text, disabled, disabledReason }) =>
        <button key={label} type="button" className="button" disabled={disabled} title={disabledReason}
          onClick={() => { void copy(label, text); }}>{t("Copy {label}", { label })}</button>)}
    </div>
    {fallback && <div className="copy-fallback">
      <label>
        {t("Clipboard unavailable. Press Ctrl+C or Command+C to copy the selected text.")}
        <textarea key={fallback.label} readOnly value={fallback.text} rows={4}
          ref={selectFallback}
          onCopy={() => { notify(t("{label} copied.", { label: fallback.label })); }}/>
      </label>
    </div>}
  </>;
}

export function DiagnosticCode({ code }: { code: string }) {
  return <span className="mono" title={code}><Vocabulary value={code.toLowerCase()}/></span>;
}
