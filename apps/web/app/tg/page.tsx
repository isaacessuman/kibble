import type { Metadata, Viewport } from "next";
import { TgHome } from "./tg-client";
import "./tg.css";

export const metadata: Metadata = { title: "Kibble · Telegram", description: "Your Kibble pet inside Telegram: feed it, talk to it, and play today's riddle." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, viewportFit: "cover" };

/* The Telegram Mini App (design A, "the big pet"): opened from @PlayKibbleBot's Play button. */
export default function Tg() {
  return <TgHome />;
}
