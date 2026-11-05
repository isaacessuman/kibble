"use client";
import { useEffect, useState } from "react";
import { validPetName } from "./name-rule";

/** Whether a pet name is still free, checked as it is typed (names are unique on chain). Null while
    unknown, so a form only blocks on a definite "taken". */
export function useNameFree(name: string): boolean | null {
  const [free, setFree] = useState<boolean | null>(null);
  useEffect(() => {
    const n = name.trim();
    setFree(null);
    if (!validPetName(n)) return;
    let live = true;
    const t = setTimeout(() => {
      fetch(`/api/pets/name-free?name=${encodeURIComponent(n)}`).then((r) => r.json()).then((j: { free: boolean | null }) => { if (live) setFree(j.free); }).catch(() => undefined);
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [name]);
  return free;
}
