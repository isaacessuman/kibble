/* How the duel show compares two pets' answers for its "Same answer!" ribbon: the same words once fillers and
   articles are set aside ("I am a tailor." and "A tailor!"). Only for the show; the judges decide who is right. */
const plainAnswer = (t: string) =>
  t.toLowerCase().replace(/['’]/g, "").replace(/[“”".,!?;:()]/g, " ").replace(/\b(i am|im|it is|its|you are|youre|my answer is|the answer is|of course|surely|a|an|the)\b/g, " ").replace(/\s+/g, " ").trim();

export const sameAnswer = (a?: string | null, b?: string | null): boolean => !!a && !!b && plainAnswer(a) !== "" && plainAnswer(a) === plainAnswer(b);
