"use client";

import { num, pct } from "@/lib/format";
import type { Insights } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ChartCard } from "./ChartCard";

/** Ordinal indigo ramp for the 7 funnel stages (validated: monotone lightness, light end ≥ 2:1 on white). */
const FUNNEL_RAMP = ["#9ca9ff", "#8894ec", "#757fd5", "#626bbf", "#5057aa", "#3f4494", "#2f307f"];
const BAR = "#6366f1";

/** A bar that never vanishes: zero draws nothing, anything else at least 3px. */
function width(value: number, max: number) {
  if (!value || !max) return "0px";
  return `max(3px, ${(value / max) * 100}%)`;
}

/** Funnel as a meter list: stage, count, conversion from the previous stage, bar (linear scale). */
export function FunnelBars({ funnel, compact }: { funnel: Insights["funnel"]; compact?: boolean }) {
  const max = Math.max(1, ...funnel.map((f) => f.count));
  return (
    <ol className={cn(compact ? "space-y-3" : "space-y-3.5")}>
      {funnel.map((f, i) => {
        const prev = i > 0 ? funnel[i - 1].count : 0;
        const conv = i > 0 && prev > 0 ? pct(f.count / prev) : null;
        return (
          <li key={f.stage}>
            <Tooltip>
              <TooltipTrigger asChild>
                <div tabIndex={0} className="group rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40">
                  <div className="mb-1.5 flex items-baseline gap-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate text-slate-700">{f.stage}</span>
                    {conv && <span className="text-xs text-slate-400 tabular-nums">{conv}</span>}
                    <span className="w-14 text-right font-semibold text-slate-900 tabular-nums">{num(f.count)}</span>
                  </div>
                  <div className="h-2 w-full">
                    <div
                      className="h-full rounded-r-[4px] transition-opacity group-hover:opacity-80"
                      style={{ width: width(f.count, max), background: FUNNEL_RAMP[Math.min(i, FUNNEL_RAMP.length - 1)] }}
                    />
                  </div>
                </div>
              </TooltipTrigger>
              <TooltipContent side="top">
                {num(f.count)} {f.stage.toLowerCase()}
                {conv ? ` · ${conv} of ${funnel[i - 1].stage.toLowerCase()}` : ""}
              </TooltipContent>
            </Tooltip>
          </li>
        );
      })}
    </ol>
  );
}

export function FunnelCard({ insights, className, compact }: { insights: Insights; className?: string; compact?: boolean }) {
  const t = insights.totals;
  const takeaway = t.collected
    ? `${pct(t.kits / t.collected)} of collected jobs become an apply kit${t.applied ? `; ${pct(t.responseRate)} of applications got a reply` : ""}.`
    : "Nothing collected yet.";
  return (
    <ChartCard title="Funnel" takeaway={takeaway} className={className}>
      <FunnelBars funnel={insights.funnel} compact={compact} />
    </ChartCard>
  );
}

/** Ranked horizontal bars, one hue, figure at the end of each row (labels: text ink, never the bar color). */
export function RankedBars({ rows, total, emptyText = "No data yet." }: { rows: { label: string; value: number }[]; total?: number; emptyText?: string }) {
  if (!rows.length) return <p className="text-[13px] text-slate-500">{emptyText}</p>;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const sum = total ?? rows.reduce((a, r) => a + r.value, 0);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label}>
          <Tooltip>
            <TooltipTrigger asChild>
              <div tabIndex={0} className="group rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40">
                <div className="mb-1.5 flex items-baseline gap-2 text-[13px]">
                  <span className="min-w-0 flex-1 truncate text-slate-700">{r.label}</span>
                  {sum > 0 && <span className="text-xs text-slate-400 tabular-nums">{pct(r.value / sum)}</span>}
                  <span className="w-12 text-right font-semibold text-slate-900 tabular-nums">{num(r.value)}</span>
                </div>
                <div className="h-2 w-full">
                  <div className="h-full rounded-r-[4px] transition-opacity group-hover:opacity-80" style={{ width: width(r.value, max), background: BAR }} />
                </div>
              </div>
            </TooltipTrigger>
            <TooltipContent side="top">
              {r.label}: {num(r.value)}
              {sum > 0 ? ` (${pct(r.value / sum)})` : ""}
            </TooltipContent>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}

/** Per-source table: collected / passed / kits / avg score, with a thin bar for "passed". */
export function SourceTable({ rows }: { rows: Insights["bySource"] }) {
  if (!rows.length) return <p className="text-[13px] text-slate-500">No jobs yet.</p>;
  const max = Math.max(1, ...rows.map((r) => r.passed));
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="w-full min-w-[34rem] text-sm">
        <thead>
          <tr className="border-y border-slate-200/70 text-xs text-slate-500">
            <th scope="col" className="py-2.5 pr-3 pl-5 text-left font-medium">
              Source
            </th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">
              Collected
            </th>
            <th scope="col" className="w-[30%] px-3 py-2.5 text-left font-medium">
              Passed filter
            </th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">
              Kits
            </th>
            <th scope="col" className="py-2.5 pr-5 pl-3 text-right font-medium">
              Avg score
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.source} className="transition-colors hover:bg-slate-50/70">
              <td className="py-2.5 pr-3 pl-5 font-medium whitespace-nowrap text-slate-900">{r.source}</td>
              <td className="px-3 py-2.5 text-right text-slate-600 tabular-nums">{num(r.collected)}</td>
              <td className="px-3 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="w-10 shrink-0 text-right text-slate-900 tabular-nums">{num(r.passed)}</span>
                  <div className="h-1.5 flex-1">
                    <div className="h-full rounded-r-[4px]" style={{ width: width(r.passed, max), background: BAR }} />
                  </div>
                </div>
              </td>
              <td className="px-3 py-2.5 text-right font-medium text-slate-900 tabular-nums">{num(r.kits)}</td>
              <td className="py-2.5 pr-5 pl-3 text-right text-slate-600 tabular-nums">{r.avgScore ?? "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Tiny trend line: de-emphasis gray, last point in the accent. Decorative next to a stat value. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return null;
  const w = 96;
  const h = 28;
  const max = Math.max(1, ...values);
  const step = w / (values.length - 1);
  const pts = values.map((v, i) => [i * step, h - 3 - (v / max) * (h - 6)] as const);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg viewBox={`-4 0 ${w + 8} ${h}`} className={cn("h-7 w-24 overflow-visible", className)} aria-hidden>
      <path d={d} fill="none" stroke="#cbd5e1" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={3} fill="#4f46e5" stroke="#fff" strokeWidth={1.5} />
    </svg>
  );
}
