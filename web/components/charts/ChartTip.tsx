/** Tooltip box for charts: heading, then rows where the value leads (bold) and the series name follows, keyed by a short line. */
export function ChartTip({ heading, rows }: { heading: string; rows: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="min-w-40 rounded-xl border border-slate-200/80 bg-white/95 px-3 py-2.5 text-xs shadow-lg shadow-slate-900/5 backdrop-blur">
      <p className="mb-1.5 font-medium text-slate-500">{heading}</p>
      <div className="space-y-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center gap-2">
            <span aria-hidden className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: r.color ?? "transparent" }} />
            <span className="font-semibold text-slate-900 tabular-nums">{r.value}</span>
            <span className="text-slate-500">{r.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Pull the data row behind a Recharts tooltip. */
export function tipRow<T>(payload: ReadonlyArray<{ payload?: unknown }> | undefined): T | null {
  const p = payload?.[0]?.payload;
  return p ? (p as T) : null;
}

export const AXIS_TICK = { fill: "#64748b", fontSize: 11 } as const;
export const GRID_STROKE = "#eef0f4";
