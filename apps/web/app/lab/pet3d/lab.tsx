"use client";
import { useState } from "react";
import { Pet3D } from "@/components/pet3d/pet3d";

const ITEMS = ["beanie", "pumpkin", "crown", "rivalry-ribbon", "specs", "scarf", "frost", "bow", "streak-bandana", "streak-collar", "form-champion", "form-social", "form-cherished", "form-scrappy", "trait-halo", "trait-shades", "trait-sparkle", "trait-crown", "trait-comet"];
const DYES = [null, "dye-rose", "dye-mint", "dye-sky", "dye-lilac", "dye-ink", "dye-aurora"];
export function Lab({ q: params }: { q: Record<string, string | undefined> }) {
  // read on the server too, so the first render matches (no hydration mismatch)
  const q = { get: (k: string) => params[k] ?? null };
  const [wear, setWear] = useState<string[]>(q?.get("w")?.split(",").filter(Boolean) ?? []);
  const [dye, setDye] = useState<string | null>(null);
  const [mood, setMood] = useState("content");
  const toggle = (s: string) => setWear((w) => (w.includes(s) ? w.filter((x) => x !== s) : [...w, s]));
  if (q?.get("grid")) return (
    <main style={{ padding: 8, background: "#f7f1e6", display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
      {["pup", "cat", "bot", "blob", "owl", "frog"].map((s) => <Pet3D key={s} species={s} wear={wear} autoRotate={false} className="lab3d" />)}
      <style>{`.lab3d{width:100%;aspect-ratio:1;border-radius:16px;background:radial-gradient(ellipse at 50% 35%,#fffaf2,#efe2cf)}`}</style>
    </main>
  );
  return (
    <main style={{ padding: 24, background: "#f7f1e6", minHeight: "100vh", display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{ITEMS.map((s) => <button key={s} type="button" onClick={() => toggle(s)} style={{ fontWeight: wear.includes(s) ? 800 : 400 }}>{s}</button>)}</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{DYES.map((d) => <button key={String(d)} type="button" onClick={() => setDye(d)}>{d ?? "no dye"}</button>)}{["content", "hungry", "asleep"].map((m) => <button key={m} type="button" onClick={() => setMood(m)}>{m}</button>)}</div>
      <Pet3D species={q?.get("s") ?? "pup"} src={q?.get("m") ?? undefined} wear={wear} dye={dye} mood={mood} autoRotate={q?.get("spin") !== "0"} className="lab3d" />
      <style>{`.lab3d{width:min(560px,100%);aspect-ratio:1;border-radius:28px;background:radial-gradient(ellipse at 50% 35%,#fffaf2,#efe2cf)}`}</style>
    </main>
  );
}
