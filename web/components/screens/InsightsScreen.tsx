"use client";

import { api } from "@/lib/api";
import { formatTunis, num, pct } from "@/lib/format";
import type { Insights } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, Panel } from "../common";
import { FunnelCard, RankedBars, SourceTable } from "../charts/Bars";
import { ChartCard } from "../charts/ChartCard";
import { ScoreHistogram } from "../charts/ScoreHistogram";
import { useLoad, useNow } from "../hooks";
import { Page, PageHeader, RefreshButton } from "../shell/PageHeader";

const SKIPPED_ELIGIBILITY = ["US-only", "Restricted"];

function Totals({ t }: { t: Insights["totals"] }) {
  const items = [
    { label: "Collected", value: num(t.collected) },
    { label: "Passed filter", value: num(t.passed) },
    { label: "Scored by AI", value: num(t.scored) },
    { label: "Apply kits", value: num(t.kits) },
    { label: "Applied", value: num(t.applied) },
    { label: "Response rate", value: t.applied ? pct(t.responseRate) : "–" },
  ];
  return (
    <Panel className="grid grid-cols-2 divide-slate-100 sm:grid-cols-3 lg:grid-cols-6 lg:divide-x">
      {items.map((it, i) => (
        <div key={it.label} className={`px-5 py-4 ${i >= 2 ? "border-t border-slate-100 sm:border-t-0" : ""} ${i >= 3 ? "sm:border-t lg:border-t-0" : ""}`}>
          <p className="text-xs font-medium text-slate-500">{it.label}</p>
          <p className="mt-1 text-xl font-semibold tracking-tight text-slate-900">{it.value}</p>
        </div>
      ))}
    </Panel>
  );
}

function sourceTakeaway(rows: Insights["bySource"]): string {
  if (!rows.length) return "No sources yet.";
  const best = rows[0];
  const scored = rows.filter((r) => r.avgScore !== null && r.passed >= 5);
  const topScore = scored.sort((a, b) => (b.avgScore ?? 0) - (a.avgScore ?? 0))[0];
  const dead = rows.filter((r) => r.collected > 0 && r.passed === 0).map((r) => r.source);
  let s = `${best.source} brings the most jobs that pass the filter (${num(best.passed)})`;
  if (topScore && topScore.source !== best.source) s += `; ${topScore.source} has the best average score (${topScore.avgScore})`;
  s += ".";
  if (dead.length) s += ` Nothing from ${dead.join(", ")} passed yet.`;
  return s;
}

export function InsightsScreen() {
  const res = useLoad(() => api.insights(), "insights");
  const now = useNow(60_000);
  const i = res.data;

  let body: React.ReactNode;
  if (res.error && !i) {
    body = (
      <Panel>
        <ErrorState message={res.error} onRetry={res.reload} />
      </Panel>
    );
  } else if (!i) {
    body = (
      <div className="space-y-6" aria-label="Loading">
        <Skeleton className="h-24 rounded-2xl bg-white/60" />
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="h-96 rounded-2xl bg-white/60" />
          <Skeleton className="h-96 rounded-2xl bg-white/60" />
        </div>
      </div>
    );
  } else {
    const passedModes = i.workMode.reduce((a, m) => a + m.count, 0);
    const remote = i.workMode.find((m) => m.mode === "Remote")?.count ?? 0;
    const eligTotal = i.eligibility.reduce((a, e) => a + e.count, 0);
    const skipped = i.eligibility.filter((e) => SKIPPED_ELIGIBILITY.includes(e.label)).reduce((a, e) => a + e.count, 0);
    const filtered = i.filterReasons.reduce((a, r) => a + r.count, 0);
    const topReason = i.filterReasons[0];

    body = (
      <div className="space-y-5 lg:space-y-6">
        <Totals t={i.totals} />
        <div className="grid items-start gap-5 lg:grid-cols-2 lg:gap-6">
          <FunnelCard insights={i} />
          <ScoreHistogram insights={i} />
        </div>
        <ChartCard title="By source" takeaway={sourceTakeaway(i.bySource)}>
          <SourceTable rows={i.bySource} />
        </ChartCard>
        <div className="grid items-start gap-5 lg:grid-cols-3 lg:gap-6">
          <ChartCard
            title="Work mode"
            takeaway={passedModes ? `${pct(remote / passedModes)} of the jobs that pass the filter are remote.` : "No jobs passed the filter yet."}
          >
            <RankedBars rows={i.workMode.map((m) => ({ label: m.mode, value: m.count }))} />
          </ChartCard>
          <ChartCard
            title="Remote eligibility"
            takeaway={eligTotal ? `${pct(skipped / eligTotal)} are US-only or restricted to far countries, so they are skipped.` : "No scored jobs yet."}
          >
            <RankedBars rows={i.eligibility.map((e) => ({ label: e.label, value: e.count }))} />
          </ChartCard>
          <ChartCard
            title="Top filter reasons"
            takeaway={topReason ? `"${topReason.reason}" causes ${pct(topReason.count / filtered)} of the rule-filter rejections.` : "Nothing was filtered yet."}
          >
            <RankedBars rows={i.filterReasons.map((r) => ({ label: r.reason, value: r.count }))} emptyText="Nothing was filtered yet." />
          </ChartCard>
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Insights"
        subtitle={i ? `All jobs since the start · updated ${now ? formatTunis(i.generatedAt, now) : ""}` : "Where the jobs come from and where they drop off"}
        actions={<RefreshButton onClick={res.reload} spinning={res.loading && !!res.data} />}
      />
      <Page>{body}</Page>
    </>
  );
}
