"use client";

import { useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import type { JobAction, JobCard, JobDetail } from "@/lib/types";
import { useAppState } from "../AppState";
import { useConfirm } from "../confirm";

const DONE_MESSAGE: Record<JobAction, string> = {
  applied: "Marked as applied",
  not_interested: "Moved to archive",
  interview: "Marked as interview",
  offer: "Marked as offer",
  rejected: "Marked as rejected",
  reopen: "Reopened",
};

/**
 * List/detail actions with optimistic removal from lists and an Undo in the toast (undo = "reopen").
 * `leave` = the job disappears from the current list (applied / not interested / cancelled).
 */
export function useJobActions(onChanged?: (j: JobDetail) => void) {
  const { refreshStats, hide, unhide } = useAppState();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);

  async function run(job: Pick<JobCard, "id" | "title" | "company">, action: JobAction, leave: boolean, undo = true) {
    setBusy(`${job.id}:${action}`);
    if (leave) hide(job.id);
    try {
      const next = await api.patchJob(job.id, { action });
      onChanged?.(next);
      if (action === "reopen") unhide(job.id);
      refreshStats();
      toast.success(DONE_MESSAGE[action], {
        description: `${job.title} · ${job.company}`,
        // "reopen" puts the job back in To apply, so it is a true undo only for these two.
        action: undo && (action === "applied" || action === "not_interested") ? { label: "Undo", onClick: () => void run(job, "reopen", false, false) } : undefined,
      });
      return next;
    } catch (e) {
      if (leave) unhide(job.id);
      toast.error(errorMessage(e));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function cancelEmail(job: Pick<JobCard, "id" | "company">) {
    const ok = await confirm({
      title: `Cancel the email to ${job.company}?`,
      description: 'It will not be sent. The job goes back to "To apply".',
      confirmLabel: "Cancel email",
      cancelLabel: "Keep it",
      destructive: true,
    });
    if (!ok) return null;
    setBusy(`${job.id}:cancel`);
    hide(job.id);
    try {
      const next = await api.cancel(job.id);
      onChanged?.(next);
      refreshStats();
      toast.success("Email cancelled", { description: job.company });
      return next;
    } catch (e) {
      unhide(job.id);
      toast.error(errorMessage(e));
      return null;
    } finally {
      setBusy(null);
    }
  }

  const isBusy = (id: string, action: string) => busy === `${id}:${action}`;
  return { run, cancelEmail, isBusy, busy };
}
