import type { Metadata } from "next";
import { SpontaneousScreen } from "@/components/screens/SpontaneousScreen";

export const metadata: Metadata = { title: "Companies" };

export default function Page() {
  return <SpontaneousScreen />;
}
