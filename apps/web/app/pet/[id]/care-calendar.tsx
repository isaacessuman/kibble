import { FORMS, CHERISHED_MAX_MISSES, formFor, type CareRecord, type Form } from "@/lib/care-rules";
import type { Pet } from "@/lib/pets";

/* The care calendar: one square per day for the last five weeks, coloured by what the day held
   (fed, fed and talked, hungry, asleep, quiet), with the totals beside it. Below level 5 it says
   which form the pet is heading for; from level 5 it says what it grew up into. */

const WEEKS = 5;
const LABEL: Record<CareRecord["days"][number]["state"], string> = { both: "fed and talked", fed: "fed", talked: "talked", hungry: "hungry", asleep: "asleep", quiet: "quiet" };
const fmt = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function CareCalendar({ pet, record, form }: { pet: Pet; record: CareRecord; form: Form | null }) {
  // as many weeks as the pet has lived, up to five: a three-day-old pet gets one row, not five
  const weeks = Math.min(WEEKS, Math.max(1, Math.ceil(record.days.length / 7)));
  const shown = record.days.slice(-weeks * 7);
  const blanks = weeks * 7 - shown.length;
  const heading = form ?? formFor(pet, record);
  const misses = record.hungryDays + record.asleepDays;
  const stats: Array<[string, string]> = [
    ["Age", `${pet.ageDays} ${pet.ageDays === 1 ? "day" : "days"}`],
    ["Days fed", `${record.daysFed} of ${record.age} calendar days`], // (the calendar counts the birthday and today, so one more than the age in whole days)
    ["Longest streak", `${record.longestStreak} ${record.longestStreak === 1 ? "day" : "days"}`],
    ["Hungry days", String(record.hungryDays)],
    ["Days asleep", String(record.asleepDays)],
  ];
  return (
    <div className="kb-care">
      <div className="kb-care__cols">
      <div className="card kb-care__cal">
        <div className="kb-care__head">
          <h3 className="display-sm">{pet.name}&apos;s {pet.ageDays <= WEEKS * 7 ? `first ${Math.max(1, pet.ageDays)} ${pet.ageDays === 1 ? "day" : "days"}` : `last ${WEEKS} weeks`}</h3>
          <span className="small muted">one square a day · born {fmt(record.born)}</span>
        </div>
        <div className="kb-care__grid" role="img" aria-label={`Care calendar: ${record.daysCared} of ${record.age} days with a feed or a chat`}>
          {shown.map((d, i) => <i key={d.day} className={`is-${d.state}${i === shown.length - 1 ? " is-today" : ""}`} title={`${d.day}: ${LABEL[d.state]}${d.hungry && d.care ? ", was hungry" : ""}`} />)}
          {Array.from({ length: blanks }, (_, i) => <i key={`b${i}`} className="is-before" title="still to come" />)}
        </div>
        <div className="kb-care__legend">
          {(["fed", "both", "hungry", "asleep", "quiet"] as const).map((s) => <span key={s}><i className={`is-${s}`} />{LABEL[s]}</span>)}
        </div>
      </div>
      <div className="card kb-care__stats">
        {stats.map(([k, v]) => <div key={k} className="kb-care__row"><span>{k}</span><b>{v}</b></div>)}
        <p className="small" style={{ margin: 0 }}>
          {form ? <>Grew up <b className={`kb-form kb-form--${form}`}>{FORMS[form].name}</b>. {FORMS[form].rule}</> :
            <>Heading for <b className={`kb-form kb-form--${heading}`}>{FORMS[heading].name}</b> at level 5. {heading === "cherished" ? `Stay at ${CHERISHED_MAX_MISSES} or fewer hungry or asleep days to keep it (${misses} so far).` : FORMS[heading].rule}</>}
        </p>
      </div>
      </div>
    </div>
  );
}
