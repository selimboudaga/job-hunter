"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { api, errorMessage, MOCK } from "@/lib/api";
import { formatTunis, timeAgo } from "@/lib/format";
import { useAppState } from "../AppState";
import { Page, PageHeader } from "../PageHeader";
import { useToast } from "../Toast";
import { Button, Card, Chip, RefreshButton, SectionTitle, Skeleton, cx } from "../ui";

function Switch({ checked, onChange, busy, label }: { checked: boolean; onChange: (v: boolean) => void; busy?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={busy}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors disabled:opacity-60",
        checked ? "bg-warn" : "bg-line",
      )}
    >
      <span className={cx("inline-block size-6 rounded-full bg-white shadow transition-transform", checked ? "translate-x-7" : "translate-x-1")} />
    </button>
  );
}

export function SettingsScreen() {
  const { stats, statsError, refreshStats, setStats } = useAppState();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function toggleDryRun(next: boolean) {
    if (!stats) return;
    if (!next && !window.confirm("Turn dry run OFF? Queued emails will really be sent from your Gmail.")) return;
    setSaving(true);
    const prev = stats;
    setStats({ ...stats, dryRun: next });
    try {
      setStats(await api.setDryRun(next));
      toast(next ? "Dry run ON — nothing is emailed" : "Dry run OFF — emails will be sent");
    } catch (e) {
      setStats(prev);
      toast(errorMessage(e), "error");
    } finally {
      setSaving(false);
    }
  }

  async function logout() {
    setLoggingOut(true);
    try {
      await api.logout();
    } catch {
      // Cookie may already be gone; go to login anyway.
    }
    // Full page load: drops every cached screen and state of the session.
    window.location.replace("/login");
  }

  async function refresh() {
    setRefreshing(true);
    await refreshStats();
    setRefreshing(false);
  }

  const alerts = stats?.sources.filter((s) => s.alert || s.error).length ?? 0;

  return (
    <Page>
      <PageHeader title="Settings" actions={<RefreshButton onClick={refresh} spinning={refreshing} />} />

      <SectionTitle>Sending</SectionTitle>
      <Card className="p-4">
        <div className="flex items-start gap-4">
          <div className="flex-1">
            <p id="dry-run-label" className="font-semibold">
              Dry run
            </p>
            <p className="mt-1 text-sm text-muted">
              <strong className="font-medium text-fg">ON = nothing is emailed.</strong> Queued emails are only logged so you can check them.
              Turn it OFF to let the bot send auto-apply emails from your Gmail (max 8/day, business hours, 2 h to cancel).
            </p>
          </div>
          {stats ? (
            <Switch checked={stats.dryRun} onChange={toggleDryRun} busy={saving} label="Dry run" />
          ) : (
            <Skeleton className="h-8 w-14 rounded-full" />
          )}
        </div>
        {stats && (
          <p className="mt-3">
            <Chip tone={stats.dryRun ? "warn" : "good"}>{stats.dryRun ? "Dry run: ON" : "Live: emails are sent"}</Chip>
          </p>
        )}
      </Card>

      <SectionTitle>Pipeline</SectionTitle>
      <Card className="p-4">
        <p className="text-sm text-muted">Last run</p>
        {stats ? (
          <p className="font-semibold">
            {stats.lastRunAt ? (
              <>
                {formatTunis(stats.lastRunAt)} <span className="font-normal text-muted">({timeAgo(stats.lastRunAt)})</span>
              </>
            ) : (
              "No run yet"
            )}
          </p>
        ) : statsError ? (
          <p className="text-sm text-bad">Could not load stats.</p>
        ) : (
          <Skeleton className="mt-1 h-5 w-40" />
        )}
        <p className="mt-1 text-xs text-muted">Runs 4× a day: 06:00, 11:00, 15:00, 19:00 (Tunis).</p>
      </Card>

      <SectionTitle count={stats?.sources.length}>Sources</SectionTitle>
      <Card>
        {!stats ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        ) : stats.sources.length === 0 ? (
          <p className="p-4 text-sm text-muted">No source data from the last run.</p>
        ) : (
          <>
            {alerts > 0 && (
              <p className="border-b border-line px-4 py-2.5 text-sm text-bad">
                {alerts} source{alerts === 1 ? " needs" : "s need"} attention
              </p>
            )}
            <ul className="divide-y divide-line">
              {stats.sources.map((s) => {
                const bad = s.alert || !!s.error;
                return (
                  <li key={s.source} className="flex items-start gap-3 px-4 py-3">
                    <span
                      className={cx("mt-1.5 size-2.5 shrink-0 rounded-full", bad ? "bg-bad" : s.fetched > 0 ? "bg-good" : "bg-neutral")}
                      aria-label={bad ? "Problem" : s.fetched > 0 ? "OK" : "No results"}
                      role="img"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{s.source}</p>
                      {s.error && <p className="wrap-break-word text-sm text-bad">{s.error}</p>}
                      {s.alert && !s.error && <p className="text-sm text-bad">0 results twice in a row</p>}
                    </div>
                    <p className="shrink-0 text-right text-xs leading-5 text-muted tabular-nums">
                      {s.fetched} fetched
                      <br />
                      {s.newAfterDedupe} new · {s.passedFilter} kept
                    </p>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      <SectionTitle>Account</SectionTitle>
      <Button variant="danger" className="w-full" onClick={logout} busy={loggingOut}>
        <LogOut size={18} aria-hidden />
        Log out
      </Button>
      {MOCK && <p className="mt-4 text-center text-xs text-warn">Mock data mode (NEXT_PUBLIC_MOCK=1)</p>}
    </Page>
  );
}
