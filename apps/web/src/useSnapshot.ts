import { useCallback, useEffect, useRef, useState } from "react";
import type { DashboardSnapshot } from "../../../packages/shared/src/schema/snapshot.js";
import type { SnapshotProvider } from "./providers/snapshot.js";

export function useSnapshot(provider: SnapshotProvider) {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const active = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setLoading(true);
    try {
      const next = await provider.load(AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]));
      if (!request.signal.aborted) {
        setSnapshot(next);
        setError(undefined);
      }
    } catch (reason) {
      if (!request.signal.aborted) setError(reason instanceof TypeError ? "The snapshot connection failed." :
        reason instanceof DOMException ? "The snapshot request timed out." :
        reason instanceof Error ? reason.message : "The snapshot request failed.");
    } finally {
      if (active.current === request) {
        active.current = null;
        setLoading(false);
      }
    }
  }, [provider]);

  useEffect(() => {
    void refresh();
    return () => {
      const pending = active.current;
      active.current = null;
      pending?.abort();
    };
  }, [refresh]);

  const populated = !!snapshot && !!(snapshot.agents.length || snapshot.tasks.length || snapshot.repositories.length || snapshot.errors.length);
  const interval = populated ? snapshot.expected_refresh_seconds : 3;
  useEffect(() => {
    if (provider.mode !== "local") return;
    const timer = window.setInterval(() => { void refresh(); }, interval * 1000);
    return () => window.clearInterval(timer);
  }, [provider.mode, refresh, interval]);

  return { snapshot, error, loading, refresh };
}
