import type { Metadata } from "next";

export const metadata: Metadata = { title: "Adopt a pet · Kibble", description: "Adopt a pet on NEAR: with a wallet, coins from another chain, Telegram Stars, or an adoption code." };

export default function AdoptLayout({ children }: { children: React.ReactNode }) {
  return children;
}
