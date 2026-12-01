"use client";

import { useState } from "react";
import { toast } from "sonner";
import { api, errorMessage, MOCK } from "@/lib/api";
import { formatTunis, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useAppState } from "../AppState";
import { Panel, PanelHeader } from "../common";
import { useConfirm } from "../confirm";
import { useNow } from "../hooks";
import { SourceHealthTable } from "../SourceHealth";
import { Page, PageHeader, RefreshButton } from "../shell/PageHeader";

export function SettingsScreen() {
  const { stats, statsError, refreshStats, setStats } = useAppState();
  const confirm = useConfirm();
  const now = useNow(60_000);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function toggleDryRun(next: boolean) {
    if (!stats) return;
    if (
      !next &&
      !(await confirm({
        title: "Turn dry run off?",
        description: "Queued emails will really be sent from your Gmail (max 8 a day, business hours, 2 hours to cancel).",
        confirmLabel: "Turn off",
      }))
    )
      return;
    setSaving(true);
    const prev = stats;
    setStats({ ...stats, dryRun: next });
    try {
      setStats(await api.setDryRun(next));
      toast.success(next ? "Dry run on: nothing is emailed" : "Dry run off: emails will be sent");
    } catch (e) {
      setStats(prev);
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function refresh() {
    setRefreshing(true);
    await refreshStats();
    setRefreshing(false);
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Sending mode and pipeline health" actions={<RefreshButton onClick={refresh} spinning={refreshing} />} />
      <Page>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-6">
          <div className="space-y-5">
            <Panel>
              <PanelHeader title="Sending" />
              <div className="px-5 pb-5">
                <div className="flex items-start gap-4 rounded-xl border border-slate-200/70 bg-white/70 p-4">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="dry-run" className="text-sm font-medium text-slate-900">
                      Dry run
                    </label>
                    <p className="mt-1 text-[13px] leading-relaxed text-slate-500">
                      When on, queued emails are only logged so you can check them. Turn it off to let the bot send auto-apply emails from your Gmail.
                    </p>
                  </div>
                  {stats ? (
                    <Switch
                      id="dry-run"
                      checked={stats.dryRun}
                      disabled={saving}
                      onCheckedChange={toggleDryRun}
                      className="mt-0.5 data-checked:bg-amber-500"
                    />
                  ) : (
                    <Skeleton className="h-5 w-9 rounded-full bg-slate-200/60" />
                  )}
                </div>
                {stats && (
                  <p className="mt-3 flex items-center gap-2 text-[13px] text-slate-600">
                    <span className={cn("size-1.5 rounded-full", stats.dryRun ? "bg-amber-500" : "bg-emerald-500")} aria-hidden />
                    {stats.dryRun ? "Dry run is on: nothing is emailed." : "Live: auto-apply emails are sent."}
                  </p>
                )}
              </div>
            </Panel>

            <Panel>
              <PanelHeader title="Pipeline" description="Runs 4 times a day: 06:00, 11:00, 15:00, 19:00 (Tunis)." />
              <div className="px-5 pb-5">
                <p className="text-xs text-slate-500">Last run</p>
                {stats ? (
                  <p className="mt-0.5 text-sm font-medium text-slate-900">
                    {stats.lastRunAt ? (
                      <>
                        {formatTunis(stats.lastRunAt, now)} <span className="font-normal text-slate-500">({timeAgo(stats.lastRunAt, now)})</span>
                      </>
                    ) : (
                      "No run yet"
                    )}
                  </p>
                ) : statsError ? (
                  <p className="mt-0.5 text-sm text-rose-600">Could not load stats.</p>
                ) : (
                  <Skeleton className="mt-1 h-5 w-40 bg-slate-200/60" />
                )}
              </div>
            </Panel>
            {MOCK && <p className="px-1 text-xs text-amber-700">Mock data mode (NEXT_PUBLIC_MOCK=1)</p>}
          </div>

          <Panel className="overflow-hidden">
            <PanelHeader title="Sources" description="Results of the last pipeline run, per source." />
            <SourceHealthTable sources={stats?.sources ?? null} />
          </Panel>
        </div>
      </Page>
    </>
  );
}
