"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReportData, ReportViewer } from "@/lib/reporting/types";

/**
 * The report data for a period, re-read when the page is returned to. Data is only handed over
 * for the period asked for, so one day's figures are never shown under another's date.
 */
export function useReport(from: string, to: string, employeeId?: string) {
  const key = `${from}|${to}|${employeeId ?? ""}`;
  const [state, setState] = useState<{ key: string; data: ReportData | null; error: string | null }>({ key: "", data: null, error: null });
  const [viewer, setViewer] = useState<ReportViewer | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const [start, end, person] = key.split("|");
    let data: ReportData | null = null;
    let error: string | null = null;
    try {
      const query = new URLSearchParams({ from: start, to: end, ...(person ? { employee: person } : {}) });
      const response = await fetch(`/api/reports?${query}`, { cache: "no-store" });
      const reply = (await response.json().catch(() => null)) as { ok?: boolean; data?: ReportData; message?: string } | null;
      if (response.ok && reply?.data) data = reply.data;
      else error = reply?.message ?? "The report could not be loaded.";
    } catch {
      error = "Could not reach the server. Check your connection and try again.";
    }
    // A slower answer for an earlier period is ignored.
    if (turn !== latest.current) return;
    if (data) setViewer(data.viewer);
    // A failed refresh keeps what is already on screen.
    setState((previous) => ({ key, data: data ?? (previous.key === key ? previous.data : null), error }));
  }, [key]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set only after the request resolves
    void load();
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load]);

  const current = state.key === key;
  return { data: current ? state.data : null, error: current ? state.error : null, loading: !current, viewer, reload: load };
}
