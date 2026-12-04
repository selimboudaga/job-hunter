"use client";

import { useState } from "react";
import { Building2, Check, ChevronDown, ExternalLink, MapPin, X } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage, type SpontaneousView } from "@/lib/api";
import { formatTunis } from "@/lib/format";
import type { SpontaneousItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useAppState } from "../AppState";
import { EmptyState, ErrorState, ListSkeleton, Panel } from "../common";
import { useConfirm } from "../confirm";
import { useLoad, useNow } from "../hooks";
import { Page, PageHeader, RefreshButton } from "../shell/PageHeader";

const TABS: { id: SpontaneousView; label: string; empty: string }[] = [
  { id: "approval", label: "To approve", empty: "No drafts waiting. New ones are prepared with each run, up to 10 a day." },
  { id: "queued", label: "Approved", empty: "Approved emails wait here until Gmail sends them in business hours." },
  { id: "sent", label: "Sent", empty: "Nothing sent yet." },
  { id: "skipped", label: "Skipped", empty: "Nothing skipped." },
];

/** Spontaneous applications to Tunisian IT companies: nothing is sent until Selim approves it here. */
export function SpontaneousScreen() {
  const [view, setView] = useState<SpontaneousView>("approval");
  const { refreshStats } = useAppState();
  const list = useLoad(() => api.spontaneous(view), `spontaneous:${view}`);
  const now = useNow(60_000);
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const tab = TABS.find((t) => t.id === view)!;
  const items = list.data;

  const act = async (kind: "approve" | "skip", ids: string[], label: string) => {
    setBusy(ids.length > 1 ? "all" : ids[0]!);
    try {
      const n = kind === "approve" ? (await api.approveSpontaneous(ids)).approved : (await api.skipSpontaneous(ids)).skipped;
      toast.success(kind === "approve" ? `${n} approved: ${label}` : `Skipped: ${label}`);
      list.reload();
      refreshStats();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const approveAll = async () => {
    if (!items?.length) return;
    const ok = await confirm({
      title: `Approve ${items.length} email${items.length > 1 ? "s" : ""}?`,
      description: "They are sent from your Gmail with your CV, in business hours, about 20 minutes apart.",
      confirmLabel: "Approve all",
    });
    if (ok) await act("approve", items.map((i) => i.id), `${items.length} companies`);
  };

  return (
    <>
      <PageHeader
        title="Companies"
        subtitle="Spontaneous applications to Tunisian IT companies, sent only after you approve them"
        actions={
          <>
            {view === "approval" && !!items?.length && (
              <Button size="sm" onClick={approveAll} disabled={busy !== null}>
                <Check />
                Approve all
              </Button>
            )}
            <RefreshButton onClick={() => { list.reload(); refreshStats(); }} spinning={list.loading && !!list.data} />
          </>
        }
      />
      <Page>
        <div className="mb-4 flex gap-1 overflow-x-auto rounded-lg border border-slate-200 bg-white p-1" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={view === t.id}
              onClick={() => setView(t.id)}
              className={cn(
                "shrink-0 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors",
                view === t.id ? "bg-slate-100 text-slate-900" : "text-slate-500 hover:text-slate-900",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <Panel className="overflow-hidden">
          {list.error && (!list.data || list.stale) ? (
            <ErrorState message={list.error} onRetry={list.reload} />
          ) : !items ? (
            <ListSkeleton rows={3} />
          ) : items.length === 0 ? (
            <EmptyState icon={<Building2 />} title={`${tab.label}: none`} text={tab.empty} />
          ) : (
            <ul className="divide-y divide-slate-100">
              {items.map((it) => (
                <Row
                  key={it.id}
                  item={it}
                  now={now}
                  busy={busy === it.id || busy === "all"}
                  onApprove={view === "approval" ? () => act("approve", [it.id], it.company) : undefined}
                  onSkip={view === "approval" ? () => act("skip", [it.id], it.company) : undefined}
                />
              ))}
            </ul>
          )}
        </Panel>
      </Page>
    </>
  );
}

function Row({
  item,
  now,
  busy,
  onApprove,
  onSkip,
}: {
  item: SpontaneousItem;
  now: number;
  busy: boolean;
  onApprove?: () => void;
  onSkip?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const when =
    item.status === "Sent" || item.status === "DryRun"
      ? `Sent ${formatTunis(item.sentAt, now)}`
      : item.status === "Failed"
        ? `Failed: ${item.error}`
        : item.status === "Pending"
          ? "Approved, waiting for business hours"
          : "";
  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-slate-900">{item.company}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-500">
            {item.city && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5" aria-hidden />
                {item.city}
              </span>
            )}
            <span className="break-all">{item.toEmail}</span>
            {item.emailSourceUrl && (
              <a href={item.emailSourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700">
                where it is published <ExternalLink className="size-3" aria-hidden />
              </a>
            )}
          </p>
          {when && <p className={cn("mt-1 text-[13px]", item.status === "Failed" ? "text-rose-600" : "text-slate-500")}>{when}</p>}
          {item.lastReplyAt && <p className="mt-1 text-[13px] font-medium text-emerald-700">Replied {formatTunis(item.lastReplyAt, now)}</p>}
        </div>
        {(onApprove || onSkip) && (
          <div className="flex shrink-0 gap-2">
            {onSkip && (
              <Button variant="outline" size="sm" disabled={busy} onClick={onSkip}>
                <X />
                Skip
              </Button>
            )}
            {onApprove && (
              <Button size="sm" disabled={busy} onClick={onApprove}>
                <Check />
                Approve
              </Button>
            )}
          </div>
        )}
      </div>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-slate-600 hover:text-slate-900"
      >
        <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
        {open ? "Hide email" : "Show email"}
      </button>
      {open && (
        <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <p className="text-[13px] font-semibold text-slate-900">{item.subject}</p>
          <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{item.body}</p>
        </div>
      )}
    </li>
  );
}
