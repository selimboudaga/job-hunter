"use client";

import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, XAxis, YAxis } from "recharts";
import { num, pct } from "@/lib/format";
import type { Insights } from "@/lib/types";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { ChartCard, LegendItem } from "./ChartCard";
import { AXIS_TICK, ChartTip, GRID_STROKE, tipRow } from "./ChartTip";

// Bands match the score pills: below review (gray), review band (indigo), auto-send (emerald). Validated set.
const LOW = "#94a3b8";
const MID = "#4f46e5";
const HIGH = "#059669";

const config = { count: { label: "Jobs" } } satisfies ChartConfig;

type Row = { mid: number; from: number; to: number; count: number; color: string };

export function ScoreHistogram({ insights, className }: { insights: Insights; className?: string }) {
  const { review, autoSend } = insights.thresholds;
  const buckets = insights.scoreBuckets;
  const total = buckets.reduce((a, b) => a + b.count, 0);
  // A bucket takes the band of its upper end (50–59 contains the review threshold 55, so it reads as "reachable").
  const color = (from: number, to: number) => (from >= autoSend ? HIGH : to >= review ? MID : LOW);
  const data: Row[] = buckets.map((b) => ({ ...b, mid: (b.from + Math.min(b.to, 99) + 1) / 2, color: color(b.from, b.to) }));
  const below = buckets.filter((b) => b.to < review).reduce((a, b) => a + b.count, 0);
  const { kits, scored } = insights.totals;

  const takeaway = total
    ? `${pct(below / total)} of scored jobs land below ${Math.floor(review / 10) * 10}, so only ${num(kits)} of ${num(scored)} reached the review threshold (${review}) and got a kit.`
    : "No scored jobs yet.";

  return (
    <ChartCard
      title="Score distribution"
      takeaway={takeaway}
      className={className}
      legend={
        <>
          <LegendItem color={LOW} label={`Below ${review}`} />
          <LegendItem color={MID} label={`Review (${review}+)`} />
          <LegendItem color={HIGH} label={`Auto-send (${autoSend}+)`} />
        </>
      }
      table={{
        columns: [{ label: "Score" }, { label: "Jobs", numeric: true }, { label: "Share", numeric: true }],
        rows: buckets.map((b) => [`${b.from}–${b.to}`, b.count, total ? pct(b.count / total) : "–"]),
      }}
    >
      <ChartContainer config={config} className="aspect-auto h-60 w-full sm:h-64" initialDimension={{ width: 600, height: 256 }}>
        <BarChart data={data} margin={{ top: 22, right: 8, bottom: 0, left: -12 }} barCategoryGap="18%">
          <CartesianGrid vertical={false} stroke={GRID_STROKE} />
          <XAxis
            dataKey="mid"
            type="number"
            domain={[0, 100]}
            ticks={[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]}
            tickLine={false}
            axisLine={{ stroke: "#cbd5e1" }}
            tick={AXIS_TICK}
            tickMargin={8}
          />
          <YAxis tickLine={false} axisLine={false} tick={AXIS_TICK} allowDecimals={false} width={44} />
          <ChartTooltip
            cursor={{ fill: "rgb(148 163 184 / 0.12)" }}
            content={({ active, payload }) => {
              const r = active ? tipRow<Row>(payload) : null;
              if (!r) return null;
              return (
                <ChartTip
                  heading={`Score ${r.from}–${r.to}`}
                  rows={[
                    { label: "jobs", value: num(r.count), color: r.color },
                    { label: "of scored", value: total ? pct(r.count / total) : "–" },
                  ]}
                />
              );
            }}
          />
          <ReferenceLine
            x={review}
            stroke="#64748b"
            strokeDasharray="3 3"
            label={{ value: `Review ${review}`, position: "top", fill: "#475569", fontSize: 11, dx: -22 }}
          />
          <ReferenceLine
            x={autoSend}
            stroke="#047857"
            strokeDasharray="3 3"
            label={{ value: `Auto-send ${autoSend}`, position: "top", fill: "#047857", fontSize: 11, dx: 30 }}
          />
          <Bar dataKey="count" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.from} fill={d.color} />
            ))}
          </Bar>
        </BarChart>
      </ChartContainer>
    </ChartCard>
  );
}
