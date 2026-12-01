import { Suspense } from "react";
import { AppStateProvider } from "@/components/AppState";
import { Nav, NavWithPath } from "@/components/Nav";

/** Signed-in shell: sidebar (≥md) / bottom tab bar (phones) + centered content. */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AppStateProvider>
      {/* usePathname suspends on routes with runtime params (/jobs/[id]); the fallback is the same nav without a highlighted tab. */}
      <Suspense fallback={<Nav active={null} />}>
        <NavWithPath />
      </Suspense>
      <main className="md:pl-60">{children}</main>
    </AppStateProvider>
  );
}
