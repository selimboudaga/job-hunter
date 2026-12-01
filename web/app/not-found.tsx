import Link from "next/link";
import { SearchX } from "lucide-react";
import { buttonClass } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="pt-safe flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-accent-soft text-accent-ink">
        <SearchX size={26} aria-hidden />
      </span>
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="mt-1 text-sm text-muted">This page does not exist (or the job was removed).</p>
      <Link href="/" className={buttonClass("primary", "md", "mt-6")}>
        Back to To apply
      </Link>
    </main>
  );
}
