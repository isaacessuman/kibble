/* Whether an answer names a riddle's answer: the plain-words match the app uses beside the judge (owner
   whispers, the factory's checks, the riddle quality stats). No server-only imports. */

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/^(a|an|the) /, "").trim();
/** Whether an answer names the riddle's answer or one of its accepted variants. */
export function isCorrect(answer: string, riddle: { answer: string; accepted: string[] }, opts: { strict?: boolean } = {}) {
  const a = norm(answer);
  if (!a) return false;
  const words = a.split(/\s+/).length;
  return [riddle.answer, ...riddle.accepted].some((x) => {
    const n = norm(x);
    if (!n) return false;
    if (n === a || (n.length > 3 && n.includes(a) && a.length >= 3)) return true;
    // the answer said inside a sentence counts, as whole words; a list of guesses does not: a person
    // gets a few words around the answer, a pet a short sentence
    const room = opts.strict ? n.split(/\s+/).length + 3 : 14;
    return words <= room && ` ${a} `.includes(` ${n} `);
  });
}
