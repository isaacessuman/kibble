"use client";
import { useEffect } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/* Keyboard focus stays inside an open modal sheet (3 Nov): every dialog marked aria-modal (feed, trade, the
   odds profile, the market stall, Telegram Stars, the duel key, the install prompt) keeps Tab and Shift+Tab
   within itself, and focus that has wandered behind it is brought back. Mounted once, in the layout. */
export function ModalFocus() {
  useEffect(() => {
    const top = () => {
      const open = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter((d) => d.offsetParent !== null || getComputedStyle(d).position === "fixed");
      return open[open.length - 1] ?? null;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const dialog = top();
      if (!dialog) return;
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) { e.preventDefault(); dialog.focus(); return; }
      const first = items[0], last = items[items.length - 1];
      const here = document.activeElement as HTMLElement | null;
      if (!here || !dialog.contains(here)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (!e.shiftKey && here === last) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && here === first) { e.preventDefault(); last.focus(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  return null;
}
