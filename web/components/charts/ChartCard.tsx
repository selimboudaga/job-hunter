"use client";

import { useState } from "react";
import { ChartColumn, Table2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Panel, PanelHeader } from "../common";

export interface TableView {
  columns: { label: string; numeric?: boolean }[];
  rows: (string | number)[][];
}

/**
 * A chart in a panel: title, a one-line plain-English takeaway, the chart, and (when `table` is given) a toggle to a
 * table view of the same numbers, so no value is only reachable through a tooltip.
 */
export function ChartCard({
  title,
  takeaway,
  table,
  legend,
  className,
  children,
}: {
  title: string;
  takeaway?: React.ReactNode;
  table?: TableView;
  legend?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Panel className={cn("flex flex-col", className)}>
      <PanelHeader
        title={title}
        description={takeaway}
        action={
          table && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-pressed={asTable}
                  aria-label={asTable ? "Show chart" : "Show as table"}
                  onClick={() => setAsTable((v) => !v)}
                  className="flex size-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                >
                  {asTable ? <ChartColumn className="size-4" /> : <Table2 className="size-4" />}
                </button>
              </TooltipTrigger>
              <TooltipContent>{asTable ? "Show chart" : "Show as table"}</TooltipContent>
            </Tooltip>
          )
        }
      />
      {legend && !asTable && <div className="-mt-1 flex flex-wrap gap-x-4 gap-y-1 px-5 pb-3">{legend}</div>}
      <div className="min-w-0 flex-1 px-5 pb-5">
        {asTable && table ? (
          <div className="max-h-80 overflow-auto rounded-xl border border-slate-200/70">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  {table.columns.map((c) => (
                    <th key={c.label} scope="col" className={cn("px-3 py-2 font-medium text-slate-500", c.numeric ? "text-right" : "text-left")}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {table.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <td key={j} className={cn("px-3 py-1.5 text-slate-700", table.columns[j]?.numeric && "text-right tabular-nums")}>
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
    </Panel>
  );
}

/** Legend entry: a swatch shaped like the mark (rect for bars) + a text label in text ink. */
export function LegendItem({ color, label, shape = "rect" }: { color: string; label: string; shape?: "rect" | "line" }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
      <span aria-hidden className={shape === "rect" ? "size-2.5 rounded-[3px]" : "h-0.5 w-3 rounded-full"} style={{ background: color }} />
      {label}
    </span>
  );
}
