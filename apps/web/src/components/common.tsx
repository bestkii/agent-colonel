import { Fragment, useCallback, useState, type ReactNode } from "react";
import { formatTime, humanize, taskLabels, taskState, type Task } from "../presentation.js";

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
  return <Pill tone={state}>{taskLabels[state]}</Pill>;
}

export function Time({ iso, children }: { iso: string; children?: ReactNode }) {
  return <time dateTime={iso} title={formatTime(iso)}>{children ?? formatTime(iso)}</time>;
}

export function TaskButton({ task, onOpen }: { task: Task; onOpen: (task: Task) => void }) {
  return <button className="task-row" type="button" onClick={() => onOpen(task)}>
    <span><span className="row-title">{task.title}</span><span className="row-meta mono">{task.id}</span></span>
    <TaskStatus task={task}/>
    <span className="chevron" aria-hidden="true">›</span>
  </button>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function CopyTools({ actions, notify }: {
  actions: { label: string; text: () => string; disabled?: boolean; disabledReason?: string }[];
  notify: (message: string) => void;
}) {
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
      notify(label + " copied.");
    } catch {
      setFallback({ label, text });
    }
  }
  return <>
    <div className="button-group">
      {actions.map(({ label, text, disabled, disabledReason }) =>
        <button key={label} type="button" className="button" disabled={disabled} title={disabledReason}
          onClick={() => { void copy(label, text); }}>Copy {label}</button>)}
    </div>
    {fallback && <div className="copy-fallback">
      <label>
        Clipboard unavailable. Press Ctrl+C or Command+C to copy the selected text.
        <textarea key={fallback.label} readOnly value={fallback.text} rows={4}
          ref={selectFallback}
          onCopy={() => { notify(fallback.label + " copied."); }}/>
      </label>
    </div>}
  </>;
}

export function DiagnosticCode({ code }: { code: string }) {
  return <span className="mono" title={code}>{humanize(code.toLowerCase())}</span>;
}
