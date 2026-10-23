"use client";

import { useState } from "react";
import { Button } from "@/components/kibble";

/** Copies the share link, or selects it in a field when the clipboard is refused. */
export function CopyLink({ link }: { link: string }) {
  const [state, setState] = useState<"idle" | "done" | "fallback">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setState("done");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("fallback");
    }
  };
  return (
    <>
      <Button onClick={copy}>{state === "done" ? "Link copied" : "Copy the link"}</Button>
      {state === "fallback" && <input className="input cd-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Share link" />}
    </>
  );
}
