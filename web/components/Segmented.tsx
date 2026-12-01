"use client";

import { cn } from "@/lib/utils";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** Small segmented control (shadcn Tabs without panels). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: React.ReactNode; count?: number }[];
  label: string;
  className?: string;
}) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as T)} className={className}>
      <TabsList aria-label={label} className="h-9! rounded-lg border border-slate-200/70 bg-slate-100/80 p-[3px]">
        {options.map((o) => (
          <TabsTrigger
            key={o.value}
            value={o.value}
            className={cn(
              "h-full rounded-md px-3 text-[13px] text-slate-600 data-active:bg-white data-active:text-slate-900 data-active:shadow-[0_1px_2px_rgb(15_23_42/0.08)]",
            )}
          >
            {o.label}
            {o.count !== undefined && <span className="text-xs text-slate-400 tabular-nums">{o.count}</span>}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
