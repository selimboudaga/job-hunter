import { AppStateProvider } from "@/components/AppState";
import { ConfirmProvider } from "@/components/confirm";
import { AppSidebar } from "@/components/shell/AppSidebar";
import { MobileTabBar } from "@/components/shell/MobileTabBar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

/** App shell: collapsible sidebar (desktop) / off-canvas sheet + bottom tab bar (phones), wide fluid content. */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AppStateProvider>
      <ConfirmProvider>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset className="min-w-0 bg-transparent">{children}</SidebarInset>
          <MobileTabBar />
        </SidebarProvider>
      </ConfirmProvider>
    </AppStateProvider>
  );
}
