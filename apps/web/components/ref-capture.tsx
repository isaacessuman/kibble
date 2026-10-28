"use client";
import { useEffect } from "react";
import { captureRef } from "@/lib/referral-client";

/** Remembers a ?ref= link on any page (see lib/referral-client.ts). Renders nothing. */
export function RefCapture() {
  useEffect(() => captureRef(), []);
  return null;
}
