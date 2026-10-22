import Link from "next/link";
import { Badge } from "@/components/kibble";
import { getFamily, getPetView } from "@/lib/near";
import { fromView } from "@/lib/live";
import { renderFor } from "@/lib/pets";

/* The family card: parents above, children below, each a small render that links to its page.
   Shown only when the pet has either. */
export async function Family({ petId, petName }: { petId: string; petName: string }) {
  const fam = await getFamily(petId).catch(() => ({ parents: null, children: [] as string[] }));
  if (!fam.parents && fam.children.length === 0) return null;
  const ids = [...(fam.parents ?? []), ...fam.children.slice(0, 12)];
  const views = await Promise.all(ids.map((id) => getPetView(id).catch(() => null)));
  const byId = new Map(ids.map((id, i) => [id, views[i] ? fromView(views[i]!) : null]));
  const Tile = ({ id }: { id: string }) => {
    const p = byId.get(id);
    return (
      <Link href={`/pet/${id}`} className="stack" style={{ alignItems: "center", gap: 4, textDecoration: "none", color: "var(--ink)", width: 92 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={p ? renderFor(p) : "/pets/blob-asleep.webp"} alt="" width={72} height={72} style={{ borderRadius: 14, background: "var(--cream-100)" }} />
        <span className="small" style={{ fontWeight: 800 }}>{p?.name ?? `#${id}`}</span>
        {p?.trait && <Badge tone="rare">{p.trait}</Badge>}
      </Link>
    );
  };
  return (
    <div className="card stack" style={{ gap: 12 }} aria-label="Family">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <span className="label" style={{ color: "var(--coral)" }}>Family</span>
        <Link className="small" href="/breed">The breeding board</Link>
      </div>
      {fam.parents && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="small muted">{petName} was born to</span>
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>{fam.parents.map((id) => <Tile key={id} id={id} />)}</div>
        </div>
      )}
      {fam.children.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="small muted">{fam.children.length === 1 ? "One child" : `${fam.children.length} children`}</span>
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>{fam.children.slice(0, 12).map((id) => <Tile key={id} id={id} />)}</div>
        </div>
      )}
    </div>
  );
}
