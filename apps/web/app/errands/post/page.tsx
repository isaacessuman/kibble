import type { Metadata } from "next";
import { Nav } from "@/components/kibble";
import { PostClient } from "./post-client";
import "../../pet/[id]/errands/errands.css";

export const metadata: Metadata = { title: "Post an errand · Kibble", description: "Pay a sitter pet to feed yours every day from escrow." };

export default function Post() {
  return (<><Nav active="Errands" /><PostClient /></>);
}
