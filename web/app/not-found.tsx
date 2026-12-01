import Link from "next/link";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="pt-safe flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <span className="mb-4 flex size-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400 shadow-xs">
        <SearchX className="size-5" aria-hidden />
      </span>
      <h1 className="text-lg font-semibold text-slate-900">Page not found</h1>
      <p className="mt-1 text-sm text-slate-500">This page does not exist (or the job was removed).</p>
      <Button asChild className="mt-6">
        <Link href="/">Back to the dashboard</Link>
      </Button>
    </main>
  );
}
