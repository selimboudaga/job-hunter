import type { SourceHealthItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

function state(s: SourceHealthItem): { label: string; dot: string } {
  if (s.error) return { label: "Error", dot: "bg-rose-500" };
  if (s.alert) return { label: "0 results twice", dot: "bg-rose-500" };
  if (s.fetched === 0) return { label: "No results", dot: "bg-slate-300" };
  return { label: "OK", dot: "bg-emerald-500" };
}

/** Last pipeline run per source: fetched → new after dedupe → kept by the filter. `compact` (narrow cards): source, new, kept. */
export function SourceHealthTable({ sources, compact }: { sources: SourceHealthItem[] | null; compact?: boolean }) {
  if (!sources) {
    return (
      <div className="space-y-3 px-5 pb-5">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-5 w-full bg-slate-200" />
        ))}
      </div>
    );
  }
  if (!sources.length) return <p className="px-5 pb-5 text-[13px] text-slate-500">No source data from the last run yet.</p>;

  const alerts = sources.filter((s) => s.alert || s.error).length;
  return (
    <div>
      {alerts > 0 && (
        <p className="mx-5 mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">
          {alerts} source{alerts === 1 ? " needs" : "s need"} attention
        </p>
      )}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-y border-slate-200 text-xs text-slate-500">
            <th scope="col" className="py-2.5 pr-3 pl-5 text-left font-medium">
              Source
            </th>
            <th scope="col" className={cn("hidden px-3 py-2.5 text-left font-medium", !compact && "sm:table-cell")}>
              Status
            </th>
            <th scope="col" className={cn("px-3 py-2.5 text-right font-medium", compact && "hidden")}>
              Fetched
            </th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">
              New
            </th>
            <th scope="col" className="py-2.5 pr-5 pl-3 text-right font-medium">
              Kept
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {sources.map((s) => {
            const st = state(s);
            const bad = !!s.error || s.alert;
            return (
              <tr key={s.source} className="align-top">
                <td className="py-3 pr-3 pl-5">
                  <div className="flex items-center gap-2">
                    <span className={cn("size-1.5 shrink-0 rounded-full", st.dot)} aria-hidden />
                    <span className="font-medium text-slate-900">{s.source}</span>
                  </div>
                  {s.error && <p className="mt-0.5 pl-3.5 text-xs break-words text-rose-600">{s.error}</p>}
                  <p className={cn("mt-0.5 pl-3.5 text-xs", !compact && "sm:hidden", bad ? "text-rose-600" : "text-slate-500")}>{!s.error && st.label}</p>
                </td>
                <td className={cn("hidden px-3 py-3 text-[13px]", !compact && "sm:table-cell", bad ? "text-rose-600" : "text-slate-500")}>{st.label}</td>
                <td className={cn("px-3 py-3 text-right text-slate-700 tabular-nums", compact && "hidden")}>{s.fetched}</td>
                <td className="px-3 py-3 text-right text-slate-700 tabular-nums">{s.newAfterDedupe}</td>
                <td className="py-3 pr-5 pl-3 text-right font-medium text-slate-900 tabular-nums">{s.passedFilter}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
