"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { formatDay, num } from "@/lib/format";
import type { Insights } from "@/lib/types";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { ChartCard, LegendItem } from "./ChartCard";
import { AXIS_TICK, ChartTip, GRID_STROKE, tipRow } from "./ChartTip";

// Kits (accent) on top of the other jobs that passed the filter (gray). Raw collected counts are left out of the bars:
// thousands of off-target postings (day 1: 2,807) would flatten everything else; the total is in the subtitle.
const KITS = "#2563eb";
const REST = "#cbd5e1";

const config = {
  kits: { label: "Apply kits", color: KITS },
  rest: { label: "Passed filter", color: REST },
} satisfies ChartConfig;

type Row = Insights["daily"][number] & { rest: number; label: string };

/** Jobs per day (last 30 days): passed the filter, with the ones that became apply kits highlighted. */
export function DailyChart({ daily, className }: { daily: Insights["daily"]; className?: string }) {
  const data: Row[] = daily.map((d) => ({ ...d, rest: Math.max(0, d.passed - d.kits), label: formatDay(d.date) }));
  const collected = daily.reduce((a, d) => a + d.collected, 0);
  const passed = daily.reduce((a, d) => a + d.passed, 0);
  const kits = daily.reduce((a, d) => a + d.kits, 0);
  const last7 = daily.slice(-7).reduce((a, d) => a + d.kits, 0);
  const takeaway = collected
    ? `${num(collected)} collected in 30 days, ${num(passed)} passed the filter, ${num(kits)} became apply kits (${last7} in the last 7 days).`
    : "No jobs collected in the last 30 days.";

  return (
    <ChartCard
      title="Jobs per day"
      takeaway={takeaway}
      className={className}
      legend={
        <>
          <LegendItem color={KITS} label="Apply kits" />
          <LegendItem color={REST} label="Passed filter" />
        </>
      }
      table={{
        columns: [{ label: "Day" }, { label: "Collected", numeric: true }, { label: "Passed filter", numeric: true }, { label: "Kits", numeric: true }, { label: "Applied", numeric: true }],
        rows: [...daily].reverse().map((d) => [formatDay(d.date, true), d.collected, d.passed, d.kits, d.applied]),
      }}
    >
      <ChartContainer config={config} className="aspect-auto h-60 w-full sm:h-64" initialDimension={{ width: 600, height: 256 }}>
        <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke={GRID_STROKE} />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#cbd5e1" }} tick={AXIS_TICK} interval="preserveStartEnd" minTickGap={28} tickMargin={8} />
          <YAxis tickLine={false} axisLine={false} tick={AXIS_TICK} allowDecimals={false} width={40} />
          <ChartTooltip
            cursor={{ fill: "rgb(148 163 184 / 0.12)" }}
            content={({ active, payload }) => {
              const r = active ? tipRow<Row>(payload) : null;
              if (!r) return null;
              return (
                <ChartTip
                  heading={formatDay(r.date, true)}
                  rows={[
                    { label: "collected", value: num(r.collected), color: REST },
                    { label: "passed filter", value: num(r.passed) },
                    { label: "apply kits", value: num(r.kits), color: KITS },
                    { label: "applied", value: num(r.applied) },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="kits" stackId="a" fill="var(--color-kits)" maxBarSize={20} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
          <Bar dataKey="rest" stackId="a" fill="var(--color-rest)" maxBarSize={20} radius={[4, 4, 0, 0]} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
        </BarChart>
      </ChartContainer>
    </ChartCard>
  );
}
