import { cx } from "./ui";

/** Sticky page header: title + optional subtitle on the left, actions (refresh, …) on the right. */
export function PageHeader({
  title,
  subtitle,
  actions,
  leading,
  className,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  leading?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cx("pt-safe sticky top-0 z-20 -mx-4 mb-4 border-b border-line/60 bg-bg/90 px-4 backdrop-blur", className)}>
      <div className="flex min-h-14 items-center gap-2 py-2">
        {leading}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <div className="truncate text-sm text-muted">{subtitle}</div>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </div>
    </header>
  );
}

/** Centered content column (max ~720px), 16px side padding, room for the tab bar. */
export function Page({ children, withActions }: { children: React.ReactNode; withActions?: boolean }) {
  return <div className={cx("mx-auto w-full max-w-[720px] px-4", withActions ? "page-bottom-space-actions" : "page-bottom-space")}>{children}</div>;
}
