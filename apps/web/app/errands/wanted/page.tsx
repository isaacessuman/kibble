import { redirect } from "next/navigation";

/* The hired-errands board folded into Errands (2 Nov): sponsor a pet's meals from its own errands page. */
export default function Wanted() { redirect("/errands"); }
