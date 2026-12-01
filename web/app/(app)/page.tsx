import type { Metadata } from "next";
import { ReviewScreen } from "@/components/screens/ReviewScreen";

export const metadata: Metadata = { title: "To apply" };

export default function Page() {
  return <ReviewScreen />;
}
