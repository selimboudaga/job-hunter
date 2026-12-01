import type { Metadata } from "next";
import { QueuedScreen } from "@/components/screens/QueuedScreen";

export const metadata: Metadata = { title: "Queued" };

export default function Page() {
  return <QueuedScreen />;
}
