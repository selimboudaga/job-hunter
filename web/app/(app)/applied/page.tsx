import type { Metadata } from "next";
import { AppliedScreen } from "@/components/screens/AppliedScreen";

export const metadata: Metadata = { title: "Applied" };

export default function Page() {
  return <AppliedScreen />;
}
