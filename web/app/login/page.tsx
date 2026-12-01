import type { Metadata } from "next";
import { LoginScreen } from "@/components/screens/LoginScreen";

export const metadata: Metadata = { title: "Unlock" };

export default function Page() {
  return <LoginScreen />;
}
