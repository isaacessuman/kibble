import { redirect } from "next/navigation";

/** The pool page was "Back the market"; it is now Earn (the Kibble Liquidity Pool). */
export default function Back() {
  redirect("/earn");
}
