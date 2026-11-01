import Link from "next/link";
import { Badge } from "@/components/kibble";
import { getFamily, getPetView } from "@/lib/near";
import { fromView } from "@/lib/live";
import { roomArt } from "@/lib/pets";

/* The family card: parents above, children below, each a small render that links to its page.
   Shown only when the pet has either. */
export async function Family({ petId, petName, studFee }: { petId: string; petName: string; studFee?: string | null }) {
  const fam = await getFamily(petId).catch(() => ({ parents: null, children: [] as string[] }));
  const ids = [...(fam.parents ?? []), ...fam.children.slice(0, 12)];
  const views = await Promise.all(ids.map((id) => getPetView(id).catch(() => null)));
  const byId = new Map(ids.map((id, i) => [id, views[i] ? fromView(views[i]!) : null]));
  const Tile = ({ id }: { id: string }) => {
    const p = byId.get(id);
    return (
      <Link href={`/pet/${id}`} className="fam__tile">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={p ? roomArt({ ...p, mood: "content" }) : "/pets/cut/blob-asleep.webp"} alt="" width={72} height={72} />
        <span className="small" style={{ fontWeight: 800 }}>{p?.name ?? `#${id}`}</span>
        {p?.trait && <Badge tone="rare">{p.trait}</Badge>}
      </Link>
    );
  };
  return (
    <div className="card stack fam" style={{ gap: 12 }} aria-label="Family">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
        <span className="title">{petName}&apos;s family</span>
        {studFee && <span className="fam__open">Open to breeding · {(Number(BigInt(studFee) / 10n ** 18n) / 1e6).toString()} NEAR</span>}
      </div>
      {!fam.parents && fam.children.length === 0 && <span className="small muted">{petName} was adopted and has no pups yet. Pair it with another owner&apos;s pet and its family starts here.</span>}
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
      {/* for anyone: pair with this pet when it is open to breeding, or find it a match; its owner lists it on /breed */}
      <div className="row fam__go">
        {studFee && <Link className="kb-btn kb-btn--primary" href={`/breed?pair=${petId}`}>{`Pair with ${petName}`}</Link>}
        <Link className={`kb-btn ${studFee ? "kb-btn--secondary" : "kb-btn--primary"}`} href="/breed#partners">{studFee ? "See every pet open to breeding" : "The nursery"}</Link>
      </div>
    </div>
  );
}
