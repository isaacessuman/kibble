import type { ReactNode } from "react";
import "./den-header.css";

/* The header of a pet's own pages in "Cozy Den" (Isaac, 1 Nov): the pet in a small room beside the page's
   title, so the ledger, the letter, the passport and the card read as rooms of the same home. */
export function DenHeader({ art, artAlt = "", mood = "content", eyebrow, title, lede, children, narrow = false }: { art: string; artAlt?: string; mood?: string; eyebrow: string; title: string; lede?: ReactNode; children?: ReactNode; narrow?: boolean }) {
  return (
    <header className={`dh wrap${narrow ? " dh--narrow" : ""}`}>
      <div className="dh__room" data-mood={mood} aria-hidden={artAlt ? undefined : true}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={art} alt={artAlt} width={180} height={180} />
        <span className="dh__rug" aria-hidden="true" />
      </div>
      <div className="dh__text">
        <span className="dh__eyebrow">{eyebrow}</span>
        <h1 className="display-lg">{title}</h1>
        {lede && <p className="body muted">{lede}</p>}
        {children && <div className="dh__actions">{children}</div>}
      </div>
    </header>
  );
}
