"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { cameThroughDoor } from "@/lib/world/town-return";

/* On any page you reached through a door in the town: the way back, to the spot you left from. */
export function BackToTown() {
  const path = usePathname() ?? "";
  const [show, setShow] = useState(false);
  useEffect(() => { setShow(!/^\/(town|world)(\/|$)/.test(path) && cameThroughDoor()); }, [path]);
  if (!show) return null;
  return <Link className="kb-backtown" href="/town"><span aria-hidden="true">‹</span> Back to town</Link>;
}
